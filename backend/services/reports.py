"""Layanan laporan SLA/uptime, statistik Upload/Download, & riwayat putus ISP vs perangkat."""

import csv
import io
import math
import re
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from core.exceptions import InvalidArgumentError
from models.device import Device, DeviceKind
from models.incident import IncidentRecord
from models.ip_discovery import ConnectivityOutageEvent
from schemas.reports import (
    OutageReportRow,
    ReportDeviceRow,
    ReportIncidentRow,
    ReportPeriod,
    ReportSummaryRead,
)
from services.device import is_in_maintenance
from services.prometheus import SUMMARY_QUERIES, prometheus_client
from services.report_exports import sanitize_csv_cell

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)
PERIOD_DELTAS: dict[str, timedelta] = {
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
    "90d": timedelta(days=90),
}


def _safe_query_map(
    expression: str,
    *,
    use_max: bool = False,
    time_unix: int | None = None,
    max_source_resolution: str | None = None,
) -> dict[str, float]:
    values: dict[str, float] = {}
    if time_unix is not None or max_source_resolution is not None:
        raw_items = prometheus_client.query(
            expression,
            time_unix=time_unix,
            max_source_resolution=max_source_resolution,
        )
    else:
        raw_items = prometheus_client.query(expression)
    for item in raw_items:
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
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


def _resolve_window(
    period: ReportPeriod,
    start_unix: int | None,
    end_unix: int | None,
) -> tuple[datetime, datetime, str, str | None]:
    now = datetime.now(UTC)
    if period == "custom":
        if start_unix is None or end_unix is None or start_unix >= end_unix:
            raise InvalidArgumentError(
                "Rentang tanggal kustom memerlukan start_unix dan end_unix valid."
            )
        p_start = datetime.fromtimestamp(start_unix, tz=UTC)
        p_end = datetime.fromtimestamp(end_unix, tz=UTC)
    else:
        p_end = now
        p_start = now - PERIOD_DELTAS[period]

    window_days = max(1, int(math.ceil((p_end - p_start).total_seconds() / 86_400)))
    age_days = max(1, int(math.ceil((now - p_start).total_seconds() / 86_400)))
    effective_days = max(window_days, age_days)
    prom_dur = f"{window_days}d" if period != "24h" else "24h"
    if effective_days > 180:
        _res_label, max_res = "1h", "1h"
    elif period == "custom" and effective_days > 14:
        _res_label, max_res = "1h", "1h"
    elif effective_days > 30:
        _res_label, max_res = "5m", "5m"
    else:
        _res_label, max_res = "raw", None
    return p_start, p_end, prom_dur, max_res if max_res else None


