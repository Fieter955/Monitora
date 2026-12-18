"""Layanan bisnis untuk manajemen dokumen pengetahuan RAG dan sesi percakapan Asisten AI."""

from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ai.chunker import run_chunking_async
from ai.rag_graph import run_monitora_rag_pipeline
from ai.vectorstore import embed_texts, replace_document_chunks
from core.config import settings
from core.exceptions import InvalidArgumentError, NotFoundError
from models.ai_rag import ChatMessage, ChatSession, RagDocument
from models.user import User
from schemas.ai_rag import (
    ChatAskRequest,
    ChatAskResponse,
    ChatMessageResponse,
    ChatSessionDetailResponse,
    ChatSessionResponse,
    RagDocumentResponse,
    SourceChunk,
)

_ALLOWED_EXTENSIONS = {"pdf", "docx", "txt", "md"}
_BUILTIN_KB_PATH = Path(__file__).resolve().parent.parent / "ai" / "knowledge" / "monitora_features.md"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _build_session_title(question: str) -> str:
    cleaned = " ".join(question.split()).strip()
    if len(cleaned) <= 80:
        return cleaned
    return f"{cleaned[:77]}..."


def _to_doc_response(doc: RagDocument) -> RagDocumentResponse:
    return RagDocumentResponse(
        id=doc.id,
        filename=doc.filename,
        source_type=doc.source_type,
        file_ext=doc.file_ext,
        chunk_count=doc.chunk_count,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
    )


def _parse_sources(sources_json: str) -> list[SourceChunk]:
    try:
        items = json.loads(sources_json or "[]")
        return [SourceChunk(**item) for item in items]
    except Exception:
        return []


def _get_owned_session(db: Session, session_id: int, user_id: int) -> ChatSession:
    session = db.execute(
        select(ChatSession)
        .options(selectinload(ChatSession.messages))
        .where(ChatSession.id == session_id, ChatSession.user_id == user_id)
    ).scalar_one_or_none()
    if session is None:
        raise NotFoundError("Sesi percakapan tidak ditemukan.")
    return session


async def sync_builtin_knowledge(db: Session, force: bool = False) -> RagDocumentResponse:
    """Mengindeks dokumen fitur bawaan Monitora (Apa, Gimana, Kenapa) ke pgvector."""
    if not _BUILTIN_KB_PATH.exists():
        raise NotFoundError("Berkas basis pengetahuan fitur Monitora tidak ditemukan.")

    raw_bytes = _BUILTIN_KB_PATH.read_bytes()
    content_hash = hashlib.sha256(raw_bytes).hexdigest()

    existing = db.execute(
        select(RagDocument).where(RagDocument.source_type == "builtin")
    ).scalar_one_or_none()

    if existing and existing.content_hash == content_hash and existing.chunk_count > 0 and not force:
        return _to_doc_response(existing)

    chunks = await run_chunking_async(_BUILTIN_KB_PATH.name, raw_bytes)
    vectors = await embed_texts([str(c["content"]) for c in chunks])

    if existing is None:
        existing = RagDocument(
            filename="Panduan Fitur Monitora (Apa, Gimana, Kenapa)",
            source_type="builtin",
            file_ext="md",
            chunk_count=len(chunks),
            content_hash=content_hash,
        )
        db.add(existing)
        db.flush()
    else:
        existing.chunk_count = len(chunks)
        existing.content_hash = content_hash
        existing.updated_at = _utcnow()

    replace_document_chunks(db, existing.id, chunks, vectors)
    db.commit()
    db.refresh(existing)
    return _to_doc_response(existing)


async def upload_rag_document(
    db: Session,
    user: User,
    file: UploadFile,
) -> RagDocumentResponse:
    """Mengunggah, memotong per sub-judul, dan mengindeks dokumen SOP tambahan ke pgvector."""
    filename = Path(file.filename or "").name
    ext = Path(filename).suffix.lower().lstrip(".")
    if not filename or ext not in _ALLOWED_EXTENSIONS:
        raise InvalidArgumentError(
            "Format berkas tidak didukung. Gunakan PDF, DOCX, TXT, atau MD."
        )

    max_bytes = settings.ai_max_upload_size_mb * 1024 * 1024
    raw_bytes = await file.read()
    await file.close()
    if not raw_bytes:
        raise InvalidArgumentError("Berkas yang diunggah kosong.")
    if len(raw_bytes) > max_bytes:
        raise InvalidArgumentError(
            f"Ukuran berkas melebihi batas maksimum {settings.ai_max_upload_size_mb} MB."
        )

    chunks = await run_chunking_async(filename, raw_bytes)
    if not chunks:
        raise InvalidArgumentError("Tidak ada teks yang dapat diekstrak dari berkas ini.")

    vectors = await embed_texts([str(c["content"]) for c in chunks])
    content_hash = hashlib.sha256(raw_bytes).hexdigest()

    doc = RagDocument(
        filename=filename,
        source_type="upload",
        file_ext=ext,
        chunk_count=len(chunks),
        content_hash=content_hash,
        uploaded_by_id=user.id,
    )
    db.add(doc)
    db.flush()
    replace_document_chunks(db, doc.id, chunks, vectors)
    db.commit()
    db.refresh(doc)
    return _to_doc_response(doc)


