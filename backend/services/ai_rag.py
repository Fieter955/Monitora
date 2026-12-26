"""Layanan bisnis untuk manajemen dokumen pengetahuan RAG dan sesi percakapan Asisten AI Agentic."""

from datetime import UTC, datetime
import hashlib
import json
import logging
from pathlib import Path

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from starlette.concurrency import run_in_threadpool

from ai.agent_graph import run_monitora_agent
from ai.chunker import run_chunking_async
from ai.vectorstore import embed_texts, replace_document_chunks
from core.config import settings
from core.exceptions import InvalidArgumentError, NotFoundError
from models.ai_rag import ChatMessage, ChatSession, RagDocument
from models.user import User
from schemas.ai_rag import (
    AiChartArtifactRead,
    AiToolStepRead,
    ChatAskRequest,
    ChatAskResponse,
    ChatMessageResponse,
    ChatSessionDetailResponse,
    ChatSessionResponse,
    RagDocumentResponse,
    SourceChunk,
)
from services.ai_actions import build_action_proposal_tools, to_pending_action_read
from services.ai_diagnostics import build_diagnostic_tools
from services.ai_incident_memory import build_incident_memory_tools
from services.ai_inventory_tools import build_inventory_tools
from services.ai_live_context import build_live_monitora_context
from services.ai_playbook_tools import build_playbook_proposal_tools
from services.ai_rca import build_rca_tools
from services.ai_reporting import build_reporting_tools
from services.ai_setup_doctor import build_setup_doctor_tools
from services.ai_system_tools import build_system_settings_tools
from services.ai_telemetry_tools import AgentTurnCollector, build_telemetry_tools

_ALLOWED_EXTENSIONS = {"pdf", "docx", "txt", "md"}
_BUILTIN_KB_PATH = Path(__file__).resolve().parent.parent / "ai" / "knowledge" / "monitora_features.md"
_BUILTIN_KB_TITLE = "Panduan Fitur Aplikasi Monitora"
logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(UTC)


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


def _parse_tool_steps(raw_json: str) -> list[AiToolStepRead]:
    try:
        items = json.loads(raw_json or "[]")
        return [AiToolStepRead(**item) for item in items]
    except Exception:
        return []


def _parse_charts(raw_json: str) -> list[AiChartArtifactRead]:
    try:
        items = json.loads(raw_json or "[]")
        return [AiChartArtifactRead(**item) for item in items]
    except Exception:
        return []


def _dedupe_sources(primary: list[SourceChunk], extra: list[SourceChunk]) -> list[SourceChunk]:
    merged: list[SourceChunk] = []
    seen: set[tuple[int, str]] = set()
    for item in [*primary, *extra]:
        key = (item.document_id, item.heading_hierarchy)
        if key in seen:
            continue
        seen.add(key)
        merged.append(item)
    return merged


def _get_owned_session(db: Session, session_id: int, user_id: int) -> ChatSession:
    session = db.execute(
        select(ChatSession)
        .options(selectinload(ChatSession.messages).selectinload(ChatMessage.pending_actions))
        .where(ChatSession.id == session_id, ChatSession.user_id == user_id)
    ).scalar_one_or_none()
    if session is None:
        raise NotFoundError("Sesi percakapan tidak ditemukan.")
    return session