def _fetch_period_metrics(
    prom_dur: str,
    *,
    time_unix: int | None,
    max_source_resolution: str | None,
) -> tuple[bool, dict[str, dict[str, float]], str | None]:
    rx_rate = f'(sum by(instance) (rate(ifHCInOctets[{prom_dur}])) * 8)'
    tx_rate = f'(sum by(instance) (rate(ifHCOutOctets[{prom_dur}])) * 8)'
    rx_sub = "sum by(instance) (rate(ifHCInOctets[5m])) * 8"
    tx_sub = "sum by(instance) (rate(ifHCOutOctets[5m])) * 8"
    kw = {"time_unix": time_unix, "max_source_resolution": max_source_resolution}
    try:
        maps: dict[str, dict[str, float]] = {
            "up_sla": _safe_query_map(f"avg_over_time(up[{prom_dur}]) * 100", **kw),
            "probe_sla": _safe_query_map(f"avg_over_time(probe_success[{prom_dur}]) * 100", **kw),
            "cpu_avg": _safe_query_map(
                f"avg_over_time(monitora:cpu_usage_percent[{prom_dur}])", **kw
            ),
            "cpu_max": _safe_query_map(
                f"max_over_time(monitora:cpu_usage_percent[{prom_dur}])", **kw
            ),
            "mem_avg": _safe_query_map(
                f"avg_over_time(monitora:memory_usage_percent[{prom_dur}])", **kw
            ),
            "disk": _safe_query_map(SUMMARY_QUERIES["disk"][0], use_max=True, **kw),
            "web_lat": _safe_query_map(
                f'avg_over_time(probe_duration_seconds{{job="blackbox"}}[{prom_dur}]) * 1000', **kw
            ),
            "rx_avg": _safe_query_map(rx_rate, **kw),
            "tx_avg": _safe_query_map(tx_rate, **kw),
            "rx_max": _safe_query_map(f"max_over_time(({rx_sub})[{prom_dur}:5m])", **kw),
            "rx_min": _safe_query_map(f"min_over_time(({rx_sub})[{prom_dur}:5m])", **kw),
            "tx_max": _safe_query_map(f"max_over_time(({tx_sub})[{prom_dur}:5m])", **kw),
            "tx_min": _safe_query_map(f"min_over_time(({tx_sub})[{prom_dur}:5m])", **kw),
        }
        if not maps["cpu_avg"]:
            maps["cpu_avg"] = _safe_query_map(SUMMARY_QUERIES["cpu"][0], **kw)
        if not maps["mem_avg"]:
            maps["mem_avg"] = _safe_query_map(SUMMARY_QUERIES["memory"][0], **kw)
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
    is_ext = device.kind == DeviceKind.WEBSITE.value
    web_target = (device.web_url or "").strip() or (target if is_ext else "")
    in_maint = is_in_maintenance(device, now=now)

    vm_uptime = (
        _round_opt(maps.get("up_sla", {}).get(target)) if (prom_available and is_vm) else None
    )
    web_uptime = (
        _round_opt(maps.get("probe_sla", {}).get(web_target))
        if (prom_available and web_target)
        else None
    )
    if device.prometheus_job in {"icmp", "blackbox"}:
        primary_uptime = (
            _round_opt(maps.get("probe_sla", {}).get(web_target or target))
            if prom_available
            else None
        )
    elif is_vm and vm_uptime is not None and web_uptime is not None:
        primary_uptime = min(vm_uptime, web_uptime)
    elif is_vm:
        primary_uptime = vm_uptime if vm_uptime is not None else web_uptime
    else:
        primary_uptime = _round_opt(maps.get("up_sla", {}).get(target)) if prom_available else None

    status = (
        "maintenance"
        if in_maint
        else "inactive"
        if not device.is_active
        else "unknown"
        if primary_uptime is None
        else "online"
        if primary_uptime >= 99.0
        else "warning"
        if primary_uptime >= 95.0
        else "offline"
    )
    raw_kind = device.kind.value if hasattr(device.kind, "value") else device.kind
    return ReportDeviceRow(
        device_id=device.id,
        name=device.name if is_admin else (device.web_name or device.name),
        kind=raw_kind if is_admin else DeviceKind.WEBSITE.value,
        address=device.address if is_admin else "-",
        location=device.location if is_admin else "-",
        status=status,
        uptime_percent=primary_uptime,
        vm_uptime_percent=vm_uptime,
        web_uptime_percent=web_uptime,
        avg_cpu_percent=(
            _round_opt(maps.get("cpu_avg", {}).get(target)) if prom_available else None
        ),
        max_cpu_percent=(
            _round_opt(maps.get("cpu_max", {}).get(target)) if prom_available else None
        ),
        avg_memory_percent=(
            _round_opt(maps.get("mem_avg", {}).get(target)) if prom_available else None
        ),
        disk_percent=_round_opt(maps.get("disk", {}).get(target)) if prom_available else None,
        avg_web_latency_ms=(
            _round_opt(maps.get("web_lat", {}).get(web_target))
            if (prom_available and web_target)
            else None
        ),
        max_download_bps=(
            _round_opt(maps.get("rx_max", {}).get(target))
            if (prom_available and is_admin)
            else None
        ),
        min_download_bps=(
            _round_opt(maps.get("rx_min", {}).get(target))
            if (prom_available and is_admin)
            else None
        ),
        avg_download_bps=(
            _round_opt(maps.get("rx_avg", {}).get(target))
            if (prom_available and is_admin)
            else None
        ),
        max_upload_bps=(
            _round_opt(maps.get("tx_max", {}).get(target))
            if (prom_available and is_admin)
            else None
        ),
        min_upload_bps=(
            _round_opt(maps.get("tx_min", {}).get(target))
            if (prom_available and is_admin)
            else None
        ),
        avg_upload_bps=(
            _round_opt(maps.get("tx_avg", {}).get(target))
            if (prom_available and is_admin)
            else None
        ),
        incident_count=incident_counts.get(device.id, 0),
        in_maintenance=in_maint,
        is_active=device.is_active,
    )


_IP_PORT_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b")

