"""Model SQLAlchemy untuk pelacakan IP di balik Hub dan histori konektivitas (ISP vs perangkat)."""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from db.base import Base
from models.user import utcnow


class DiscoveredIpEndpoint(Base):
    """Status terkini alamat IP yang terdeteksi lewat tabel ARP SNMP pada port MikroTik/Switch."""

    __tablename__ = "discovered_ip_endpoints"
    __table_args__ = (
        UniqueConstraint("gateway_device_id", "ip_address", name="uq_discovered_ip_gateway_addr"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    gateway_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True
    )
    port_id: Mapped[int | None] = mapped_column(
        ForeignKey("network_ports.id", ondelete="SET NULL"), nullable=True, index=True
    )
    if_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    if_name: Mapped[str] = mapped_column(String(160), default="")
    downstream_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True
    )
    downstream_device_name: Mapped[str] = mapped_column(String(160), default="")
    matched_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True
    )
    ip_address: Mapped[str] = mapped_column(String(64), index=True)
    mac_address: Mapped[str] = mapped_column(String(40), default="")
    mac_vendor: Mapped[str] = mapped_column(String(120), default="")
    status: Mapped[str] = mapped_column(String(20), default="online", index=True)
    consecutive_misses: Mapped[int] = mapped_column(Integer, default=0)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_disconnected_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class IpActivityEvent(Base):
    """Riwayat kronologis muncul, hilang/dicabut, dan terhubung kembali suatu IP di balik Hub."""

    __tablename__ = "ip_activity_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    endpoint_id: Mapped[int | None] = mapped_column(
        ForeignKey("discovered_ip_endpoints.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    gateway_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True
    )
    gateway_device_name: Mapped[str] = mapped_column(String(160), default="")
    port_name: Mapped[str] = mapped_column(String(160), default="")
    downstream_device_name: Mapped[str] = mapped_column(String(160), default="")
    ip_address: Mapped[str] = mapped_column(String(64), index=True)
    mac_address: Mapped[str] = mapped_column(String(40), default="")
    mac_vendor: Mapped[str] = mapped_column(String(120), default="")
    matched_device_name: Mapped[str] = mapped_column(String(160), default="")
    event_type: Mapped[str] = mapped_column(String(24), index=True)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    offline_duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    detail: Mapped[str] = mapped_column(String(255), default="")
    restored_archive_uid: Mapped[str | None] = mapped_column(
        String(80), nullable=True, index=True
    )
    archive_dedup_hash: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True
    )


class ConnectivityOutageEvent(Base):
    """Riwayat terputus & pulih yang akurat hingga satuan detik, terpisah ISP vs perangkat lain."""

    __tablename__ = "connectivity_outage_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    scope: Mapped[str] = mapped_column(String(16), index=True)
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True
    )
    device_name: Mapped[str] = mapped_column(String(160), default="")
    interface_name: Mapped[str] = mapped_column(String(160), default="")
    cause_code: Mapped[str] = mapped_column(String(64), default="")
    summary: Mapped[str] = mapped_column(String(255), default="")
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    restored_archive_uid: Mapped[str | None] = mapped_column(
        String(80), nullable=True, index=True
    )
    archive_dedup_hash: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True
    )
