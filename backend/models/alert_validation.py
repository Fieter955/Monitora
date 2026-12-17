from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from db.base import Base
from models.user import utcnow


class AlertValidation(Base):
    """Catatan validasi manusia atas alert yang kondisinya dinyatakan wajar."""

    __tablename__ = "alert_validations"

    id: Mapped[int] = mapped_column(primary_key=True)
    alert_code: Mapped[str] = mapped_column(String(120), index=True)
    instance: Mapped[str] = mapped_column(String(255), default="", index=True)
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True
    )
    device_name: Mapped[str] = mapped_column(String(200), default="")
    match_summary: Mapped[str] = mapped_column(String(500), default="")
    action_taken: Mapped[str] = mapped_column(String(64), default="mark_normal")
    reason: Mapped[str] = mapped_column(Text, default="")
    validated_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    validated_by_username: Mapped[str] = mapped_column(String(120), default="")
    validated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