_ISP_CAUSE_SUMMARIES = {
    "isp_upstream": "Jalur internet utama dari penyedia layanan (ISP) sempat terputus",
    "wan_link": "Kabel jalur internet utama kantor sempat terputus",
    "lan_or_router": "Perangkat penghubung internet utama kantor sempat tidak merespons",
    "dns": "Pembacaan alamat website internet (DNS) sempat bermasalah",
    "https": "Koneksi aman (HTTPS) menuju internet luar sempat terhambat",
}


def _fetch_outages(
    db: Session,
    period_start: datetime,
    period_end: datetime,
    *,
    is_admin: bool,
    visible_ids: set[int],
    devices_by_id: dict[int, Device],
) -> tuple[list[OutageReportRow], list[OutageReportRow]]:
    rows = list(
        db.scalars(
            select(ConnectivityOutageEvent)
            .where(
                or_(
                    ConnectivityOutageEvent.started_at >= period_start,
                    ConnectivityOutageEvent.status == "open",
                ),
                ConnectivityOutageEvent.started_at <= period_end,
            )
            .order_by(ConnectivityOutageEvent.started_at.desc())
        )
    )
    isp_outages: list[OutageReportRow] = []
    device_outages: list[OutageReportRow] = []
    for ev in rows:
        if not is_admin and ev.scope == "device" and ev.device_id not in visible_ids:
            continue
        if is_admin:
            display_name = ev.device_name
            display_interface = ev.interface_name
            display_summary = ev.summary
        elif ev.scope == "isp":
            display_name = "Jalur Internet Utama (ISP)"
            display_interface = ""
            if ev.summary and not _IP_PORT_RE.search(ev.summary):
                display_summary = ev.summary
            else:
                display_summary = _ISP_CAUSE_SUMMARIES.get(
                    ev.cause_code, "Gangguan jalur internet utama kantor (ISP)"
                )
        else:
            dev = devices_by_id.get(ev.device_id) if ev.device_id is not None else None
            display_name = (
                (dev.web_name or dev.name) if dev is not None else "Layanan Website"
            )
            display_interface = ""
            if ev.cause_code == "web_down":
                display_summary = (
                    f"Halaman website {display_name} sempat tidak dapat dibuka"
                )
            elif ev.cause_code == "vm_down":
                display_summary = (
                    f"Mesin Virtual (VM) {display_name} sempat tidak merespons"
                )
            else:
                display_summary = (
                    f"Gangguan konektivitas pada layanan {display_name}"
                )
        item = OutageReportRow(
            id=ev.id,
            scope="isp" if ev.scope == "isp" else "device",
            device_id=ev.device_id if is_admin else None,
            device_name=display_name,
            interface_name=display_interface,
            cause_code=ev.cause_code,
            summary=display_summary,
            status="open" if ev.status == "open" else "resolved",
            started_at=_aware_utc(ev.started_at) or period_start,
            resolved_at=_aware_utc(ev.resolved_at),
            duration_seconds=ev.duration_seconds,
        )
        if ev.scope == "isp":
            isp_outages.append(item)
        else:
            device_outages.append(item)
    return isp_outages, device_outages


