"""Model SQLAlchemy untuk pengaturan sistem dinamis (retensi Thanos, sampling, Telegram)."""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from db.base import Base
from models.user import utcnow


class SystemSetting(Base):
    """Konfigurasi singleton (id=1) yang dapat diatur Admin dari halaman /pengaturan."""

    __tablename__ = "system_settings"

    id: Mapped[int] = mapped_column(primary_key=True)
    scrape_interval_seconds: Mapped[int] = mapped_column(Integer, default=15)
    retention_raw: Mapped[str] = mapped_column(String(24), default="30d")
    retention_5m: Mapped[str] = mapped_column(String(24), default="180d")
    retention_1h: Mapped[str] = mapped_column(String(24), default="3y")
    db_event_retention_days: Mapped[int] = mapped_column(Integer, default=365)
    telegram_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    telegram_bot_token_encrypted: Mapped[str] = mapped_column(Text, default="")
    telegram_chat_id: Mapped[str] = mapped_column(String(120), default="")
    telegram_cooldown_minutes: Mapped[int] = mapped_column(Integer, default=15)
    telegram_notify_isp: Mapped[bool] = mapped_column(Boolean, default=True)
    telegram_notify_incidents: Mapped[bool] = mapped_column(Boolean, default=True)
    telegram_notify_ip_changes: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_by_username: Mapped[str] = mapped_column(String(120), default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
