"""Generator laporan Pemetaan Koneksi Fisik ('nyolok kemana aja') & Deteksi IP di balik Hub."""

import csv
import io
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from models.ip_discovery import DiscoveredIpEndpoint, IpActivityEvent
from models.location import Location
from schemas.reports import (
    ConnectionReportResponse,
    ConnectionReportRow,
    DiscoveredIpEndpointRead,
    IpActivityEventRead,
    IpActivityReportResponse,
    IpEventTypeFilter,
    ReportPeriod,
)
from services.port_occupancy import build_port_occupancy_map

PERIOD_DELTAS: dict[str, timedelta] = {
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
    "90d": timedelta(days=90),
}


def sanitize_csv_cell(value: object) -> object:
    if isinstance(value, str) and value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


def _build_location_paths(db: Session) -> dict[int, str]:
    locations = {loc.id: loc for loc in db.scalars(select(Location))}
    cache: dict[int, str] = {}
    for loc_id in locations:
        parts: list[str] = []
        cursor = locations.get(loc_id)
        seen: set[int] = set()
        while cursor is not None and cursor.id not in seen:
            seen.add(cursor.id)
            parts.append(cursor.name)
            cursor = locations.get(cursor.parent_id) if cursor.parent_id is not None else None
        cache[loc_id] = " / ".join(reversed(parts))
    return cache


def generate_connection_report(db: Session) -> ConnectionReportResponse:
    """Menyusun pemetaan lengkap tiap perangkat terhubung/nyolok ke mana beserta port & media."""
    now = datetime.now(UTC)
    devices = list(
        db.scalars(select(Device).where(Device.archived_at.is_(None)).order_by(Device.name))
    )
    dev_by_id = {d.id: d for d in devices}
    loc_paths = _build_location_paths(db)
    occupancy_map = build_port_occupancy_map(db, devices)

    rows: list[ConnectionReportRow] = []
    connected_count = 0
    unplugged_count = 0

    for dev in devices:
        loc_text = (
            loc_paths.get(dev.room_id, dev.location)
            if dev.room_id
            else dev.location or "Stok (Belum di Peta)"
        )
        is_vm_or_web = dev.kind in {
            DeviceKind.LINUX_SERVER.value,
            DeviceKind.WINDOWS_SERVER.value,
            DeviceKind.WEBSITE.value,
        }
        conn_type = ""
        parent_name = ""
        port_num = dev.uplink_port_number
        snmp_name = ""
        media = "Kabel LAN" if dev.uplink_media != "fiber" else "Fiber Optik"
        link_status = "Aktif" if dev.is_active else "Nonaktif"

        if is_vm_or_web:
            if dev.parent_device_id and dev.parent_device_id in dev_by_id:
                parent_name = dev_by_id[dev.parent_device_id].name
                conn_type = "Virtual (di Server Fisik)"
                media = "Virtual"
                connected_count += 1
            else:
                conn_type = (
                    "Website Eksternal"
                    if dev.kind == DeviceKind.WEBSITE.value
                    else "Belum Tertaut Induk"
                )
                parent_name = "Internet Publik" if dev.kind == DeviceKind.WEBSITE.value else "-"
                media = "HTTPS" if dev.kind == DeviceKind.WEBSITE.value else "-"
                if dev.kind == DeviceKind.WEBSITE.value:
                    connected_count += 1
                else:
                    unplugged_count += 1
        elif dev.uplink_type == "isp":
            conn_type = "Uplink ISP Utama"
            parent_name = dev.isp_name or "ISP (Internet Utama)"
            snmp_name = dev.wan_if_name or "WAN"
            connected_count += 1
        elif (
            dev.uplink_type == "device"
            and dev.uplink_device_id
            and dev.uplink_device_id in dev_by_id
        ):
            parent = dev_by_id[dev.uplink_device_id]
            parent_name = parent.name
            conn_type = "Kabel ke Perangkat Induk"
            slots = occupancy_map.get(parent.id, [])
            matched_slot = next((s for s in slots if s.port_number == dev.uplink_port_number), None)
            if matched_slot is not None:
                snmp_name = matched_slot.if_name
                if matched_slot.oper_status == "up":
                    link_status = "Link UP (SNMP)"
                elif matched_slot.oper_status == "down":
                    link_status = "Link DOWN (SNMP)"
            connected_count += 1
        elif dev.room_id is None:
            conn_type = "Stok Gudang"
            parent_name = "-"
            media = "-"
            link_status = "Belum Dipasang"
        else:
            conn_type = "Belum Terhubung"
            parent_name = "-"
            media = "-"
            link_status = "Kabel Terlepas / Kosong"
            unplugged_count += 1

        rows.append(
            ConnectionReportRow(
                device_id=dev.id,
                device_name=dev.web_name or dev.name,
                kind=dev.kind,
                model_name=dev.model_name or "",
                address=dev.address or "",
                location_path=loc_text or "-",
                connection_type=conn_type,
                parent_device_name=parent_name,
                port_number=port_num,
                snmp_port_name=snmp_name,
                media=media,
                link_status=link_status,
                is_active=dev.is_active,
            )
        )

    return ConnectionReportResponse(
        generated_at=now,
        total_devices=len(rows),
        connected_count=connected_count,
        unplugged_count=unplugged_count,
        rows=rows,
    )


