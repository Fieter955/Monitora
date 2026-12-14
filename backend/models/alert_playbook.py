from datetime import datetime
from enum import StrEnum

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from db.base import Base
from models.user import utcnow


class AlertProblemCategory(StrEnum):
    NETWORK = "network"
    WEB = "web"
    SERVER = "server"
    CCTV = "cctv"
    OTHER = "other"


class AlertProblemType(Base):
    __tablename__ = "alert_problem_types"

    id: Mapped[int] = mapped_column(primary_key=True)
    alert_code: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(200))
    category: Mapped[str] = mapped_column(
        String(32), default=AlertProblemCategory.OTHER.value, index=True
    )
    default_severity: Mapped[str] = mapped_column(String(20), default="warning")
    description: Mapped[str] = mapped_column(Text, default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    options: Mapped[list["AlertResolutionOption"]] = relationship(
        back_populates="problem_type",
        cascade="all, delete-orphan",
        order_by="AlertResolutionOption.sort_order, AlertResolutionOption.id",
    )


class AlertResolutionOption(Base):
    __tablename__ = "alert_resolution_options"

    id: Mapped[int] = mapped_column(primary_key=True)
    problem_type_id: Mapped[int] = mapped_column(
        ForeignKey("alert_problem_types.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(240))
    steps: Mapped[str] = mapped_column(Text, default="")
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    problem_type: Mapped[AlertProblemType] = relationship(back_populates="options")


class AlertResolution(Base):
    __tablename__ = "alert_resolutions"

    id: Mapped[int] = mapped_column(primary_key=True)
    alert_fingerprint: Mapped[str] = mapped_column(String(255), index=True)
    alert_code: Mapped[str] = mapped_column(String(120), default="", index=True)
    alert_name: Mapped[str] = mapped_column(String(200))
    severity: Mapped[str] = mapped_column(String(32), default="warning")
    instance: Mapped[str] = mapped_column(String(255), default="")
    target_label: Mapped[str] = mapped_column(String(255), default="")
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True
    )
    problem_type_id: Mapped[int | None] = mapped_column(
        ForeignKey("alert_problem_types.id", ondelete="SET NULL"), nullable=True
    )
    selected_options: Mapped[list[dict]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), default=list
    )
    notes: Mapped[str] = mapped_column(Text, default="")
    resolved_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    resolved_by_name: Mapped[str] = mapped_column(String(160), default="")
    resolved_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
