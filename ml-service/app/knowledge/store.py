from __future__ import annotations

from datetime import datetime, timezone
import re
from uuid import uuid4

import psycopg
from pgvector.psycopg import register_vector

from app.config import ORACLE_DATABASE_URL


def _connect(*, register_vectors: bool = True):
    if not ORACLE_DATABASE_URL:
        raise RuntimeError("ORACLE_DATABASE_URL is not configured.")
    connection = psycopg.connect(ORACLE_DATABASE_URL, connect_timeout=5)
    if register_vectors:
        register_vector(connection)
    return connection


def migrate(dimensions: int) -> None:
    if dimensions < 1 or dimensions > 16000:
        raise ValueError("Embedding dimensions are outside the supported range.")
    with _connect(register_vectors=False) as connection:
        connection.execute("CREATE EXTENSION IF NOT EXISTS vector")
        connection.execute("CREATE SCHEMA IF NOT EXISTS oracle")
        connection.execute("CREATE TABLE IF NOT EXISTS oracle.schema_migrations (version INTEGER PRIMARY KEY, embedding_dimensions INTEGER NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())")
        applied = connection.execute("SELECT embedding_dimensions FROM oracle.schema_migrations WHERE version = 1").fetchone()
        if applied:
            if applied[0] != dimensions:
                raise RuntimeError("ORACLE_EMBEDDING_DIMENSIONS does not match the existing knowledge index.")
            return
        connection.execute("""
            CREATE TABLE IF NOT EXISTS oracle.documents (
                id UUID PRIMARY KEY,
                source_key TEXT NOT NULL,
                title TEXT NOT NULL,
                original_filename TEXT NOT NULL,
                media_type TEXT NOT NULL,
                content_sha256 CHAR(64) NOT NULL,
                version INTEGER NOT NULL CHECK (version > 0),
                access_scope TEXT NOT NULL CHECK (access_scope IN ('public', 'admin')),
                status TEXT NOT NULL CHECK (status IN ('indexed', 'deleted')),
                embedding_status TEXT NOT NULL CHECK (embedding_status IN ('indexed', 'lexical_only')),
                created_by TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL,
                UNIQUE (source_key, version, access_scope)
            )
        """)
        connection.execute(f"""
            CREATE TABLE IF NOT EXISTS oracle.chunks (
                id UUID PRIMARY KEY,
                document_id UUID NOT NULL REFERENCES oracle.documents(id) ON DELETE CASCADE,
                position INTEGER NOT NULL CHECK (position >= 0),
                content TEXT NOT NULL,
                page_number INTEGER,
                section TEXT,
                embedding vector({dimensions}),
                search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
                UNIQUE (document_id, position)
            )
        """)
        connection.execute("CREATE INDEX IF NOT EXISTS oracle_chunks_search_gin ON oracle.chunks USING GIN(search_vector)")
        connection.execute("CREATE INDEX IF NOT EXISTS oracle_chunks_document_idx ON oracle.chunks(document_id)")
        connection.execute("CREATE INDEX IF NOT EXISTS oracle_chunks_embedding_hnsw ON oracle.chunks USING hnsw (embedding vector_cosine_ops)")
        connection.execute("INSERT INTO oracle.schema_migrations (version, embedding_dimensions) VALUES (1, %s) ON CONFLICT (version) DO NOTHING", (dimensions,))


def save_document(*, source_key: str, title: str, filename: str, media_type: str, digest: str, scope: str, created_by: str, chunks: list[dict], vectors: list[list[float]] | None):
    document_id = str(uuid4())
    created_at = datetime.now(timezone.utc)
    embedding_status = "indexed" if vectors is not None else "lexical_only"
    with _connect() as connection:
        duplicate = connection.execute(
            "SELECT id, version, title, status, embedding_status, created_at, content_sha256 FROM oracle.documents WHERE source_key = %s AND access_scope = %s ORDER BY version DESC LIMIT 1",
            (source_key, scope),
        ).fetchone()
        if duplicate and duplicate[6] == digest and duplicate[3] == "indexed":
            return {"id": str(duplicate[0]), "version": duplicate[1], "title": duplicate[2], "status": duplicate[3], "embedding_status": duplicate[4], "created_at": duplicate[5].isoformat(), "duplicate": True}

        version = connection.execute(
            "SELECT COALESCE(MAX(version), 0) + 1 FROM oracle.documents WHERE source_key = %s AND access_scope = %s",
            (source_key, scope),
        ).fetchone()[0]
        connection.execute(
            "INSERT INTO oracle.documents (id, source_key, title, original_filename, media_type, content_sha256, version, access_scope, status, embedding_status, created_by, created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'indexed',%s,%s,%s)",
            (document_id, source_key, title, filename, media_type, digest, version, scope, embedding_status, created_by, created_at),
        )
        for position, chunk in enumerate(chunks):
            embedding = vectors[position] if vectors is not None else None
            connection.execute(
                "INSERT INTO oracle.chunks (id, document_id, position, content, page_number, section, embedding) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (str(uuid4()), document_id, position, chunk["text"], chunk.get("page"), chunk.get("section"), embedding),
            )
    return {"id": document_id, "version": version, "title": title, "status": "indexed", "embedding_status": embedding_status, "created_at": created_at.isoformat(), "duplicate": False}