def generate_connections_csv(db: Session) -> tuple[str, str]:
    report = generate_connection_report(db)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Nama Perangkat",
            "Jenis",
            "Model",
            "Alamat IP",
            "Lokasi Ruangan",
            "Jenis Koneksi",
            "Terhubung Ke (Induk / ISP)",
            "Nomor Port",
            "Nama Port SNMP",
            "Media Kabel",
            "Status Link",
        ]
    )
    for row in report.rows:
        writer.writerow(
            [
                sanitize_csv_cell(row.device_name),
                sanitize_csv_cell(row.kind),
                sanitize_csv_cell(row.model_name),
                sanitize_csv_cell(row.address),
                sanitize_csv_cell(row.location_path),
                sanitize_csv_cell(row.connection_type),
                sanitize_csv_cell(row.parent_device_name),
                row.port_number if row.port_number is not None else "",
                sanitize_csv_cell(row.snmp_port_name),
                sanitize_csv_cell(row.media),
                sanitize_csv_cell(row.link_status),
            ]
        )
    filename = f"laporan-koneksi-perangkat-monitora-{datetime.now(UTC):%Y-%m-%d}.csv"
    return "\ufeff" + output.getvalue(), filename


def _resolve_report_bounds(
    period: ReportPeriod,
    start_unix: int | None,
    end_unix: int | None,
) -> tuple[datetime, datetime]:
    now = datetime.now(UTC)
    if (
        period == "custom"
        and start_unix is not None
        and end_unix is not None
        and start_unix < end_unix
    ):
        return datetime.fromtimestamp(start_unix, tz=UTC), datetime.fromtimestamp(end_unix, tz=UTC)
    delta = PERIOD_DELTAS.get(period, timedelta(days=7))
    return now - delta, now


