from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

TelemetryCategory = Literal["services", "overview", "linux", "windows", "network"]
TelemetryRangeKey = Literal["15m", "1h", "6h", "24h", "7d", "30d", "90d", "custom"]
MetricUnit = Literal["percent", "Bps", "bps", "seconds", "ms", "count", "state"]
HypervisorFilter = Literal["all", "esxi", "proxmox", "other"]
ServiceLoadLevel = Literal["normal", "busy", "full", "down", "maintenance", "unknown"]
ServiceDiagnosisScope = Literal[
    "healthy",
    "vm_down",
    "web_down_vm_ok",
    "both_down",
    "vm_resource",
    "web_slow",
    "ssl_expiring",
    "external_down",
    "maintenance",
    "unknown",
]


class TelemetrySeriesRead(BaseModel):
    key: str
    label: str
    device_id: int | None = None
    unit: MetricUnit
    last: float | None = None
    mean: float | None = None
    min: float | None = None
    max: float | None = None
    values: list[float | None]


class TelemetryPanelRead(BaseModel):
    id: str
    title: str
    subtitle: str
    unit: MetricUnit
    min_value: float | None = 0.0
    max_value: float | None = None
    timestamps: list[int]
    series: list[TelemetrySeriesRead]


class DiskPartitionBarRead(BaseModel):
    label: str
    device_name: str
    mount_or_volume: str
    used_percent: float
    used_gb: float | None = None
    total_gb: float | None = None


class TelemetryServiceCardRead(BaseModel):
    device_id: int
    service_name: str
    load_level: ServiceLoadLevel
    status_summary: str
    cpu_percent: float | None = None
    memory_percent: float | None = None
    storage_used_percent: float | None = None
    storage_used_gb: float | None = None
    storage_total_gb: float | None = None
    vm_online: bool | None = None
    web_online: bool | None = None
    web_http_status: int | None = None
    web_latency_ms: float | None = None
    ssl_expiry_days: float | None = None
    diagnosis_scope: ServiceDiagnosisScope = "unknown"
    diagnosis_label: str = ""
    maintenance_until: datetime | None = None
    maintenance_reason: str = ""
    vm_name: str | None = None
    os_kind: Literal["linux_server", "windows_server", "website"] | None = None
    hypervisor_host: Literal["", "esxi", "proxmox"] | None = None
    parent_device_id: int | None = None
    address: str | None = None
    web_url: str | None = None
    partitions: list[DiskPartitionBarRead] = []


class TelemetryDashboardRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    available: bool
    category: TelemetryCategory
    range_key: TelemetryRangeKey
    step_seconds: int
    start_unix: int
    end_unix: int
    checked_at: datetime
    panels: list[TelemetryPanelRead]
    services: list[TelemetryServiceCardRead] = []
    disk_bars: list[DiskPartitionBarRead] = []
    available_interfaces: list[str] = []
    message: str | None = None
