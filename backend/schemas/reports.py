"""Skema Pydantic untuk laporan SLA/bandwidth/outage, pemetaan kabel, dan deteksi IP di balik Hub."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

ReportPeriod = Literal["24h", "7d", "30d", "90d", "custom"]
IpEventTypeFilter = Literal["all", "ip_appeared", "ip_disappeared", "ip_reconnected"]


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
    max_download_bps: float | None = None
    min_download_bps: float | None = None
    avg_download_bps: float | None = None
    max_upload_bps: float | None = None
    min_upload_bps: float | None = None
    avg_upload_bps: float | None = None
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


class OutageReportRow(BaseModel):
    id: int
    scope: Literal["isp", "device"]
    device_id: int | None = None
    device_name: str
    interface_name: str = ""
    cause_code: str = ""
    summary: str = ""
    status: Literal["open", "resolved"]
    started_at: datetime
    resolved_at: datetime | None = None
    duration_seconds: int | None = None


class ReportSummaryRead(BaseModel):
    period: ReportPeriod
    generated_at: datetime
    period_start: datetime
    period_end: datetime
    resolution_used: str = "raw"
    prometheus_available: bool
    total_targets: int
    healthy_sla_count: int
    average_uptime_percent: float | None = None
    wan_download_max_bps: float | None = None
    wan_download_min_bps: float | None = None
    wan_upload_max_bps: float | None = None
    wan_upload_min_bps: float | None = None
    total_incidents: int
    open_incidents: int
    resolved_incidents: int
    mttr_seconds: int | None = None
    devices: list[ReportDeviceRow] = Field(default_factory=list)
    incidents: list[ReportIncidentRow] = Field(default_factory=list)
    isp_outages: list[OutageReportRow] = Field(default_factory=list)
    device_outages: list[OutageReportRow] = Field(default_factory=list)
    message: str | None = None


class ConnectionReportRow(BaseModel):
    device_id: int
    device_name: str
    kind: str
    model_name: str = ""
    address: str = ""
    location_path: str = ""
    connection_type: str = ""
    parent_device_name: str = ""
    port_number: int | None = None
    snmp_port_name: str = ""
    media: str = ""
    link_status: str = ""
    is_active: bool = True


class ConnectionReportResponse(BaseModel):
    generated_at: datetime
    total_devices: int
    connected_count: int
    unplugged_count: int
    rows: list[ConnectionReportRow] = Field(default_factory=list)


class DiscoveredIpEndpointRead(BaseModel):
    id: int
    gateway_device_id: int
    gateway_device_name: str
    port_id: int | None = None
    if_name: str = ""
    downstream_device_name: str = ""
    matched_device_name: str = ""
    ip_address: str
    mac_address: str = ""
    mac_vendor: str = ""
    status: str
    first_seen_at: datetime
    last_seen_at: datetime
    last_disconnected_at: datetime | None = None


class IpActivityEventRead(BaseModel):
    id: int
    gateway_device_id: int | None = None
    gateway_device_name: str
    port_name: str = ""
    downstream_device_name: str = ""
    ip_address: str
    mac_address: str = ""
    mac_vendor: str = ""
    matched_device_name: str = ""
    event_type: str
    occurred_at: datetime
    offline_duration_seconds: int | None = None
    detail: str = ""


class IpActivityReportResponse(BaseModel):
    period: ReportPeriod
    generated_at: datetime
    period_start: datetime
    period_end: datetime
    total_endpoints: int
    online_endpoints: int
    disconnected_endpoints: int
    appeared_count: int
    disappeared_count: int
    reconnected_count: int
    endpoints: list[DiscoveredIpEndpointRead] = Field(default_factory=list)
    events: list[IpActivityEventRead] = Field(default_factory=list)


class IpScanTriggerResponse(BaseModel):
    appeared: int
    disappeared: int
    reconnected: int
    message: str