def list_documents(include_admin: bool):
    scopes = ["public", "admin"] if include_admin else ["public"]
    with _connect() as connection:
        rows = connection.execute("""
            SELECT d.id, d.source_key, d.title, d.original_filename, d.media_type, d.version, d.access_scope,
                   d.status, d.embedding_status, d.created_at, COUNT(c.id)
            FROM oracle.documents d LEFT JOIN oracle.chunks c ON c.document_id = d.id
            WHERE d.access_scope = ANY(%s) AND d.status = 'indexed'
              AND NOT EXISTS (
                SELECT 1 FROM oracle.documents newer
                WHERE newer.source_key = d.source_key AND newer.access_scope = d.access_scope
                  AND newer.version > d.version
              )
            GROUP BY d.id ORDER BY d.created_at DESC LIMIT 500
        """, (scopes,)).fetchall()
    return [{"id": str(r[0]), "source_key": r[1], "title": r[2], "filename": r[3], "media_type": r[4], "version": r[5], "access_scope": r[6], "status": r[7], "embedding_status": r[8], "created_at": r[9].isoformat(), "chunk_count": r[10]} for r in rows]


def delete_document(document_id: str) -> bool:
    with _connect() as connection:
        cursor = connection.execute("UPDATE oracle.documents SET status = 'deleted' WHERE id = %s AND status = 'indexed'", (document_id,))
        if cursor.rowcount:
            connection.execute("DELETE FROM oracle.chunks WHERE document_id = %s", (document_id,))
        return cursor.rowcount > 0


def _search_vector(connection, query: str, scopes: list[str], limit: int):
    statement = """
        SELECT c.id, c.document_id, c.position, c.content, c.page_number, c.section,
               d.title, d.source_key, d.version, ts_rank_cd(c.search_vector, websearch_to_tsquery('english', %s)) AS score
        FROM oracle.chunks c JOIN oracle.documents d ON d.id = c.document_id
        WHERE d.access_scope = ANY(%s) AND d.status = 'indexed'
          AND NOT EXISTS (
            SELECT 1 FROM oracle.documents newer
            WHERE newer.source_key = d.source_key AND newer.access_scope = d.access_scope
              AND newer.version > d.version
          )
          AND c.search_vector @@ websearch_to_tsquery('english', %s)
        ORDER BY score DESC, d.title ASC LIMIT %s
    """
    rows = connection.execute(statement, (query, scopes, query, limit)).fetchall()
    if rows:
        return rows
    # Natural-language questions often include terms that do not all appear
    # together in a single chunk. Retry with a bounded OR query before returning
    # an empty result, while keeping query text parameterized.
    terms = list(dict.fromkeys(term for term in re.findall(r"[\w'-]{3,}", query) if term.lower() not in {"and", "the", "for", "with", "from", "that", "this", "what", "how", "are"}))[:12]
    if len(terms) < 2:
        return rows
    relaxed_query = " OR ".join(terms)
    return connection.execute(statement, (relaxed_query, scopes, relaxed_query, limit)).fetchall()


def _search_embeddings(connection, query_vector: list[float], scopes: list[str], limit: int):
    return connection.execute("""
        SELECT c.id, c.document_id, c.position, c.content, c.page_number, c.section,
               d.title, d.source_key, d.version, (c.embedding <=> %s::vector) AS distance
        FROM oracle.chunks c JOIN oracle.documents d ON d.id = c.document_id
        WHERE c.embedding IS NOT NULL AND d.access_scope = ANY(%s) AND d.status = 'indexed'
          AND NOT EXISTS (
            SELECT 1 FROM oracle.documents newer
            WHERE newer.source_key = d.source_key AND newer.access_scope = d.access_scope
              AND newer.version > d.version
          )
        ORDER BY c.embedding <=> %s::vector LIMIT %s
    """, (query_vector, scopes, query_vector, limit)).fetchall()


def search_documents(query: str, *, include_admin: bool, limit: int, query_vector: list[float] | None):
    scopes = ["public", "admin"] if include_admin else ["public"]
    with _connect() as connection:
        lexical = _search_vector(connection, query, scopes, limit * 3)
        semantic = _search_embeddings(connection, query_vector, scopes, limit * 3) if query_vector is not None else []

    fused = {}
    for rank, row in enumerate(lexical, 1):
        fused.setdefault(str(row[0]), {"row": row, "rrf": 0.0, "matched_by": set()})
        fused[str(row[0])]["rrf"] += 1 / (60 + rank)
        fused[str(row[0])]["matched_by"].add("keyword")
    for rank, row in enumerate(semantic, 1):
        fused.setdefault(str(row[0]), {"row": row, "rrf": 0.0, "matched_by": set()})
        fused[str(row[0])]["rrf"] += 1 / (60 + rank)
        fused[str(row[0])]["matched_by"].add("semantic")

    results = []
    for entry in sorted(fused.values(), key=lambda item: item["rrf"], reverse=True)[:limit]:
        row = entry["row"]
        results.append({
            "chunk_id": str(row[0]), "document_id": str(row[1]), "position": row[2],
            "text": row[3], "page": row[4], "section": row[5],
            "citation": {"title": row[6], "source_key": row[7], "version": row[8]},
            "retrieval_methods": sorted(entry["matched_by"]), "retrieval_score": round(entry["rrf"], 6),
        })
    return results