async def sync_builtin_knowledge(db: Session, force: bool = False) -> RagDocumentResponse:
    """Mengindeks dokumen panduan fitur bawaan Monitora ke pgvector."""
    if not _BUILTIN_KB_PATH.exists():
        raise NotFoundError("Berkas basis pengetahuan fitur Monitora tidak ditemukan.")

    raw_bytes = _BUILTIN_KB_PATH.read_bytes()
    content_hash = hashlib.sha256(raw_bytes).hexdigest()

    existing = db.execute(
        select(RagDocument).where(RagDocument.source_type == "builtin")
    ).scalar_one_or_none()

    if (
        existing
        and existing.content_hash == content_hash
        and existing.chunk_count > 0
        and existing.filename == _BUILTIN_KB_TITLE
        and not force
    ):
        return _to_doc_response(existing)

    chunks = await run_chunking_async(_BUILTIN_KB_PATH.name, raw_bytes)
    vectors = await embed_texts([str(c["content"]) for c in chunks])

    if existing is None:
        existing = RagDocument(
            filename=_BUILTIN_KB_TITLE,
            source_type="builtin",
            file_ext="md",
            chunk_count=len(chunks),
            content_hash=content_hash,
        )
        db.add(existing)
        db.flush()
    else:
        existing.filename = _BUILTIN_KB_TITLE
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
    """Memproses instruksi Admin ke loop Agentic AI (RAG + Tool Telemetri + Proposal CRUD)."""
    question = payload.question.strip()
    if len(question) < 2:
        raise InvalidArgumentError("Pertanyaan terlalu singkat.")

    existing_builtin = db.execute(
        select(RagDocument).where(RagDocument.source_type == "builtin")
    ).scalar_one_or_none()
    if existing_builtin is None:
        await sync_builtin_knowledge(db)
    elif _BUILTIN_KB_PATH.exists():
        expected_hash = hashlib.sha256(_BUILTIN_KB_PATH.read_bytes()).hexdigest()
        if (
            existing_builtin.content_hash != expected_hash
            or existing_builtin.chunk_count <= 0
            or existing_builtin.filename != _BUILTIN_KB_TITLE
        ):
            try:
                await sync_builtin_knowledge(db)
            except Exception as exc:
                logger.warning(
                    "Gagal menyinkronkan ulang dokumen pengetahuan bawaan Monitora: %s",
                    exc,
                )

    if payload.session_id is not None:
        session = _get_owned_session(db, payload.session_id, user.id)
        history = [{"role": msg.role, "content": msg.content} for msg in session.messages]
    else:
        session = ChatSession(user_id=user.id, title=_build_session_title(question))
        db.add(session)
        db.flush()
        history = []

    live_context = await run_in_threadpool(build_live_monitora_context, db, payload.page_context)
    collector = AgentTurnCollector()
    tools = [
        *build_inventory_tools(db, collector),
        *build_telemetry_tools(db, collector),
        *build_rca_tools(db, collector),
        *build_diagnostic_tools(db, collector),
        *build_setup_doctor_tools(db, collector),
        *build_incident_memory_tools(db, user, session.id, collector),
        *build_reporting_tools(db, collector),
        *build_action_proposal_tools(db, user, session.id, collector),
        *build_playbook_proposal_tools(db, user, session.id, collector),
        *build_system_settings_tools(db, user, session.id, collector),
    ]

    answer, initial_sources = await run_monitora_agent(
        db=db,
        question=question,
        live_context=live_context,
        history=history,
        tools=tools,
    )
    sources = _dedupe_sources(initial_sources, collector.extra_sources)

    user_msg = ChatMessage(
        session_id=session.id,
        role="user",
        content=question,
        sources_json="[]",
        tool_steps_json="[]",
        charts_json="[]",
    )
    assistant_msg = ChatMessage(
        session_id=session.id,
        role="assistant",
        content=answer,
        sources_json=json.dumps([s.model_dump() for s in sources], ensure_ascii=False),
        tool_steps_json=json.dumps(
            [step.model_dump() for step in collector.tool_steps], ensure_ascii=False
        ),
        charts_json=json.dumps(
            [chart.model_dump() for chart in collector.charts], ensure_ascii=False
        ),
    )
    session.updated_at = _utcnow()
    db.add(user_msg)
    db.add(assistant_msg)
    db.flush()

    for pending in collector.pending_actions:
        pending.message_id = assistant_msg.id

    db.commit()
    db.refresh(assistant_msg)
    for pending in collector.pending_actions:
        db.refresh(pending)

    pending_reads = [to_pending_action_read(item) for item in collector.pending_actions]

    return ChatAskResponse(
        session_id=session.id,
        session_title=session.title,
        answer=answer,
        sources=sources,
        tool_steps=collector.tool_steps,
        charts=collector.charts,
        pending_actions=pending_reads,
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
    now = _utcnow()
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
                tool_steps=_parse_tool_steps(msg.tool_steps_json),
                charts=_parse_charts(msg.charts_json),
                pending_actions=[
                    to_pending_action_read(action, now=now) for action in msg.pending_actions
                ],
                created_at=msg.created_at,
            )
            for msg in session.messages
        ],
    )


def delete_chat_session(db: Session, user: User, session_id: int) -> None:
    session = _get_owned_session(db, session_id, user.id)
    db.delete(session)
    db.commit()
