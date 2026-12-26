"""Model SQLAlchemy untuk memori riwayat insiden dan catatan Post-Mortem operasional."""

from datetime import UTC, datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from db.base import Base


def _utcnow() -> datetime:
    return datetime.now(UTC)


class IncidentRecord(Base):
    """Rekaman siklus hidup insiden (open -> resolved) hasil Auto-Triage beserta Post-Mortem Admin."""

    __tablename__ = "incident_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="open", index=True)
    severity: Mapped[str] = mapped_column(String(20), nullable=False, default="warning")
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    root_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    root_device_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    root_device_kind: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    location_path: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    uplink_summary: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    alert_codes_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    downstream_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    downstream_summary_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    auto_probe_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    triage_verdict: Mapped[str] = mapped_column(Text, nullable=False, default="")
    stock_hint_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    root_cause_category: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    resolution_notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    resolved_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    resolved_by_username: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False, index=True
    )
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_probed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    telegram_notified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    telegram_resolved_notified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    restored_archive_uid: Mapped[str | None] = mapped_column(
        String(80), nullable=True, index=True
    )
    archive_dedup_hash: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True
    )
