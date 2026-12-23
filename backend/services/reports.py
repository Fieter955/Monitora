"""Layanan penyusunan laporan operasional SLA/uptime, rekap insiden, dan ekspor CSV berkala."""

import csv
import io
import math
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from models.incident import IncidentRecord
from schemas.reports import (
    ReportDeviceRow,
    ReportIncidentRow,
    ReportPeriod,
    ReportSummaryRead,
)
from services.device import is_in_maintenance
from services.prometheus import SUMMARY_QUERIES, prometheus_client

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)

PERIOD_DELTAS: dict[ReportPeriod, timedelta] = {
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}


def _sanitize_csv_cell(value: object) -> object:
    if isinstance(value, str) and value:
        if value[0] in ("=", "+", "-", "@", "\t", "\r"):
            return f"'{value}"
    return value


def _safe_query_map(expression: str, *, use_max: bool = False) -> dict[str, float]:
    values: dict[str, float] = {}
    for item in prometheus_client.query(expression):
        instance = item.get("metric", {}).get("instance")
        raw_val = item.get("value", [None, None])[1]
        if not instance or raw_val is None:
            continue
        try:
            num = float(raw_val)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(num):
            continue
        key = str(instance)
        values[key] = max(values.get(key, num), num) if use_max else num
    return values


def _round_opt(value: float | None) -> float | None:
    return round(value, 2) if value is not None else None


def _aware_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _fetch_period_metrics(period: ReportPeriod) -> tuple[bool, dict[str, dict[str, float]], str | None]:
    try:
        maps: dict[str, dict[str, float]] = {
            "up_sla": _safe_query_map(f"avg_over_time(up[{period}]) * 100"),
            "probe_sla": _safe_query_map(f"avg_over_time(probe_success[{period}]) * 100"),
            "cpu_avg": _safe_query_map(
                f"avg_over_time(monitora:cpu_usage_percent[{period}])"
            ),
            "cpu_max": _safe_query_map(
                f"max_over_time(monitora:cpu_usage_percent[{period}])"
            ),
            "mem_avg": _safe_query_map(
                f"avg_over_time(monitora:memory_usage_percent[{period}])"
            ),
            "disk": _safe_query_map(SUMMARY_QUERIES["disk"][0], use_max=True),
            "web_lat": _safe_query_map(
                f'avg_over_time(probe_duration_seconds{{job="blackbox"}}[{period}]) * 1000'
            ),
        }
        if not maps["cpu_avg"]:
            maps["cpu_avg"] = _safe_query_map(SUMMARY_QUERIES["cpu"][0])
        if not maps["mem_avg"]:
            maps["mem_avg"] = _safe_query_map(SUMMARY_QUERIES["memory"][0])
        return True, maps, None
    except (httpx.HTTPError, RuntimeError, ValueError) as exc:
        return False, {}, f"Data historis Prometheus sementara tidak tersedia: {exc}"


