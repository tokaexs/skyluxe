import csv
import hashlib
import io
import json
import mimetypes
import re
import zipfile
from pathlib import Path

from docx import Document
from pypdf import PdfReader

SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md", ".csv", ".json"}
MEDIA_TYPES = {".md": "text/markdown", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
MAX_CHUNK_CHARS = 1400
CHUNK_OVERLAP_CHARS = 180


def _extract_blocks(filename: str, raw: bytes, max_bytes: int) -> tuple[list[dict], str, str]:
    """Extract safe text blocks while retaining page/section hints where possible."""
    if not raw:
        raise ValueError("The uploaded file is empty.")
    if len(raw) > max_bytes:
        raise ValueError("The uploaded file exceeds the document size limit.")
    extension = Path(filename or "").suffix.lower()
    if extension not in SUPPORTED_EXTENSIONS:
        raise ValueError("Supported document types are PDF, DOCX, TXT, Markdown, CSV, and JSON.")
    if b"\x00" in raw:
        raise ValueError("The uploaded file contains binary data and cannot be indexed as text.")

    blocks = []
    if extension == ".pdf":
        reader = PdfReader(io.BytesIO(raw), strict=True)
        if reader.is_encrypted:
            raise ValueError("Encrypted PDFs cannot be indexed.")
        if len(reader.pages) > 500:
            raise ValueError("PDF files may contain at most 500 pages.")
        for index, page in enumerate(reader.pages, start=1):
            text = (page.extract_text() or "").strip()
            if text:
                blocks.append({"text": text, "page": index, "section": None})
    elif extension == ".docx":
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            if len(entries) > 5000 or sum(entry.file_size for entry in entries) > 40 * 1024 * 1024:
                raise ValueError("The DOCX document expands beyond the safe parsing limit.")
            if any(entry.file_size > 0 and entry.file_size / max(entry.compress_size, 1) > 100 for entry in entries):
                raise ValueError("The DOCX document has an unsafe compression ratio.")
            if "word/document.xml" not in archive.namelist():
                raise ValueError("The DOCX file is missing its document body.")
        document = Document(io.BytesIO(raw))
        section = None
        for paragraph in document.paragraphs:
            text = paragraph.text.strip()
            if not text:
                continue
            style = getattr(paragraph.style, "name", "") or ""
            if style.lower().startswith("heading"):
                section = text[:240]
            else:
                blocks.append({"text": text, "page": None, "section": section})
    elif extension in {".txt", ".md"}:
        text = raw.decode("utf-8-sig", errors="strict")
        section = None
        for paragraph in re.split(r"\n\s*\n", text):
            paragraph = paragraph.strip()
            if not paragraph:
                continue
            heading = re.match(r"^#{1,6}\s+(.+)$", paragraph)
            if heading:
                section = heading.group(1).strip()[:240]
            else:
                blocks.append({"text": paragraph, "page": None, "section": section})
    elif extension == ".csv":
        text = raw.decode("utf-8-sig", errors="strict")
        reader = csv.reader(io.StringIO(text))
        rows = []
        for index, row in enumerate(reader):
            if index >= 20001:
                raise ValueError("CSV files may contain at most 20,000 data rows.")
            clean = [cell.strip()[:1000] for cell in row]
            if any(clean):
                rows.append(clean)
        if rows:
            headers = rows[0]
            for index, row in enumerate(rows[1:], start=1):
                cells = [f"{headers[i] if i < len(headers) and headers[i] else f'Column {i + 1}'}: {value}" for i, value in enumerate(row) if value]
                if cells:
                    blocks.append({"text": "; ".join(cells), "page": None, "section": f"Row {index}"})
    else:
        payload = json.loads(raw.decode("utf-8-sig", errors="strict"))
        text = json.dumps(payload, ensure_ascii=False, indent=2)
        blocks.append({"text": text, "page": None, "section": "JSON document"})

    if not blocks:
        raise ValueError("No extractable text was found. Scanned PDFs need OCR before indexing.")
    media_type = MEDIA_TYPES.get(extension) or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    return blocks, media_type, hashlib.sha256(raw).hexdigest()


def extract_blocks(filename: str, raw: bytes, max_bytes: int) -> tuple[list[dict], str, str]:
    try:
        return _extract_blocks(filename, raw, max_bytes)
    except ValueError:
        raise
    except Exception as error:
        raise ValueError("The document could not be parsed safely.") from error


def chunk_blocks(blocks: list[dict], max_chars: int = MAX_CHUNK_CHARS, overlap: int = CHUNK_OVERLAP_CHARS) -> list[dict]:
    chunks = []
    for block in blocks:
        text = re.sub(r"\s+", " ", block["text"]).strip()
        start = 0
        while start < len(text):
            end = min(len(text), start + max_chars)
            if end < len(text):
                boundary = text.rfind(" ", start, end)
                if boundary > start + max_chars // 2:
                    end = boundary
            part = text[start:end].strip()
            if part:
                chunks.append({"text": part, "page": block.get("page"), "section": block.get("section")})
            if end >= len(text):
                break
            start = max(start + 1, end - overlap)
    return chunks
