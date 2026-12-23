"""Router API khusus Admin untuk Asisten AI Tanya Jawab Monitora dan dokumen SOP RAG."""

from fastapi import APIRouter, Depends, File, Response, UploadFile, status
from sqlalchemy.orm import Session

from api.deps import get_db, require_admin
from models.user import User
from schemas.ai_rag import (
    AiActionDecisionResponse,
    ChatAskRequest,
    ChatAskResponse,
    ChatSessionDetailResponse,
    ChatSessionResponse,
    RagDocumentResponse,
)
from services.ai_actions import cancel_pending_action, confirm_pending_action
from services.ai_rag import (
    ask_assistant,
    delete_chat_session,
    delete_rag_document,
    get_chat_session_detail,
    list_chat_sessions,
    list_rag_documents,
    sync_builtin_knowledge,
    upload_rag_document,
)

router = APIRouter(prefix="/ai", tags=["ai"])


@router.post("/chat/ask", response_model=ChatAskResponse)
async def chat_ask(
    payload: ChatAskRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> ChatAskResponse:
    return await ask_assistant(db=db, user=current_user, payload=payload)


@router.get("/chat/sessions", response_model=list[ChatSessionResponse])
def chat_sessions(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> list[ChatSessionResponse]:
    return list_chat_sessions(db=db, user=current_user)


@router.get("/chat/sessions/{session_id}", response_model=ChatSessionDetailResponse)
def chat_session_detail(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> ChatSessionDetailResponse:
    return get_chat_session_detail(db=db, user=current_user, session_id=session_id)


@router.delete("/chat/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def chat_session_delete(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> Response:
    delete_chat_session(db=db, user=current_user, session_id=session_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/actions/{action_id}/confirm", response_model=AiActionDecisionResponse)
def ai_action_confirm(
    action_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AiActionDecisionResponse:
    return confirm_pending_action(db=db, user=current_user, action_id=action_id)


@router.post("/actions/{action_id}/cancel", response_model=AiActionDecisionResponse)
def ai_action_cancel(
    action_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AiActionDecisionResponse:
    return cancel_pending_action(db=db, user=current_user, action_id=action_id)


@router.get("/documents", response_model=list[RagDocumentResponse])
def documents_list(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[RagDocumentResponse]:
    return list_rag_documents(db=db)


@router.post(
    "/documents/upload",
    response_model=RagDocumentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def documents_upload(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> RagDocumentResponse:
    return await upload_rag_document(db=db, user=current_user, file=file)


@router.post("/documents/sync-builtin", response_model=RagDocumentResponse)
async def documents_sync_builtin(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> RagDocumentResponse:
    return await sync_builtin_knowledge(db=db, force=True)


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def documents_delete(
    document_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    delete_rag_document(db=db, document_id=document_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
