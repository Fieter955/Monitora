"""Operasi vector store berbasis pgvector pada PostgreSQL (dengan fallback cosine Python untuk SQLite test)."""

import math

from pgvector.sqlalchemy import Vector
from sqlalchemy import delete, select, type_coerce
from sqlalchemy.orm import Session

from ai.embeddings import get_embeddings_client
from core.config import settings
from core.exceptions import ServiceUnavailableError
from models.ai_rag import RagChunk, RagDocument
from schemas.ai_rag import SourceChunk


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


async def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    try:
        client = get_embeddings_client()
        return await client.aembed_documents(texts)
    except ServiceUnavailableError:
        raise
    except Exception as exc:
        raise ServiceUnavailableError(f"Gagal membuat embedding OpenRouter: {exc}") from exc


async def embed_query(query: str) -> list[float]:
    try:
        client = get_embeddings_client()
        return await client.aembed_query(query)
    except ServiceUnavailableError:
        raise
    except Exception as exc:
        raise ServiceUnavailableError(f"Gagal membuat embedding query OpenRouter: {exc}") from exc


def replace_document_chunks(
    db: Session,
    document_id: int,
    chunks: list[dict[str, str | int]],
    vectors: list[list[float]],
) -> None:
    db.execute(delete(RagChunk).where(RagChunk.document_id == document_id))
    for chunk, vector in zip(chunks, vectors, strict=True):
        db.add(
            RagChunk(
                document_id=document_id,
                chunk_index=int(chunk["chunk_index"]),
                heading_hierarchy=str(chunk["heading_hierarchy"]),
                content=str(chunk["content"]),
                embedding=vector,
            )
        )
    db.flush()


def search_similar_chunks_sync(
    db: Session,
    query_vector: list[float],
    top_k: int | None = None,
) -> list[SourceChunk]:
    limit = top_k or settings.rag_top_k
    dialect_name = db.get_bind().dialect.name if db.get_bind() is not None else "postgresql"

    if dialect_name == "postgresql":
        distance_expr = type_coerce(
            RagChunk.embedding, Vector(settings.embedding_dimension)
        ).cosine_distance(query_vector)
        stmt = (
            select(RagChunk, RagDocument.filename, distance_expr.label("distance"))
            .join(RagDocument, RagChunk.document_id == RagDocument.id)
            .order_by(distance_expr.asc())
            .limit(limit)
        )
        rows = db.execute(stmt).all()
        return [
            SourceChunk(
                document_id=chunk.document_id,
                filename=filename,
                heading_hierarchy=chunk.heading_hierarchy,
                content=chunk.content,
                score=round(max(0.0, 1.0 - float(distance)), 4),
                source_kind="rag",
            )
            for chunk, filename, distance in rows
        ]

    # Fallback SQLite untuk unit test
    rows = db.execute(
        select(RagChunk, RagDocument.filename).join(RagDocument, RagChunk.document_id == RagDocument.id)
    ).all()
    scored: list[tuple[float, RagChunk, str]] = []
    for chunk, filename in rows:
        sim = _cosine_similarity(query_vector, list(chunk.embedding))
        scored.append((sim, chunk, filename))
    scored.sort(key=lambda item: item[0], reverse=True)
    return [
        SourceChunk(
            document_id=chunk.document_id,
            filename=filename,
            heading_hierarchy=chunk.heading_hierarchy,
            content=chunk.content,
            score=round(float(sim), 4),
            source_kind="rag",
        )
        for sim, chunk, filename in scored[:limit]
    ]