def generate_report_summary(
    db: Session,
    *,
    period: ReportPeriod = "7d",
    start_unix: int | None = None,
    end_unix: int | None = None,
    is_admin: bool = True,
) -> ReportSummaryRead:
    """Menyusun ringkasan SLA, Upload/Download tertinggi/terendah, & outage ISP vs perangkat."""
    now = datetime.now(UTC)
    period_start, period_end, prom_dur, max_res = _resolve_window(period, start_unix, end_unix)
    res_label = max_res or "raw"

    query = select(Device).where(Device.archived_at.is_(None)).order_by(Device.name)
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
    devices = list(db.scalars(query))
    visible_ids = {d.id for d in devices}

    raw_incidents = list(
        db.scalars(
            select(IncidentRecord)
            .where(
                or_(IncidentRecord.started_at >= period_start, IncidentRecord.status == "open"),
                IncidentRecord.started_at <= period_end,
            )
            .order_by(IncidentRecord.started_at.desc())
        )
    )
    incidents: list[IncidentRecord] = []
    incident_counts: dict[int, int] = {}
    for inc in raw_incidents:
        if not is_admin and (inc.root_device_id is None or inc.root_device_id not in visible_ids):
            continue
        incidents.append(inc)
        if inc.root_device_id is not None:
            incident_counts[inc.root_device_id] = incident_counts.get(inc.root_device_id, 0) + 1

    time_unix = int(period_end.timestamp()) if period == "custom" else None
    prom_available, maps, message = _fetch_period_metrics(
        prom_dur, time_unix=time_unix, max_source_resolution=max_res
    )
    rows = [
        _resolve_device_sla_row(
            device, maps, incident_counts, is_admin=is_admin, prom_available=prom_available, now=now
        )
        for device in devices
    ]
    dev_by_id = {d.id: d for d in devices}
    isp_outages, device_outages = _fetch_outages(
        db,
        period_start,
        period_end,
        is_admin=is_admin,
        visible_ids=visible_ids,
        devices_by_id=dev_by_id,
    )

    sla_vals = [r.uptime_percent for r in rows if r.uptime_percent is not None]
    rx_max_vals = [r.max_download_bps for r in rows if r.max_download_bps is not None]
    rx_min_vals = [r.min_download_bps for r in rows if r.min_download_bps is not None]
    tx_max_vals = [r.max_upload_bps for r in rows if r.max_upload_bps is not None]
    tx_min_vals = [r.min_upload_bps for r in rows if r.min_upload_bps is not None]

    resolved_durs = [
        i.duration_seconds
        for i in incidents
        if i.status == "resolved" and i.duration_seconds is not None and i.duration_seconds >= 0
    ]

    def _public_dev_label(dev_id: int | None) -> str:
        dev = dev_by_id.get(dev_id) if dev_id is not None else None
        return (dev.web_name or dev.name) if dev is not None else "Layanan"

    incident_rows = [
        ReportIncidentRow(
            id=inc.id,
            title=(
                inc.title
                if is_admin
                else f"Gangguan pada {_public_dev_label(inc.root_device_id)}"
            ),
            severity=inc.severity,
            status=inc.status,
            root_device_name=(
                inc.root_device_name if is_admin else _public_dev_label(inc.root_device_id)
            ),
            location_path=inc.location_path if is_admin else "-",
            root_cause_category=inc.root_cause_category,
            resolution_notes=inc.resolution_notes,
            started_at=_aware_utc(inc.started_at) or now,
            resolved_at=_aware_utc(inc.resolved_at),
            duration_seconds=inc.duration_seconds,
        )
        for inc in incidents
    ]

    return ReportSummaryRead(
        period=period,
        generated_at=now,
        period_start=period_start,
        period_end=period_end,
        resolution_used=res_label,
        prometheus_available=prom_available,
        total_targets=len(rows),
        healthy_sla_count=sum(
            1 for r in rows if r.uptime_percent is not None and r.uptime_percent >= 99.0
        ),
        average_uptime_percent=round(sum(sla_vals) / len(sla_vals), 2) if sla_vals else None,
        wan_download_max_bps=max(rx_max_vals) if rx_max_vals else None,
        wan_download_min_bps=min(rx_min_vals) if rx_min_vals else None,
        wan_upload_max_bps=max(tx_max_vals) if tx_max_vals else None,
        wan_upload_min_bps=min(tx_min_vals) if tx_min_vals else None,
        total_incidents=len(incident_rows),
        open_incidents=sum(1 for i in incidents if i.status == "open"),
        resolved_incidents=sum(1 for i in incidents if i.status == "resolved"),
        mttr_seconds=round(sum(resolved_durs) / len(resolved_durs)) if resolved_durs else None,
        devices=rows,
        incidents=incident_rows,
        isp_outages=isp_outages,
        device_outages=device_outages,
        message=message,
    )


