"""Skema Pydantic untuk kapabilitas sistem, pengaturan retensi/sampling Thanos, dan Telegram."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

DURATION_PATTERN = r"^(0d|[1-9][0-9]{0,3}[dwy])$"
ScrapeIntervalSeconds = Literal[15, 30, 60, 120, 300]


class SystemCapabilities(BaseModel):
    deployment_profile: Literal["docker_full", "windows_native"]
    librenms: bool
    snmp: bool = True
    telemetry: bool = True
    vmware: bool
    advanced_topology: bool


class HealthStatus(BaseModel):
    status: str


class DiskUsageInfo(BaseModel):
    total_gb: float
    used_gb: float
    free_gb: float
    used_percent: float


class RetentionEstimateInfo(BaseModel):
    active_series: int
    estimated_raw_mb: float | None = None
    estimated_5m_mb: float | None = None
    estimated_1h_mb_per_year: float
    estimated_total_3y_mb: float


class RetentionImpactNotice(BaseModel):
    level: Literal["info", "warning", "danger"]
    title: str
    detail: str
    requires_destructive_confirm: bool = False


class RuntimeFlagCheck(BaseModel):
    component: str
    setting_label: str
    expected: str
    actual: str
    matched: bool
    reachable: bool
    detail: str


class RuntimeVerificationRead(BaseModel):
    verified: bool
    checked_at: datetime
    summary: str
    checks: list[RuntimeFlagCheck] = Field(default_factory=list)
    manual_validation_steps: list[str] = Field(default_factory=list)


class IpTrackingPortItem(BaseModel):
    port_id: int
    device_id: int
    device_name: str
    if_index: int | None = None
    port_name: str
    alias: str = ""
    oper_status: str = "unknown"
    is_wan_isp: bool = False
    downstream_device_name: str = ""
    track_ip_changes: bool = False
    recommended_track: bool = False
    recommendation_reason: str = ""


class IpTrackingPortToggle(BaseModel):
    model_config = ConfigDict(extra="forbid")

    port_id: int = Field(ge=1)
    track_ip_changes: bool


class IpTrackingPortsUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ports: list[IpTrackingPortToggle] = Field(min_length=1, max_length=512)


class RetentionPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scrape_interval_seconds: ScrapeIntervalSeconds = 15
    retention_raw: str = Field(default="30d", pattern=DURATION_PATTERN)
    retention_5m: str = Field(default="180d", pattern=DURATION_PATTERN)
    retention_1h: str = Field(default="3y", pattern=DURATION_PATTERN)
    db_event_retention_days: int = Field(default=365, ge=0, le=36500)

    @field_validator("retention_raw", "retention_5m", "retention_1h")
    @classmethod
    def normalize_duration(cls, value: str) -> str:
        return value.strip().lower()


class RetentionPreviewResponse(BaseModel):
    direction: Literal["unchanged", "extended", "shortened", "mixed"]
    requires_destructive_confirm: bool
    estimate: RetentionEstimateInfo
    disk: DiskUsageInfo
    notices: list[RetentionImpactNotice] = Field(default_factory=list)
    recommendation: str


class SystemSettingsRead(BaseModel):
    scrape_interval_seconds: ScrapeIntervalSeconds
    retention_raw: str
    retention_5m: str
    retention_1h: str
    db_event_retention_days: int
    telegram_enabled: bool
    telegram_token_configured: bool
    telegram_token_source: Literal["database", "env", "none"]
    telegram_chat_id: str
    telegram_cooldown_minutes: int
    telegram_notify_isp: bool
    telegram_notify_incidents: bool
    telegram_notify_ip_changes: bool
    updated_by_username: str = ""
    updated_at: datetime | None = None
    disk: DiskUsageInfo
    estimate: RetentionEstimateInfo
    verification: RuntimeVerificationRead | None = None
    reload_message: str = ""


class SystemSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scrape_interval_seconds: ScrapeIntervalSeconds | None = None
    retention_raw: str | None = Field(default=None, pattern=DURATION_PATTERN)
    retention_5m: str | None = Field(default=None, pattern=DURATION_PATTERN)
    retention_1h: str | None = Field(default=None, pattern=DURATION_PATTERN)
    db_event_retention_days: int | None = Field(default=None, ge=0, le=36500)
    confirm_destructive_shorten: bool = False
    telegram_enabled: bool | None = None
    telegram_bot_token: str | None = Field(default=None, max_length=255)
    clear_telegram_token: bool = False
    telegram_chat_id: str | None = Field(default=None, max_length=120)
    telegram_cooldown_minutes: int | None = Field(default=None, ge=1, le=1440)
    telegram_notify_isp: bool | None = None
    telegram_notify_incidents: bool | None = None
    telegram_notify_ip_changes: bool | None = None

    @field_validator("retention_raw", "retention_5m", "retention_1h")
    @classmethod
    def normalize_optional_duration(cls, value: str | None) -> str | None:
        return value.strip().lower() if value is not None else None


class TelegramTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: str = Field(
        default="Tes koneksi notifikasi Telegram dari Monitora (Balai Teknik Pantai).",
        min_length=2,
        max_length=500,
    )
    override_bot_token: str | None = Field(default=None, max_length=255)
    override_chat_id: str | None = Field(default=None, max_length=120)