def _resolve_device_sla_row(
    device: Device,
    maps: dict[str, dict[str, float]],
    incident_counts: dict[int, int],
    *,
    is_admin: bool,
    prom_available: bool,
    now: datetime,
) -> ReportDeviceRow:
    target = device.prometheus_target
    is_vm = device.kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}
    is_external_web = device.kind == DeviceKind.WEBSITE.value
    web_target = (device.web_url or "").strip() or (target if is_external_web else "")
    in_maint = is_in_maintenance(device, now=now)

    up_sla = maps.get("up_sla", {})
    probe_sla = maps.get("probe_sla", {})
    cpu_avg_map = maps.get("cpu_avg", {})
    cpu_max_map = maps.get("cpu_max", {})
    mem_avg_map = maps.get("mem_avg", {})
    disk_map = maps.get("disk", {})
    web_lat_map = maps.get("web_lat", {})

    vm_uptime = _round_opt(up_sla.get(target)) if (prom_available and is_vm) else None
    web_uptime = (
        _round_opt(probe_sla.get(web_target)) if (prom_available and web_target) else None
    )
    if device.prometheus_job in {"icmp", "blackbox"}:
        primary_uptime = _round_opt(probe_sla.get(web_target or target)) if prom_available else None
    elif is_vm and vm_uptime is not None and web_uptime is not None:
        primary_uptime = min(vm_uptime, web_uptime)
    elif is_vm:
        primary_uptime = vm_uptime if vm_uptime is not None else web_uptime
    else:
        primary_uptime = _round_opt(up_sla.get(target)) if prom_available else None

    if in_maint:
        status = "maintenance"
    elif not device.is_active:
        status = "inactive"
    elif primary_uptime is None:
        status = "unknown"
    elif primary_uptime >= 99.0:
        status = "online"
    elif primary_uptime >= 95.0:
        status = "warning"
    else:
        status = "offline"

    raw_kind = device.kind.value if hasattr(device.kind, "value") else device.kind
    display_name = device.name if is_admin else (device.web_name or device.name)
    display_kind = raw_kind if is_admin else DeviceKind.WEBSITE.value
    display_addr = device.address if is_admin else "-"
    display_loc = device.location if is_admin else "-"

    return ReportDeviceRow(
        device_id=device.id,
        name=display_name,
        kind=display_kind,
        address=display_addr,
        location=display_loc,
        status=status,
        uptime_percent=primary_uptime,
        vm_uptime_percent=vm_uptime,
        web_uptime_percent=web_uptime,
        avg_cpu_percent=_round_opt(cpu_avg_map.get(target)) if prom_available else None,
        max_cpu_percent=_round_opt(cpu_max_map.get(target)) if prom_available else None,
        avg_memory_percent=_round_opt(mem_avg_map.get(target)) if prom_available else None,
        disk_percent=_round_opt(disk_map.get(target)) if prom_available else None,
        avg_web_latency_ms=(
            _round_opt(web_lat_map.get(web_target)) if (prom_available and web_target) else None
        ),
        incident_count=incident_counts.get(device.id, 0),
        in_maintenance=in_maint,
        is_active=device.is_active,
    )


