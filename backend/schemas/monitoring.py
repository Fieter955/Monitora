from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class DeviceMetric(BaseModel):
    device_id: int
    status: str
    cpu_percent: float | None = None
    memory_percent: float | None = None
    disk_percent: float | None = None
    uptime_seconds: float | None = None
    receive_bytes_per_second: float | None = None
    transmit_bytes_per_second: float | None = None
    vm_online: bool | None = None
    web_online: bool | None = None
    diagnosis_scope: str = ""
    diagnosis_label: str = ""
    in_maintenance: bool = False


class InternetHealth(BaseModel):
    status: Literal["healthy", "warning", "critical", "unknown"]
    cause: Literal["none", "lan_or_router", "wan_link", "isp_upstream", "dns", "https", "unknown"]
    summary: str
    gateway_device_id: int | None = None
    gateway_reachable: bool | None = None
    wan_oper_up: bool | None = None
    internet_ip_reachable: bool | None = None
    dns_reachable: bool | None = None
    https_reachable: bool | None = None
    checked_at: datetime


class MonitoringSummary(BaseModel):
    available: bool
    checked_at: datetime
    total_devices: int
    online_devices: int
    offline_devices: int
    unknown_devices: int
    firing_alerts: int
    devices: list[DeviceMetric]
    internet_health: InternetHealth | None = None
    message: str | None = None


class SnmpInterfaceRead(BaseModel):
    if_index: int
    if_name: str
    if_description: str = ""
    if_alias: str = ""
    oper_up: bool | None = None


class AlertRead(BaseModel):
    name: str
    alert_code: str = ""
    severity: str
    state: str
    instance: str
    summary: str
    active_since: datetime | None = None
    device_id: int | None = None
    device_name: str | None = None
    web_name: str | None = None
    device_kind: str | None = None
    requires_human_validation: bool = False


AlertValidationAction = Literal[
    "mark_normal",
    "set_ports_required",
    "set_ports_spare",
    "move_to_stock",
]


class AlertValidateRequest(BaseModel):
    alert_code: str = Field(min_length=1, max_length=120)
    instance: str = Field(default="", max_length=255)
    device_id: int | None = Field(default=None, ge=1)
    summary: str = Field(default="", max_length=500)
    action: AlertValidationAction = "mark_normal"
    reason: str = Field(default="", max_length=1000)

    @field_validator("alert_code", "instance", "summary", "reason")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()


class AlertValidationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    alert_code: str
    instance: str
    device_id: int | None = None
    device_name: str
    match_summary: str
    action_taken: str
    reason: str
    validated_by_username: str
    validated_at: datetime
    is_active: bool


class DiscoveryTargetGroup(BaseModel):
    targets: list[str]
    labels: dict[str, str]
