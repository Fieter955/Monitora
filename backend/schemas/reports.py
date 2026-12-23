"""Skema Pydantic untuk laporan SLA/uptime dan rekap insiden berkala."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

ReportPeriod = Literal["24h", "7d", "30d"]


class ReportDeviceRow(BaseModel):
    device_id: int
    name: str
    kind: str
    address: str
    location: str
    status: str
    uptime_percent: float | None = None
    vm_uptime_percent: float | None = None
    web_uptime_percent: float | None = None
    avg_cpu_percent: float | None = None
    max_cpu_percent: float | None = None
    avg_memory_percent: float | None = None
    disk_percent: float | None = None
    avg_web_latency_ms: float | None = None
    incident_count: int = 0
    in_maintenance: bool = False
    is_active: bool = True


class ReportIncidentRow(BaseModel):
    id: int
    title: str
    severity: str
    status: str
    root_device_name: str
    location_path: str
    root_cause_category: str
    resolution_notes: str
    started_at: datetime
    resolved_at: datetime | None = None
    duration_seconds: int | None = None


class ReportSummaryRead(BaseModel):
    period: ReportPeriod
    generated_at: datetime
    period_start: datetime
    prometheus_available: bool
    total_targets: int
    healthy_sla_count: int
    average_uptime_percent: float | None = None
    total_incidents: int
    open_incidents: int
    resolved_incidents: int
    mttr_seconds: int | None = None
    devices: list[ReportDeviceRow] = []
    incidents: list[ReportIncidentRow] = []
    message: str | None = None
