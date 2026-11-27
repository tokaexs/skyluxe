from __future__ import annotations

import json
import urllib.error
import urllib.request

from app.config import ORACLE_EMBEDDING_DIMENSIONS, ORACLE_EMBEDDING_MODEL, ORACLE_OPENAI_API_KEY


def embed_texts(texts: list[str]) -> list[list[float]] | None:
    """Return provider embeddings, or None when no embedding provider is configured."""
    if not ORACLE_OPENAI_API_KEY:
        return None
    vectors: list[list[float]] = []
    for start in range(0, len(texts), 64):
        payload = json.dumps({"model": ORACLE_EMBEDDING_MODEL, "input": texts[start:start + 64]}).encode()
        request = urllib.request.Request(
            "https://api.openai.com/v1/embeddings",
            data=payload,
            headers={"Authorization": f"Bearer {ORACLE_OPENAI_API_KEY}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                result = json.loads(response.read())
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            # Do not leak response bodies, request headers, or credentials.
            raise RuntimeError("Embedding provider request failed.") from error
        batch = texts[start:start + 64]
        data = sorted(result.get("data", []), key=lambda item: item.get("index", 0))
        if len(data) != len(batch):
            raise RuntimeError("Embedding provider returned an unexpected number of vectors.")
        for item in data:
            vector = item.get("embedding")
            if not isinstance(vector, list) or len(vector) != ORACLE_EMBEDDING_DIMENSIONS:
                raise RuntimeError("Embedding dimensions do not match the configured index.")
            vectors.append(vector)
    return vectors
