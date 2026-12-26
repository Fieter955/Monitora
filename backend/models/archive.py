"""Model SQLAlchemy untuk konfigurasi penyimpanan NAS dan metadata paket arsip/snapshot."""

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from db.base import Base
from models.user import utcnow


class NasStorageConfig(Base):
    """Konfigurasi singleton (id=1) koneksi NAS kantor untuk penyimpanan arsip jangka panjang."""

    __tablename__ = "nas_storage_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    backend_type: Mapped[str] = mapped_column(String(16), default="smb")
    host: Mapped[str] = mapped_column(String(255), default="")
    port: Mapped[int] = mapped_column(Integer, default=445)
    share_or_bucket: Mapped[str] = mapped_column(String(160), default="")
    base_path: Mapped[str] = mapped_column(String(255), default="monitora-archives")
    username: Mapped[str] = mapped_column(String(160), default="")
    credentials_encrypted: Mapped[str] = mapped_column(Text, default="")
    use_tls: Mapped[bool] = mapped_column(Boolean, default=False)
    last_tested_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_test_ok: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    last_test_message: Mapped[str] = mapped_column(String(500), default="")
    updated_by_username: Mapped[str] = mapped_column(String(120), default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class DataArchive(Base):
    """Rekaman paket arsip rentang tanggal atau snapshot full backup beserta status mount."""

    __tablename__ = "data_archives"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    archive_uid: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    kind: Mapped[str] = mapped_column(String(24), default="range_archive", index=True)
    label: Mapped[str] = mapped_column(String(200), default="")
    range_start: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    range_end: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    include_thanos: Mapped[bool] = mapped_column(Boolean, default=True)
    include_postgres: Mapped[bool] = mapped_column(Boolean, default=True)
    include_librenms: Mapped[bool] = mapped_column(Boolean, default=False)
    prune_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    pruned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    storage_location: Mapped[str] = mapped_column(String(24), default="local_staging")
    remote_filename: Mapped[str] = mapped_column(String(255), default="")
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    sha256: Mapped[str] = mapped_column(String(64), default="")
    thanos_block_ids_json: Mapped[str] = mapped_column(Text, default="[]")
    pruned_block_ids_json: Mapped[str] = mapped_column(Text, default="[]")
    postgres_counts_json: Mapped[str] = mapped_column(Text, default="{}")
    warnings_json: Mapped[str] = mapped_column(Text, default="[]")
    status: Mapped[str] = mapped_column(String(24), default="queued", index=True)
    progress_percent: Mapped[int] = mapped_column(Integer, default=0)
    progress_stage: Mapped[str] = mapped_column(String(160), default="")
    error_message: Mapped[str] = mapped_column(Text, default="")
    mounted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    mounted_by_username: Mapped[str] = mapped_column(String(120), default="")
    created_by_username: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
