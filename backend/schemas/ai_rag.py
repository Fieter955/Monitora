from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from schemas.telemetry import TelemetryCategory, TelemetryPanelRead, TelemetryRangeKey

AiToolStepStatus = Literal["completed", "proposed", "failed"]
AiActionKind = Literal["create", "update", "delete"]
AiTargetCategory = Literal["web", "device", "playbook", "incident", "system_settings"]
AiPendingActionStatus = Literal["pending", "approved", "cancelled", "failed", "expired"]


class SourceChunk(BaseModel):
    document_id: int
    filename: str
    heading_hierarchy: str
    content: str
    score: float = 0.0
    source_kind: str = "rag"


class AiToolStepRead(BaseModel):
    tool_name: str
    label: str
    status: AiToolStepStatus = "completed"
    summary: str = ""


class AiChartArtifactRead(BaseModel):
    id: str
    title: str
    subtitle: str = ""
    category: TelemetryCategory
    range_key: TelemetryRangeKey
    device_id: int | None = None
    device_name: str | None = None
    link_href: str = "/telemetri"
    panel: TelemetryPanelRead


class AiActionDiffItem(BaseModel):
    field: str
    label: str
    before: str | None = None
    after: str | None = None


class AiPendingActionRead(BaseModel):
    id: int
    action_kind: AiActionKind
    target_category: AiTargetCategory
    target_device_id: int | None = None
    target_name: str
    title: str
    summary_items: list[AiActionDiffItem] = Field(default_factory=list)
    impact_warnings: list[str] = Field(default_factory=list)
    status: AiPendingActionStatus
    result_detail: str = ""
    expires_at: datetime
    decided_at: datetime | None = None
    created_at: datetime


class AiActionDecisionResponse(BaseModel):
    action: AiPendingActionRead
    mutated: bool
    entity: AiTargetCategory
    operation: AiActionKind
    device_id: int | None = None


class AiPageContextInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    page: str = Field(default="", max_length=120)
    device_id: int | None = Field(default=None, ge=1)
    device_name: str = Field(default="", max_length=160)
    alert_code: str = Field(default="", max_length=120)
    alert_name: str = Field(default="", max_length=200)
    alert_summary: str = Field(default="", max_length=500)
    location_name: str = Field(default="", max_length=200)


class ChatAskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=2, max_length=2000)
    session_id: int | None = None
    page_context: AiPageContextInput | None = None


class ChatMessageResponse(BaseModel):
    id: int
    role: str
    content: str
    sources: list[SourceChunk] = Field(default_factory=list)
    tool_steps: list[AiToolStepRead] = Field(default_factory=list)
    charts: list[AiChartArtifactRead] = Field(default_factory=list)
    pending_actions: list[AiPendingActionRead] = Field(default_factory=list)
    created_at: datetime


class ChatAskResponse(BaseModel):
    session_id: int
    session_title: str
    answer: str
    sources: list[SourceChunk] = Field(default_factory=list)
    tool_steps: list[AiToolStepRead] = Field(default_factory=list)
    charts: list[AiChartArtifactRead] = Field(default_factory=list)
    pending_actions: list[AiPendingActionRead] = Field(default_factory=list)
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