def generate_status_csv(
    db: Session,
    *,
    period: ReportPeriod = "24h",
    start_unix: int | None = None,
    end_unix: int | None = None,
    is_admin: bool = True,
) -> tuple[str, str]:
    """Menghasilkan berkas CSV UTF-8 dengan SLA, Upload/Download maks/min, & outage count."""
    report = generate_report_summary(
        db, period=period, start_unix=start_unix, end_unix=end_unix, is_admin=is_admin
    )
    output = io.StringIO()
    writer = csv.writer(output)
    if not is_admin:
        writer.writerow(
            [
                "Nama Layanan Website",
                "Status Kondisi",
                f"Ketersediaan / Uptime {period} (%)",
                "Kategori Stabilitas",
                f"Waktu Buka Rata-rata ({period})",
                f"Rata-rata Beban Mesin Virtual (VM) ({period})",
                "Penyimpanan Terpakai (%)",
                f"Jumlah Gangguan ({period})",
            ]
        )
        for row in report.devices:
            if row.in_maintenance:
                condition_label = "Pemeliharaan"
                stability_label = "Pemeliharaan"
            elif not row.is_active:
                condition_label = "Tidak Aktif"
                stability_label = "Menunggu Data"
            elif row.uptime_percent is None:
                condition_label = "Menunggu Data"
                stability_label = "Menunggu Data"
            elif row.uptime_percent >= 99.0:
                condition_label = "Normal"
                stability_label = "Stabil"
            elif row.uptime_percent >= 95.0:
                condition_label = "Sempat Terganggu"
                stability_label = "Sempat Terganggu"
            else:
                condition_label = "Perlu Evaluasi"
                stability_label = "Perlu Evaluasi"

            latency_text = (
                f"{row.avg_web_latency_ms / 1000:.2f} detik"
                if row.avg_web_latency_ms is not None
                else "—"
            )
            vm_load_text = (
                f"CPU {row.avg_cpu_percent or 0}% / RAM {row.avg_memory_percent or 0}%"
                if (row.avg_cpu_percent is not None or row.avg_memory_percent is not None)
                else "Website Eksternal (Tanpa VM Internal)"
            )
            disk_text = f"{row.disk_percent}%" if row.disk_percent is not None else "—"

            writer.writerow(
                [
                    sanitize_csv_cell(row.name),
                    sanitize_csv_cell(condition_label),
                    row.uptime_percent if row.uptime_percent is not None else "",
                    sanitize_csv_cell(stability_label),
                    sanitize_csv_cell(latency_text),
                    sanitize_csv_cell(vm_load_text),
                    sanitize_csv_cell(disk_text),
                    row.incident_count,
                ]
            )
        filename = f"laporan-layanan-monitora-{period}-{datetime.now(UTC):%Y-%m-%d}.csv"
        return "\ufeff" + output.getvalue(), filename

    writer.writerow(
        [
            "Nama", "Jenis", "Alamat", "Lokasi", "Status",
            f"Uptime SLA {period} (%)", f"SLA VM {period} (%)", f"SLA Web {period} (%)",
            f"CPU Rata-rata {period} (%)", f"CPU Puncak {period} (%)",
            f"Memori Rata-rata {period} (%)", "Disk (%)",
            f"Latensi Web Rata-rata {period} (ms)",
            "Download Maks (bps)", "Download Min (bps)", "Download Rata-rata (bps)",
            "Upload Maks (bps)", "Upload Min (bps)", "Upload Rata-rata (bps)",
            f"Insiden ({period})", "Pemeliharaan", "Aktif",
        ]
    )
    for row in report.devices:
        writer.writerow(
            [
                sanitize_csv_cell(row.name), sanitize_csv_cell(row.kind),
                sanitize_csv_cell(row.address), sanitize_csv_cell(row.location),
                sanitize_csv_cell(row.status),
                row.uptime_percent if row.uptime_percent is not None else "",
                row.vm_uptime_percent if row.vm_uptime_percent is not None else "",
                row.web_uptime_percent if row.web_uptime_percent is not None else "",
                row.avg_cpu_percent if row.avg_cpu_percent is not None else "",
                row.max_cpu_percent if row.max_cpu_percent is not None else "",
                row.avg_memory_percent if row.avg_memory_percent is not None else "",
                row.disk_percent if row.disk_percent is not None else "",
                row.avg_web_latency_ms if row.avg_web_latency_ms is not None else "",
                row.max_download_bps if row.max_download_bps is not None else "",
                row.min_download_bps if row.min_download_bps is not None else "",
                row.avg_download_bps if row.avg_download_bps is not None else "",
                row.max_upload_bps if row.max_upload_bps is not None else "",
                row.min_upload_bps if row.min_upload_bps is not None else "",
                row.avg_upload_bps if row.avg_upload_bps is not None else "",
                row.incident_count, "Ya" if row.in_maintenance else "Tidak",
                "Ya" if row.is_active else "Tidak",
            ]
        )
    filename = f"laporan-sla-monitora-{period}-{datetime.now(UTC):%Y-%m-%d}.csv"
    return "\ufeff" + output.getvalue(), filename
