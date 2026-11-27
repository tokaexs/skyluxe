from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.config import ORACLE_CLAMD_HOST, ORACLE_EMBEDDING_DIMENSIONS, ORACLE_MAX_DOCUMENT_BYTES
from app.api.auth import require_service_token
from app.knowledge.chunking import chunk_blocks, extract_blocks
from app.knowledge.embeddings import embed_texts
from app.knowledge.answering import generate_grounded_answer
from app.knowledge.malware import MalwareScannerUnavailable, scan_upload
from app.knowledge import store

router = APIRouter(dependencies=[Depends(require_service_token)])


class SearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=2, max_length=500)
    include_admin: bool = False
    limit: int = Field(default=6, ge=1, le=10)


@router.get("/health")
async def knowledge_health():
    try:
        await run_in_threadpool(lambda: store._connect().close())
        return {"status": "ready", "database": "connected", "upload_scanner": "configured" if ORACLE_CLAMD_HOST else "not_configured", "embedding_provider": "configured" if embed_texts([]) is not None else "not_configured"}
    except RuntimeError as error:
        return {"status": "degraded", "database": "not_configured", "reason": str(error), "upload_scanner": "configured" if ORACLE_CLAMD_HOST else "not_configured", "embedding_provider": "configured" if embed_texts([]) is not None else "not_configured"}
    except Exception:
        return {"status": "degraded", "database": "unavailable", "upload_scanner": "configured" if ORACLE_CLAMD_HOST else "not_configured", "embedding_provider": "configured" if embed_texts([]) is not None else "not_configured"}


@router.post("/migrate")
async def migrate_knowledge_index():
    try:
        await run_in_threadpool(store.migrate, ORACLE_EMBEDDING_DIMENSIONS)
        return {"status": "ready", "schema": "oracle", "embedding_dimensions": ORACLE_EMBEDDING_DIMENSIONS}
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Knowledge database migration failed ({type(error).__name__}).") from error


@router.post("/documents")
async def ingest_document(
    file: UploadFile = File(...),
    title: str = Form(..., min_length=1, max_length=240),
    source_key: str = Form(..., min_length=1, max_length=200),
    access_scope: Literal["public", "admin"] = Form("admin"),
    created_by: str = Form(..., min_length=1, max_length=80),
):
    filename = Path(file.filename or "document").name[:255]
    try:
        raw = await file.read(ORACLE_MAX_DOCUMENT_BYTES + 1)
        if len(raw) > ORACLE_MAX_DOCUMENT_BYTES:
            raise ValueError(f"Document exceeds the {ORACLE_MAX_DOCUMENT_BYTES}-byte size limit.")
        await run_in_threadpool(scan_upload, raw)
        blocks, media_type, digest = extract_blocks(filename, raw, ORACLE_MAX_DOCUMENT_BYTES)
        chunks = chunk_blocks(blocks)
        if not chunks:
            raise ValueError("No indexable text chunks were produced.")
        if len(chunks) > 2000:
            raise ValueError("The document is too long to index in one upload (maximum 2,000 chunks).")
        try:
            vectors = await run_in_threadpool(embed_texts, [chunk["text"] for chunk in chunks])
        except RuntimeError:
            # Keep the document searchable through PostgreSQL full-text retrieval
            # when the optional embedding provider is temporarily unavailable.
            vectors = None
        record = await run_in_threadpool(
            lambda: store.save_document(
                source_key=source_key.strip(), title=title.strip(), filename=filename,
                media_type=media_type, digest=digest, scope=access_scope,
                created_by=created_by, chunks=chunks, vectors=vectors,
            )
        )
        return {"document": record, "chunk_count": len(chunks), "source_hash": digest}
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except MalwareScannerUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Document indexing failed ({type(error).__name__}).") from error
    finally:
        await file.close()


@router.get("/documents")
async def get_documents(include_admin: bool = False):
    try:
        documents = await run_in_threadpool(store.list_documents, include_admin)
        return {"documents": documents}
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Knowledge index is unavailable ({type(error).__name__}).") from error


@router.delete("/documents/{document_id}")
async def remove_document(document_id: str):
    try:
        parsed_id = str(UUID(document_id))
    except ValueError as error:
        raise HTTPException(status_code=400, detail="Invalid document ID.") from error
    try:
        removed = await run_in_threadpool(store.delete_document, parsed_id)
        if not removed:
            raise HTTPException(status_code=404, detail="Document not found.")
        return {"deleted": True, "document_id": parsed_id}
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Knowledge index is unavailable ({type(error).__name__}).") from error


@router.post("/search")
async def search_knowledge(request: SearchRequest):
    try:
        try:
            vectors = await run_in_threadpool(embed_texts, [request.query])
        except RuntimeError:
            vectors = None
        results = await run_in_threadpool(
            store.search_documents, request.query,
            include_admin=request.include_admin, limit=request.limit,
            query_vector=vectors[0] if vectors else None,
        )
        return {
            "query": request.query,
            "results": results,
            "retrieval": "hybrid" if vectors else "keyword_only",
            "answer": None,
            "message": "Evidence excerpts are returned with citations. No generated answer is claimed by this retrieval endpoint." if results else "No accessible source documents matched this query.",
        }
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Knowledge search is unavailable ({type(error).__name__}).") from error


@router.post("/ask")
async def ask_knowledge(request: SearchRequest):
    try:
        try:
            vectors = await run_in_threadpool(embed_texts, [request.query])
        except RuntimeError:
            vectors = None
        results = await run_in_threadpool(
            store.search_documents, request.query,
            include_admin=request.include_admin, limit=request.limit,
            query_vector=vectors[0] if vectors else None,
        )
        answer = await run_in_threadpool(generate_grounded_answer, request.query, results)
        citations = [item["citation"] | {"chunk_id": item["chunk_id"], "page": item["page"], "section": item["section"]}
                     for item in results if item["chunk_id"] in answer["citation_ids"]]
        return {
            "query": request.query,
            "status": answer["status"],
            "answer": answer["answer"],
            "citations": citations,
            "evidence": results,
            "retrieval": "hybrid" if vectors else "keyword_only",
            "message": "Answer is grounded in the listed source excerpts." if answer["status"] == "grounded" else (
                f"Answer generation is not configured: {', '.join(answer.get('missing_configuration', []))}." if answer.get("missing_configuration") else
                "No generated answer was returned; inspect the retrieved evidence and citations below."
            ),
            "missing_configuration": answer.get("missing_configuration", []),
        }
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Knowledge answer service is unavailable ({type(error).__name__}).") from error
