"""Skema Pydantic untuk konfigurasi NAS, pratinjau arsip rentang tanggal, & mount/unmount."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

NasBackendType = Literal["smb", "s3", "local"]
ArchiveKind = Literal["range_archive", "full_snapshot"]
ArchiveTarget = Literal["nas", "local_download"]
ArchiveStatus = Literal["queued", "running", "stored", "mounted", "failed"]


class NasConfigRead(BaseModel):
    enabled: bool
    backend_type: NasBackendType
    host: str = ""
    port: int = 445
    share_or_bucket: str = ""
    base_path: str = "monitora-archives"
    username: str = ""
    password_configured: bool = False
    use_tls: bool = False
    last_tested_at: datetime | None = None
    last_test_ok: bool | None = None
    last_test_message: str = ""
    updated_by_username: str = ""
    updated_at: datetime | None = None


class NasConfigUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool | None = None
    backend_type: NasBackendType | None = None
    host: str | None = Field(default=None, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65535)
    share_or_bucket: str | None = Field(default=None, max_length=160)
    base_path: str | None = Field(default=None, max_length=255)
    username: str | None = Field(default=None, max_length=160)
    password: str | None = Field(default=None, max_length=512)
    clear_password: bool = False
    use_tls: bool | None = None


class NasTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    backend_type: NasBackendType | None = None
    host: str | None = Field(default=None, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65535)
    share_or_bucket: str | None = Field(default=None, max_length=160)
    base_path: str | None = Field(default=None, max_length=255)
    username: str | None = Field(default=None, max_length=160)
    password: str | None = Field(default=None, max_length=512)
    use_tls: bool | None = None


class NasTestResponse(BaseModel):
    ok: bool
    message: str
    free_gb: float | None = None
    tested_at: datetime


class ArchivePreviewNotice(BaseModel):
    level: Literal["info", "warning", "danger"]
    title: str
    detail: str


class ArchivePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    range_start: datetime
    range_end: datetime
    include_thanos: bool = True
    include_postgres: bool = True


class ArchivePreviewResponse(BaseModel):
    range_start: datetime
    range_end: datetime
    minio_reachable: bool
    export_block_count: int = 0
    prunable_block_count: int = 0
    straddling_block_count: int = 0
    estimated_export_mb: float = 0.0
    estimated_freed_mb: float = 0.0
    outage_count: int = 0
    ip_event_count: int = 0
    incident_count: int = 0
    nas_configured: bool = False
    nas_backend_type: str = ""
    notices: list[ArchivePreviewNotice] = Field(default_factory=list)


class ArchiveCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(default="", max_length=200)
    range_start: datetime
    range_end: datetime
    include_thanos: bool = True
    include_postgres: bool = True
    target: ArchiveTarget = "nas"
    prune_after_archive: bool = False
    confirm_prune: bool = False


class SnapshotCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(default="", max_length=200)
    include_librenms: bool = True
    target: ArchiveTarget = "nas"


class PostgresArchiveCounts(BaseModel):
    outages: int = 0
    ip_events: int = 0
    incidents: int = 0


class DataArchiveRead(BaseModel):
    id: int
    archive_uid: str
    kind: ArchiveKind
    label: str
    range_start: datetime | None = None
    range_end: datetime | None = None
    include_thanos: bool
    include_postgres: bool
    include_librenms: bool
    prune_requested: bool
    pruned_at: datetime | None = None
    storage_location: str
    remote_filename: str
    size_bytes: int
    sha256: str
    thanos_block_count: int = 0
    pruned_block_count: int = 0
    postgres_counts: PostgresArchiveCounts = Field(default_factory=PostgresArchiveCounts)
    warnings: list[str] = Field(default_factory=list)
    status: ArchiveStatus
    progress_percent: int
    progress_stage: str
    error_message: str
    local_file_available: bool = False
    mounted_at: datetime | None = None
    mounted_by_username: str = ""
    created_by_username: str = ""
    created_at: datetime
    updated_at: datetime


class MountedArchiveSummaryItem(BaseModel):
    id: int
    archive_uid: str
    label: str
    range_start: datetime | None = None
    range_end: datetime | None = None
    mounted_at: datetime | None = None


class MountedArchiveSummaryResponse(BaseModel):
    mounted_count: int
    archives: list[MountedArchiveSummaryItem] = Field(default_factory=list)


class NasScanResponse(BaseModel):
    scanned_files: int
    added_count: int
    message: str
