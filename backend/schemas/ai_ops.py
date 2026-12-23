"""Skema Pydantic v2 untuk Auto-Triage Insiden, Memori Post-Mortem, Telegram, dan Setup Doctor."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

RootCauseCategory = Literal[
    "",
    "power",
    "cable_port",
    "isp_wan",
    "config_auth",
    "hardware_fault",
    "software_load",
    "planned_maintenance",
    "false_positive",
]
IncidentStatusFilter = Literal["all", "open", "resolved"]
SetupCheckStatus = Literal["pass", "warn", "fail", "skip"]


class PastIncidentMatchRead(BaseModel):
    incident_id: int
    title: str
    started_at: datetime
    resolved_at: datetime | None = None
    duration_seconds: int | None = None
    root_cause_category: str = ""
    resolution_notes: str = ""
    resolved_by_username: str = ""
    match_reason: str = ""


class StockReplacementHintRead(BaseModel):
    available_count: int = 0
    sufficient_ports: bool = True
    candidate_names: list[str] = Field(default_factory=list)
    note: str = ""


class TriageIncidentCardRead(BaseModel):
    incident_id: int
    fingerprint: str
    status: Literal["open", "resolved"]
    severity: Literal["critical", "warning"]
    title: str
    root_device_id: int | None = None
    root_device_name: str = ""
    root_device_kind: str = ""
    location_path: str = ""
    uplink_summary: str = ""
    alert_codes: list[str] = Field(default_factory=list)
    downstream_count: int = 0
    affected_rooms: list[str] = Field(default_factory=list)
    downstream_names: list[str] = Field(default_factory=list)
    triage_verdict: str = ""
    probe_checks: dict[str, Any] = Field(default_factory=dict)
    stock_hint: StockReplacementHintRead | None = None
    past_occurrences_30d: int = 0
    similar_past_incidents: list[PastIncidentMatchRead] = Field(default_factory=list)
    root_cause_category: str = ""
    resolution_notes: str = ""
    started_at: datetime
    last_seen_at: datetime


class AutoTriageSnapshotResponse(BaseModel):
    generated_at: datetime
    raw_active_alerts: int
    active_incident_count: int
    compressed_downstream_alerts: int
    isp_outage_active: bool
    telegram_configured: bool
    incidents: list[TriageIncidentCardRead] = Field(default_factory=list)


class IncidentRecordRead(BaseModel):
    id: int
    fingerprint: str
    status: Literal["open", "resolved"]
    severity: Literal["critical", "warning"]
    title: str
    root_device_id: int | None = None
    root_device_name: str = ""
    root_device_kind: str = ""
    location_path: str = ""
    uplink_summary: str = ""
    alert_codes: list[str] = Field(default_factory=list)
    downstream_count: int = 0
    affected_rooms: list[str] = Field(default_factory=list)
    downstream_names: list[str] = Field(default_factory=list)
    triage_verdict: str = ""
    probe_checks: dict[str, Any] = Field(default_factory=dict)
    stock_hint: StockReplacementHintRead | None = None
    root_cause_category: str = ""
    resolution_notes: str = ""
    resolved_by_username: str = ""
    started_at: datetime
    last_seen_at: datetime
    resolved_at: datetime | None = None
    duration_seconds: int | None = None
    past_occurrences_30d: int = 0


class IncidentRecordPageResponse(BaseModel):
    items: list[IncidentRecordRead] = Field(default_factory=list)
    total: int
    limit: int
    offset: int


class IncidentPostmortemUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    root_cause_category: RootCauseCategory = ""
    resolution_notes: str = Field(..., min_length=3, max_length=2000)


class TelegramNotifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["triage", "shift_24h"] = "triage"
    incident_id: int | None = Field(default=None, ge=1)


class TelegramDispatchResponse(BaseModel):
    sent: bool
    detail: str
    mode: str


class SetupCheckItemRead(BaseModel):
    layer: str
    title: str
    status: SetupCheckStatus
    detail: str
    recommendation: str = ""


class SetupCliSnippetRead(BaseModel):
    title: str
    platform: str
    language: str
    command: str
    notes: str = ""


class SetupDoctorReportResponse(BaseModel):
    device_id: int
    device_name: str
    device_kind: str
    address: str
    prometheus_job: str
    overall_status: Literal["healthy", "warning", "broken"]
    summary: str
    checks: list[SetupCheckItemRead] = Field(default_factory=list)
    cli_snippets: list[SetupCliSnippetRead] = Field(default_factory=list)
    suggested_ai_prompt: str