def list_rag_documents(db: Session) -> list[RagDocumentResponse]:
    docs = db.execute(
        select(RagDocument).order_by(RagDocument.source_type.asc(), RagDocument.updated_at.desc())
    ).scalars().all()
    return [_to_doc_response(doc) for doc in docs]


def delete_rag_document(db: Session, document_id: int) -> None:
    doc = db.get(RagDocument, document_id)
    if doc is None:
        raise NotFoundError("Dokumen pengetahuan tidak ditemukan.")
    if doc.source_type == "builtin":
        raise InvalidArgumentError(
            "Dokumen fitur bawaan Monitora tidak dapat dihapus. Gunakan sinkronisasi ulang bila perlu."
        )
    db.delete(doc)
    db.commit()


async def ask_assistant(
    db: Session,
    user: User,
    payload: ChatAskRequest,
) -> ChatAskResponse:
    """Memproses pertanyaan Admin ke pipeline Hybrid RAG + Live Monitora dan menyimpan riwayat sesi."""
    question = payload.question.strip()
    if len(question) < 2:
        raise InvalidArgumentError("Pertanyaan terlalu singkat.")

    # Pastikan dokumen fitur bawaan sudah terindeks sebelum retrieval
    has_builtin = db.execute(
        select(RagDocument.id).where(RagDocument.source_type == "builtin")
    ).scalar_one_or_none()
    if has_builtin is None:
        await sync_builtin_knowledge(db)

    if payload.session_id is not None:
        session = _get_owned_session(db, payload.session_id, user.id)
        history = [{"role": msg.role, "content": msg.content} for msg in session.messages]
    else:
        session = ChatSession(user_id=user.id, title=_build_session_title(question))
        db.add(session)
        db.flush()
        history = []

    answer, sources = await run_monitora_rag_pipeline(
        db=db,
        question=question,
        history=history,
    )

    user_msg = ChatMessage(
        session_id=session.id,
        role="user",
        content=question,
        sources_json="[]",
    )
    assistant_msg = ChatMessage(
        session_id=session.id,
        role="assistant",
        content=answer,
        sources_json=json.dumps([s.model_dump() for s in sources], ensure_ascii=False),
    )
    session.updated_at = _utcnow()
    db.add(user_msg)
    db.add(assistant_msg)
    db.commit()
    db.refresh(assistant_msg)

    return ChatAskResponse(
        session_id=session.id,
        session_title=session.title,
        answer=answer,
        sources=sources,
        message_id=assistant_msg.id,
    )


def list_chat_sessions(db: Session, user: User) -> list[ChatSessionResponse]:
    sessions = db.execute(
        select(ChatSession)
        .where(ChatSession.user_id == user.id)
        .order_by(ChatSession.updated_at.desc())
    ).scalars().all()
    return [
        ChatSessionResponse(
            id=item.id,
            title=item.title,
            created_at=item.created_at,
            updated_at=item.updated_at,
        )
        for item in sessions
    ]


def get_chat_session_detail(db: Session, user: User, session_id: int) -> ChatSessionDetailResponse:
    session = _get_owned_session(db, session_id, user.id)
    return ChatSessionDetailResponse(
        id=session.id,
        title=session.title,
        created_at=session.created_at,
        updated_at=session.updated_at,
        messages=[
            ChatMessageResponse(
                id=msg.id,
                role=msg.role,
                content=msg.content,
                sources=_parse_sources(msg.sources_json),
                created_at=msg.created_at,
            )
            for msg in session.messages
        ],
    )


def delete_chat_session(db: Session, user: User, session_id: int) -> None:
    session = _get_owned_session(db, session_id, user.id)
    db.delete(session)
    db.commit()
