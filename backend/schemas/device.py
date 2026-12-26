import ipaddress
from datetime import datetime
from typing import Literal, Self
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from models.device import DeviceKind, HypervisorHost, NetworkRole
from schemas.credential import CredentialSecret

INTERNAL_WEB_HOSTS = frozenset(
    {
        "localhost",
        "backend",
        "frontend",
        "gateway",
        "db",
        "prometheus",
        "alertmanager",
        "blackbox-exporter",
        "snmp-exporter",
        "node-exporter",
        "librenms",
        "librenms-db",
        "librenms-redis",
        "librenms-rrdcached",
        "telegraf-vsphere",
    }
)


def validate_stream_url(value: str) -> str:
    if not value:
        return value
    if any(char in value for char in ("\r", "\n", " ", "\t")):
        raise ValueError("URL stream tidak boleh memuat spasi atau karakter baris baru")
    parsed = urlparse(value)
    if parsed.scheme.lower() != "rtsp" or not parsed.hostname:
        raise ValueError("URL stream harus memakai skema rtsp:// yang valid")
    if parsed.username or parsed.password:
        raise ValueError(
            "Jangan masukkan kredensial ke URL stream; gunakan kolom username/password"
        )
    return value


def validate_web_url(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        return ""
    if any(char in cleaned for char in ("\r", "\n", " ", "\t")):
        raise ValueError("URL web tidak boleh memuat spasi atau karakter baris baru")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        raise ValueError("URL web harus memakai skema http:// atau https:// yang valid")
    if parsed.username or parsed.password:
        raise ValueError("URL web tidak boleh menyertakan username atau password")
    hostname = parsed.hostname.strip(".").lower()
    if hostname in INTERNAL_WEB_HOSTS:
        raise ValueError("URL web tidak boleh mengarah ke layanan internal monitoring")
    try:
        ip_obj = ipaddress.ip_address(hostname)
    except ValueError:
        return cleaned
    if ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_unspecified:
        raise ValueError("URL web tidak boleh mengarah ke alamat loopback atau link-local")
    return cleaned


UplinkType = Literal["", "isp", "device"]
UplinkMedia = Literal["lan", "fiber"]


class DeviceBase(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    kind: DeviceKind
    model_name: str = Field(default="", max_length=160)
    address: str = Field(default="", max_length=255)
    location: str = Field(default="", max_length=160)
    prometheus_job: str = Field(default="none", min_length=1, max_length=80)
    prometheus_target: str = Field(default="not-monitored", min_length=1, max_length=255)
    notes: str = Field(default="", max_length=2000)
    is_active: bool = True
    room_id: int | None = None
    credential_profile_id: int | None = None
    stream_url: str = Field(default="", max_length=2000)
    floorplan_x: float | None = Field(default=None, ge=0, le=100)
    floorplan_y: float | None = Field(default=None, ge=0, le=100)
    asset_tag: str | None = Field(default=None, max_length=80)
    physical_group: str = Field(default="", max_length=160)
    physical_position: str = Field(default="", max_length=160)
    network_role: NetworkRole = NetworkRole.ENDPOINT
    isp_name: str = Field(default="", max_length=160)
    wan_if_name: str = Field(default="", max_length=160)
    wan_if_index: int | None = Field(default=None, ge=1)
    web_name: str = Field(default="", max_length=160)
    web_url: str = Field(default="", max_length=500)
    hypervisor_host: HypervisorHost = HypervisorHost.NONE
    parent_device_id: int | None = Field(default=None, ge=1)
    port_count: int | None = Field(default=None, ge=1, le=512)
    uplink_type: UplinkType = ""
    uplink_media: UplinkMedia = "lan"
    uplink_device_id: int | None = Field(default=None, ge=1)
    uplink_port_number: int | None = Field(default=None, ge=1, le=512)

    @field_validator("name", "prometheus_job", "prometheus_target")
    @classmethod
    def strip_required(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Nilai tidak boleh kosong")
        if any(c in value for c in ("\r", "\n")):
            raise ValueError("Nilai tidak boleh memuat karakter baris baru")
        return value

    @field_validator("address")
    @classmethod
    def strip_address(cls, value: str) -> str:
        cleaned = value.strip()
        if any(c in cleaned for c in ("\r", "\n")):
            raise ValueError("Alamat tidak boleh memuat karakter baris baru")
        return cleaned

    @field_validator("web_name", "model_name")
    @classmethod
    def strip_web_name(cls, value: str) -> str:
        cleaned = value.strip()
        if any(c in cleaned for c in ("\r", "\n")):
            raise ValueError("Nilai tidak boleh memuat karakter baris baru")
        return cleaned

    @field_validator("web_url")
    @classmethod
    def check_web_url(cls, value: str) -> str:
        return validate_web_url(value)

    @field_validator("stream_url")
    @classmethod
    def reject_embedded_stream_credentials(cls, value: str) -> str:
        return validate_stream_url(value)

    @field_validator("asset_tag")
    @classmethod
    def normalize_asset_tag(cls, value: str | None) -> str | None:
        return value.strip().upper() or None if value is not None else None

    @model_validator(mode="after")
    def validate_monitoring_fields(self) -> Self:
        if self.kind == DeviceKind.WEBSITE:
            if self.prometheus_job != "none" and not self.web_url.strip():
                raise ValueError("URL website wajib diisi untuk layanan website eksternal")
            return self
        if self.prometheus_job != "none" and len(self.address.strip()) < 2:
            raise ValueError("Alamat IP atau hostname wajib diisi jika perangkat dimonitoring")
        if (
            self.kind == DeviceKind.CCTV
            and self.prometheus_job != "none"
            and not self.stream_url.strip()
        ):
            raise ValueError("CCTV memerlukan URL stream RTSP")
        return self


class DeviceCreate(DeviceBase):
    model_config = ConfigDict(extra="forbid")

    credential: CredentialSecret | None = None


class DownstreamPortAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    child_device_id: int = Field(ge=1)
    action: Literal["connect", "unplug"]
    port_number: int | None = Field(default=None, ge=1, le=512)


class DeviceUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=2, max_length=160)
    kind: DeviceKind | None = None
    model_name: str | None = Field(default=None, max_length=160)
    address: str | None = Field(default=None, max_length=255)
    location: str | None = Field(default=None, max_length=160)
    prometheus_job: str | None = Field(default=None, min_length=1, max_length=80)
    prometheus_target: str | None = Field(default=None, min_length=1, max_length=255)
    notes: str | None = Field(default=None, max_length=2000)
    is_active: bool | None = None
    room_id: int | None = None
    credential_profile_id: int | None = None
    credential: CredentialSecret | None = None
    stream_url: str | None = Field(default=None, max_length=2000)
    floorplan_x: float | None = Field(default=None, ge=0, le=100)
    floorplan_y: float | None = Field(default=None, ge=0, le=100)
    asset_tag: str | None = Field(default=None, max_length=80)
    physical_group: str | None = Field(default=None, max_length=160)
    physical_position: str | None = Field(default=None, max_length=160)
    network_role: NetworkRole | None = None
    isp_name: str | None = Field(default=None, max_length=160)
    wan_if_name: str | None = Field(default=None, max_length=160)
    wan_if_index: int | None = Field(default=None, ge=1)
    web_name: str | None = Field(default=None, max_length=160)
    web_url: str | None = Field(default=None, max_length=500)
    hypervisor_host: HypervisorHost | None = None
    parent_device_id: int | None = Field(default=None, ge=1)
    port_count: int | None = Field(default=None, ge=1, le=512)
    uplink_type: UplinkType | None = None
    uplink_media: UplinkMedia | None = None
    uplink_device_id: int | None = Field(default=None, ge=1)
    uplink_port_number: int | None = Field(default=None, ge=1, le=512)
    downstream_assignments: list[DownstreamPortAssignment] | None = None

    @field_validator("name", "prometheus_job", "prometheus_target")
    @classmethod
    def strip_optional_required(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("Nilai tidak boleh kosong")
        if any(c in value for c in ("\r", "\n")):
            raise ValueError("Nilai tidak boleh memuat karakter baris baru")
        return value

    @field_validator("address")
    @classmethod
    def strip_optional_address(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if any(c in cleaned for c in ("\r", "\n")):
            raise ValueError("Alamat tidak boleh memuat karakter baris baru")
        return cleaned

    @field_validator("web_name", "model_name")
    @classmethod
    def strip_optional_web_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if any(c in cleaned for c in ("\r", "\n")):
            raise ValueError("Nilai tidak boleh memuat karakter baris baru")
        return cleaned

    @field_validator("web_url")
    @classmethod
    def check_optional_web_url(cls, value: str | None) -> str | None:
        return validate_web_url(value) if value is not None else None

    @field_validator("stream_url")
    @classmethod
    def reject_embedded_stream_credentials(cls, value: str | None) -> str | None:
        return validate_stream_url(value) if value is not None else None

    @field_validator("asset_tag")
    @classmethod
    def normalize_asset_tag(cls, value: str | None) -> str | None:
        return value.strip().upper() or None if value is not None else None


class PortOccupancySlot(BaseModel):
    port_number: int
    snmp_port_id: int | None = None
    if_index: int | None = None
    if_name: str = ""
    if_alias: str = ""
    oper_status: str = "unknown"
    state: Literal["isp", "mapped", "snmp_active", "empty"] = "empty"
    occupant_device_id: int | None = None
    occupant_device_name: str = ""
    track_ip_changes: bool = False


class DeviceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    kind: DeviceKind
    model_name: str = ""
    address: str = ""
    location: str = ""
    prometheus_job: str = ""
    prometheus_target: str = ""
    notes: str = ""
    is_active: bool
    room_id: int | None = None
    credential_profile_id: int | None = None
    librenms_device_id: int | None = None
    capabilities: dict = Field(default_factory=dict)
    monitoring_level: str = "basic"
    stream_url: str = ""
    floorplan_x: float | None = None
    floorplan_y: float | None = None
    asset_tag: str | None = None
    physical_group: str = ""
    physical_position: str = ""
    network_role: NetworkRole = NetworkRole.ENDPOINT
    isp_name: str = ""
    wan_if_name: str = ""
    wan_if_index: int | None = None
    web_name: str = ""
    web_url: str = ""
    hypervisor_host: str = ""
    parent_device_id: int | None = None
    port_count: int | None = None
    uplink_type: str = ""
    uplink_media: str = "lan"
    uplink_device_id: int | None = None
    uplink_port_number: int | None = None
    port_occupancy: list[PortOccupancySlot] = Field(default_factory=list)
    active_port_count: int = 0
    last_seen_at: datetime | None = None
    maintenance_until: datetime | None = None
    maintenance_reason: str = ""
    archived_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class DeviceMaintenanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    duration_minutes: int | None = Field(default=None, ge=0, le=10080)
    reason: str = Field(default="", max_length=255)


class WebProbeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    web_url: str = Field(min_length=8, max_length=500)

    @field_validator("web_url")
    @classmethod
    def check_web_url(cls, value: str) -> str:
        cleaned = validate_web_url(value)
        if not cleaned:
            raise ValueError("URL website wajib diisi")
        return cleaned


class WebProbeResponse(BaseModel):
    reachable: bool
    status: str
    reason: str
    latency_ms: float | None = None
    http_status_code: int | None = None
    ssl_expiry_days: float | None = None


class BulkPlacementUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_ids: list[int] = Field(min_length=1, max_length=100)
    room_id: int
    floorplan_x: float = Field(ge=0, le=100)
    floorplan_y: float = Field(ge=0, le=100)
    physical_group: str = Field(default="", max_length=160)


class DeviceReplaceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    replacement_source: Literal["stock", "new"]
    stock_device_id: int | None = Field(default=None, ge=1)
    new_device: DeviceCreate | None = None
    old_device_disposition: Literal["stock", "archive"]
    uplink_type: UplinkType = ""
    uplink_media: UplinkMedia = "lan"
    uplink_device_id: int | None = Field(default=None, ge=1)
    uplink_port_number: int | None = Field(default=None, ge=1, le=512)
    downstream_assignments: list[DownstreamPortAssignment] = Field(default_factory=list)


class DeviceReplaceResponse(BaseModel):
    replacement: DeviceRead
    old_device_id: int
    old_device_disposition: Literal["stock", "archive"]
    reassigned_children: list[int]
    unplugged_children: list[int]