def generate_report_summary(
    db: Session,
    *,
    period: ReportPeriod = "7d",
    is_admin: bool = True,
) -> ReportSummaryRead:
    """Menyusun ringkasan SLA/uptime dan rekap insiden dalam rentang waktu yang dipilih."""
    now = datetime.now(UTC)
    period_start = now - PERIOD_DELTAS[period]

    query = select(Device).where(Device.archived_at.is_(None)).order_by(Device.name)
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
    devices = list(db.scalars(query))
    visible_ids = {d.id for d in devices}

    incident_query = (
        select(IncidentRecord)
        .where(
            or_(
                IncidentRecord.started_at >= period_start,
                IncidentRecord.status == "open",
            )
        )
        .order_by(IncidentRecord.started_at.desc())
    )
    raw_incidents = list(db.scalars(incident_query))
    incidents: list[IncidentRecord] = []
    incident_counts: dict[int, int] = {}
    for inc in raw_incidents:
        if not is_admin:
            if inc.root_device_id is None or inc.root_device_id not in visible_ids:
                continue
        incidents.append(inc)
        if inc.root_device_id is not None:
            incident_counts[inc.root_device_id] = incident_counts.get(inc.root_device_id, 0) + 1

    prom_available, maps, message = _fetch_period_metrics(period)
    rows = [
        _resolve_device_sla_row(
            device,
            maps,
            incident_counts,
            is_admin=is_admin,
            prom_available=prom_available,
            now=now,
        )
        for device in devices
    ]

    sla_values = [r.uptime_percent for r in rows if r.uptime_percent is not None]
    average_uptime = round(sum(sla_values) / len(sla_values), 2) if sla_values else None
    healthy_sla_count = sum(
        1 for r in rows if r.uptime_percent is not None and r.uptime_percent >= 99.0
    )

    open_count = sum(1 for i in incidents if i.status == "open")
    resolved_count = sum(1 for i in incidents if i.status == "resolved")
    resolved_durations = [
        i.duration_seconds
        for i in incidents
        if i.status == "resolved" and i.duration_seconds is not None and i.duration_seconds >= 0
    ]
    mttr_seconds = (
        round(sum(resolved_durations) / len(resolved_durations))
        if resolved_durations
        else None
    )

    device_by_id = {d.id: d for d in devices}
    incident_rows: list[ReportIncidentRow] = []
    for inc in incidents:
        dev = device_by_id.get(inc.root_device_id) if inc.root_device_id is not None else None
        if is_admin:
            title = inc.title
            root_name = inc.root_device_name
            loc = inc.location_path
        else:
            safe_name = (dev.web_name or dev.name) if dev is not None else "Layanan"
            title = f"Gangguan pada {safe_name}"
            root_name = safe_name
            loc = "-"
        incident_rows.append(
            ReportIncidentRow(
                id=inc.id,
                title=title,
                severity=inc.severity,
                status=inc.status,
                root_device_name=root_name,
                location_path=loc,
                root_cause_category=inc.root_cause_category,
                resolution_notes=inc.resolution_notes,
                started_at=_aware_utc(inc.started_at) or now,
                resolved_at=_aware_utc(inc.resolved_at),
                duration_seconds=inc.duration_seconds,
            )
        )

    return ReportSummaryRead(
        period=period,
        generated_at=now,
        period_start=period_start,
        prometheus_available=prom_available,
        total_targets=len(rows),
        healthy_sla_count=healthy_sla_count,
        average_uptime_percent=average_uptime,
        total_incidents=len(incident_rows),
        open_incidents=open_count,
        resolved_incidents=resolved_count,
        mttr_seconds=mttr_seconds,
        devices=rows,
        incidents=incident_rows,
        message=message,
    )


def generate_status_csv(
    db: Session,
    *,
    period: ReportPeriod = "24h",
    is_admin: bool = True,
) -> tuple[str, str]:
    """Menghasilkan berkas CSV UTF-8 dengan ringkasan SLA, resource, dan jumlah insiden per periode."""
    report = generate_report_summary(db, period=period, is_admin=is_admin)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Nama",
            "Jenis",
            "Alamat",
            "Lokasi",
            "Status",
            f"Uptime SLA {period} (%)",
            f"SLA VM {period} (%)",
            f"SLA Web {period} (%)",
            f"CPU Rata-rata {period} (%)",
            f"CPU Puncak {period} (%)",
            f"Memori Rata-rata {period} (%)",
            "Disk (%)",
            f"Latensi Web Rata-rata {period} (ms)",
            f"Insiden ({period})",
            "Pemeliharaan",
            "Aktif",
        ]
    )
    for row in report.devices:
        writer.writerow(
            [
                _sanitize_csv_cell(row.name),
                _sanitize_csv_cell(row.kind),
                _sanitize_csv_cell(row.address),
                _sanitize_csv_cell(row.location),
                _sanitize_csv_cell(row.status),
                row.uptime_percent if row.uptime_percent is not None else "",
                row.vm_uptime_percent if row.vm_uptime_percent is not None else "",
                row.web_uptime_percent if row.web_uptime_percent is not None else "",
                row.avg_cpu_percent if row.avg_cpu_percent is not None else "",
                row.max_cpu_percent if row.max_cpu_percent is not None else "",
                row.avg_memory_percent if row.avg_memory_percent is not None else "",
                row.disk_percent if row.disk_percent is not None else "",
                row.avg_web_latency_ms if row.avg_web_latency_ms is not None else "",
                row.incident_count,
                "Ya" if row.in_maintenance else "Tidak",
                "Ya" if row.is_active else "Tidak",
            ]
        )

    filename = f"laporan-sla-monitora-{period}-{datetime.now(UTC):%Y-%m-%d}.csv"
    return "\ufeff" + output.getvalue(), filename
