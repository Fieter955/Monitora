from datetime import datetime

from pydantic import BaseModel, Field


class SourceChunk(BaseModel):
    document_id: int
    filename: str
    heading_hierarchy: str
    content: str
    score: float = 0.0
    source_kind: str = "rag"


class ChatAskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=2000)
    session_id: int | None = None


class ChatMessageResponse(BaseModel):
    id: int
    role: str
    content: str
    sources: list[SourceChunk] = Field(default_factory=list)
    created_at: datetime


class ChatAskResponse(BaseModel):
    session_id: int
    session_title: str
    answer: str
    sources: list[SourceChunk] = Field(default_factory=list)
    message_id: int


class ChatSessionResponse(BaseModel):
    id: int
    title: str
    created_at: datetime
    updated_at: datetime


class ChatSessionDetailResponse(BaseModel):
    id: int
    title: str
    created_at: datetime
    updated_at: datetime
    messages: list[ChatMessageResponse] = Field(default_factory=list)


class RagDocumentResponse(BaseModel):
    id: int
    filename: str
    source_type: str
    file_ext: str
    chunk_count: int
    created_at: datetime
    updated_at: datetime