def generate_ip_activity_report(
    db: Session,
    *,
    period: ReportPeriod = "7d",
    start_unix: int | None = None,
    end_unix: int | None = None,
    gateway_device_id: int | None = None,
    port_name: str | None = None,
    event_type: IpEventTypeFilter = "all",
) -> IpActivityReportResponse:
    """Menyusun laporan endpoint aktif & riwayat IP baru/hilang di balik Hub / port MikroTik."""
    now = datetime.now(UTC)
    p_start, p_end = _resolve_report_bounds(period, start_unix, end_unix)
    dev_names = {d.id: d.name for d in db.scalars(select(Device))}

    ep_query = select(DiscoveredIpEndpoint).order_by(DiscoveredIpEndpoint.last_seen_at.desc())
    if gateway_device_id is not None:
        ep_query = ep_query.where(DiscoveredIpEndpoint.gateway_device_id == gateway_device_id)
    if port_name:
        ep_query = ep_query.where(DiscoveredIpEndpoint.if_name == port_name)
    raw_eps = list(db.scalars(ep_query))

    ev_query = (
        select(IpActivityEvent)
        .where(IpActivityEvent.occurred_at >= p_start, IpActivityEvent.occurred_at <= p_end)
        .order_by(IpActivityEvent.occurred_at.desc())
    )
    if gateway_device_id is not None:
        ev_query = ev_query.where(IpActivityEvent.gateway_device_id == gateway_device_id)
    if port_name:
        ev_query = ev_query.where(IpActivityEvent.port_name == port_name)
    if event_type != "all":
        ev_query = ev_query.where(IpActivityEvent.event_type == event_type)
    raw_evs = list(db.scalars(ev_query))

    endpoints = [
        DiscoveredIpEndpointRead(
            id=ep.id,
            gateway_device_id=ep.gateway_device_id,
            gateway_device_name=dev_names.get(ep.gateway_device_id, f"#{ep.gateway_device_id}"),
            port_id=ep.port_id,
            if_name=ep.if_name,
            downstream_device_name=ep.downstream_device_name,
            matched_device_name=(
                dev_names.get(ep.matched_device_id, "") if ep.matched_device_id else ""
            ),
            ip_address=ep.ip_address,
            mac_address=ep.mac_address,
            mac_vendor=ep.mac_vendor,
            status=ep.status,
            first_seen_at=ep.first_seen_at,
            last_seen_at=ep.last_seen_at,
            last_disconnected_at=ep.last_disconnected_at,
        )
        for ep in raw_eps
    ]
    events = [
        IpActivityEventRead(
            id=ev.id,
            gateway_device_id=ev.gateway_device_id,
            gateway_device_name=(
                ev.gateway_device_name
                or (
                    dev_names.get(ev.gateway_device_id, "")
                    if ev.gateway_device_id is not None
                    else ""
                )
            ),
            port_name=ev.port_name,
            downstream_device_name=ev.downstream_device_name,
            ip_address=ev.ip_address,
            mac_address=ev.mac_address,
            mac_vendor=ev.mac_vendor,
            matched_device_name=ev.matched_device_name,
            event_type=ev.event_type,
            occurred_at=ev.occurred_at,
            offline_duration_seconds=ev.offline_duration_seconds,
            detail=ev.detail,
        )
        for ev in raw_evs
    ]

    return IpActivityReportResponse(
        period=period,
        generated_at=now,
        period_start=p_start,
        period_end=p_end,
        total_endpoints=len(endpoints),
        online_endpoints=sum(1 for e in endpoints if e.status == "online"),
        disconnected_endpoints=sum(1 for e in endpoints if e.status != "online"),
        appeared_count=sum(1 for e in events if e.event_type == "ip_appeared"),
        disappeared_count=sum(1 for e in events if e.event_type == "ip_disappeared"),
        reconnected_count=sum(1 for e in events if e.event_type == "ip_reconnected"),
        endpoints=endpoints,
        events=events,
    )


def generate_ip_activity_csv(
    db: Session,
    *,
    period: ReportPeriod = "7d",
    start_unix: int | None = None,
    end_unix: int | None = None,
    gateway_device_id: int | None = None,
    port_name: str | None = None,
    event_type: IpEventTypeFilter = "all",
) -> tuple[str, str]:
    report = generate_ip_activity_report(
        db,
        period=period,
        start_unix=start_unix,
        end_unix=end_unix,
        gateway_device_id=gateway_device_id,
        port_name=port_name,
        event_type=event_type,
    )
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Waktu Kejadian (UTC)",
            "Jenis Event",
            "Gateway / MikroTik",
            "Port MikroTik",
            "Hub / Perangkat Jalur",
            "Alamat IP",
            "MAC Address",
            "Vendor",
            "Perangkat Terdaftar",
            "Durasi Offline (detik)",
            "Keterangan",
        ]
    )
    label_map = {
        "ip_appeared": "IP Baru Muncul",
        "ip_disappeared": "IP Hilang / Dicabut",
        "ip_reconnected": "IP Nyambung Kembali",
    }
    for ev in report.events:
        writer.writerow(
            [
                ev.occurred_at.isoformat(),
                label_map.get(ev.event_type, ev.event_type),
                sanitize_csv_cell(ev.gateway_device_name),
                sanitize_csv_cell(ev.port_name),
                sanitize_csv_cell(ev.downstream_device_name),
                sanitize_csv_cell(ev.ip_address),
                sanitize_csv_cell(ev.mac_address),
                sanitize_csv_cell(ev.mac_vendor),
                sanitize_csv_cell(ev.matched_device_name),
                ev.offline_duration_seconds if ev.offline_duration_seconds is not None else "",
                sanitize_csv_cell(ev.detail),
            ]
        )
    filename = f"laporan-deteksi-ip-hub-{datetime.now(UTC):%Y-%m-%d}.csv"
    return "\ufeff" + output.getvalue(), filename
