import math
import time
from datetime import UTC, datetime
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.exceptions import ForbiddenError, InvalidArgumentError, NotFoundError
from models.device import Device, DeviceKind
from schemas.telemetry import (
    HypervisorFilter,
    TelemetryCategory,
    TelemetryDashboardRead,
    TelemetryPanelRead,
    TelemetryRangeKey,
    TelemetrySeriesRead,
)
from services.prometheus import prometheus_client
from services.telemetry_cards import fetch_service_cards
from services.telemetry_queries import (
    PanelQuerySpec,
    build_category_specs,
    build_device_specs,
    fetch_disk_bars,
    list_snmp_interfaces,
)

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)
NETWORK_KINDS = frozenset(
    {
        DeviceKind.ROUTER.value,
        DeviceKind.SWITCH.value,
        DeviceKind.ACCESS_POINT.value,
    }
)
RANGE_SECONDS: dict[TelemetryRangeKey, int] = {
    "15m": 900,
    "1h": 3600,
    "6h": 21_600,
    "24h": 86_400,
    "7d": 604_800,
    "30d": 2_592_000,
    "90d": 7_776_000,
    "custom": 604_800,
}
CLEAN_STEPS = (15, 30, 60, 120, 300, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400)
CACHE_TTL_SECONDS = 5.0
_TELEMETRY_CACHE: dict[tuple[Any, ...], tuple[float, TelemetryDashboardRead]] = {}


def clear_telemetry_cache() -> None:
    _TELEMETRY_CACHE.clear()


def _format_promql_duration(seconds: int) -> str:
    if seconds >= 3600 and seconds % 3600 == 0:
        return f"{seconds // 3600}h"
    if seconds >= 60 and seconds % 60 == 0:
        return f"{seconds // 60}m"
    return f"{seconds}s"


def resolve_time_window(
    range_key: TelemetryRangeKey,
    since_unix: int | None = None,
    now_unix: int | None = None,
    *,
    start_unix: int | None = None,
    end_unix: int | None = None,
) -> tuple[int, int, int, str]:
    """Hitung (start_unix, end_unix, step_seconds, rate_window) selaras resolusi layar."""
    if range_key == "custom":
        if start_unix is None or end_unix is None or start_unix >= end_unix:
            raise InvalidArgumentError(
                "Rentang tanggal kustom memerlukan start_unix dan end_unix yang valid."
            )
        duration = end_unix - start_unix
        if duration < 300 or duration > 10 * 365 * 86_400:
            raise InvalidArgumentError(
                "Rentang tanggal kustom harus antara 5 menit hingga 10 tahun."
            )
        raw_step = max(15, math.ceil(duration / 320))
        step = next((candidate for candidate in CLEAN_STEPS if candidate >= raw_step), 86400)
        start = (start_unix // step) * step
        end = (end_unix // step) * step
        if end <= start:
            end = start + step
        rate_seconds = max(60, step * 2)
        return (start, end, step, _format_promql_duration(rate_seconds))

    duration = RANGE_SECONDS[range_key]
    raw_step = max(15, math.ceil(duration / 320))
    step = next((candidate for candidate in CLEAN_STEPS if candidate >= raw_step), 86400)
    now = now_unix if now_unix is not None else int(time.time())
    end = (now // step) * step
    full_start = end - duration
    if since_unix is not None and full_start <= since_unix <= end:
        start = max(full_start, ((since_unix - step) // step) * step)
    else:
        start = full_start
    rate_seconds = max(60, step * 2)
    return (start, end, step, _format_promql_duration(rate_seconds))


def _series_label(
    metric: dict[str, Any],
    prefix: str,
    device_map: dict[str, Device],
    *,
    is_admin: bool = True,
    service_mode: bool = False,
) -> tuple[str, str, int | None]:
    instance = str(metric.get("instance") or "")
    device = device_map.get(instance)
    if device is not None and (service_mode or not is_admin):
        dev_name = device.web_name or device.name
    elif device is not None:
        dev_name = device.name
    else:
        dev_name = str(metric.get("device_name") or (instance if is_admin else "Layanan"))

    if_name = metric.get("ifName") or metric.get("ifDescr")
    label = f"{prefix}{dev_name} {if_name}".strip() if if_name else f"{prefix}{dev_name}"
    if is_admin:
        key = f"{prefix}|{instance}|{if_name or ''}|{metric.get('device', '')}"
    else:
        key_id = str(device.id) if device is not None else dev_name
        key = f"{prefix}|svc-{key_id}"
    return (key, label, device.id if device else None)


def build_aligned_panel(
    spec: PanelQuerySpec,
    raw_results: list[tuple[str, list[dict[str, Any]]]],
    device_map: dict[str, Device],
    *,
    is_admin: bool = True,
    service_mode: bool = False,
) -> TelemetryPanelRead:
    """Satukan banyak time-series Prometheus ke format kolom AlignedData dengan gap None jujur."""
    ts_set: set[int] = set()
    parsed_series: list[tuple[str, str, int | None, dict[int, float]]] = []
    seen_keys: set[str] = set()

    for prefix, items in raw_results:
        for item in items:
            metric = item.get("metric", {})
            key, label, device_id = _series_label(
                metric,
                prefix,
                device_map,
                is_admin=is_admin,
                service_mode=service_mode,
            )
            if key in seen_keys:
                key = f"{key}#{len(seen_keys)}"
            seen_keys.add(key)

            points: dict[int, float] = {}
            for raw_ts, raw_val in item.get("values", []):
                try:
                    ts = int(float(raw_ts))
                    val = float(raw_val)
                except (TypeError, ValueError):
                    continue
                if not math.isfinite(val):
                    continue
                points[ts] = round(val, 2)
                ts_set.add(ts)
            if points:
                parsed_series.append((key, label, device_id, points))

    timestamps = sorted(ts_set)
    series_list: list[TelemetrySeriesRead] = []
    for key, label, device_id, points in parsed_series:
        aligned_vals = [points.get(ts) for ts in timestamps]
        finite = [v for v in aligned_vals if v is not None]
        if not finite:
            continue
        series_list.append(
            TelemetrySeriesRead(
                key=key,
                label=label,
                device_id=device_id,
                unit=spec.unit,
                last=finite[-1],
                mean=round(sum(finite) / len(finite), 2),
                min=min(finite),
                max=max(finite),
                values=aligned_vals,
            )
        )

    if spec.max_series:
        if spec.per_device_limit:
            grouped: dict[int | None, list[TelemetrySeriesRead]] = {}
            for item in series_list:
                grouped.setdefault(item.device_id, []).append(item)
            limited: list[TelemetrySeriesRead] = []
            for bucket in grouped.values():
                if len(bucket) > spec.max_series:
                    bucket.sort(key=lambda item: (item.mean or 0.0, item.max or 0.0), reverse=True)
                    bucket = bucket[: spec.max_series]
                limited.extend(bucket)
            series_list = limited
        elif len(series_list) > spec.max_series:
            series_list.sort(key=lambda item: (item.mean or 0.0, item.max or 0.0), reverse=True)
            series_list = series_list[: spec.max_series]

    return TelemetryPanelRead(
        id=spec.panel_id,
        title=spec.title,
        subtitle=spec.subtitle,
        unit=spec.unit,
        min_value=spec.min_value,
        max_value=spec.max_value,
        timestamps=timestamps,
        series=series_list,
    )


def _execute_specs(
    specs: list[PanelQuerySpec],
    start: int,
    end: int,
    step: int,
    device_map: dict[str, Device],
    *,
    is_admin: bool = True,
    service_mode: bool = False,
) -> list[TelemetryPanelRead]:
    now_unix = int(time.time())
    max_res: str | None = (
        "1h" if (now_unix - start > 14 * 86_400 or end < now_unix - 86_400) else None
    )
    panels: list[TelemetryPanelRead] = []
    for spec in specs:
        raw_results = [
            (
                target.prefix,
                (
                    prometheus_client.query_range(
                        target.expr, start, end, step, max_source_resolution=max_res
                    )
                    if max_res
                    else prometheus_client.query_range(target.expr, start, end, step)
                ),
            )
            for target in spec.targets
        ]
        panels.append(
            build_aligned_panel(
                spec,
                raw_results,
                device_map,
                is_admin=is_admin,
                service_mode=service_mode,
            )
        )
    return panels


def _active_devices(db: Session) -> list[Device]:
    return list(
        db.scalars(
            select(Device)
            .where(Device.is_active.is_(True), Device.archived_at.is_(None))
            .order_by(Device.name)
        )
    )


def _build_device_map(devices: list[Device]) -> dict[str, Device]:
    mapping: dict[str, Device] = {}
    for device in devices:
        if device.prometheus_target:
            mapping[device.prometheus_target] = device
        if device.address:
            mapping.setdefault(device.address, device)
        if device.web_url:
            mapping.setdefault(device.web_url, device)
    return mapping


def _filter_service_devices(
    devices: list[Device],
    hypervisor: HypervisorFilter,
    parent_device_id: int | None = None,
) -> list[Device]:
    services = [d for d in devices if d.kind in SERVICE_KINDS]
    if parent_device_id is not None:
        return [d for d in services if d.parent_device_id == parent_device_id]
    if hypervisor == "all":
        return services
    if hypervisor == "other":
        return [d for d in services if not d.hypervisor_host and d.parent_device_id is None]
    return [d for d in services if d.hypervisor_host == hypervisor]


def get_telemetry_dashboard(
    db: Session,
    *,
    category: TelemetryCategory = "services",
    range_key: TelemetryRangeKey = "6h",
    device_id: int | None = None,
    interface: str | None = None,
    hypervisor: HypervisorFilter = "all",
    parent_device_id: int | None = None,
    since_unix: int | None = None,
    start_unix: int | None = None,
    end_unix: int | None = None,
    is_admin: bool = True,
) -> TelemetryDashboardRead:
    if not is_admin:
        if category in {"linux", "windows", "network"}:
            raise ForbiddenError("Akses telemetri infrastruktur detail hanya untuk administrator")
        if hypervisor != "all" or parent_device_id is not None:
            raise ForbiddenError("Filter server induk hanya untuk administrator")

    cache_key = (
        "dashboard",
        is_admin,
        category,
        range_key,
        device_id,
        interface,
        hypervisor,
        parent_device_id,
        start_unix,
        end_unix,
    )
    now_mono = time.monotonic()
    if since_unix is None and range_key != "custom" and cache_key in _TELEMETRY_CACHE:
        cached_at, cached_payload = _TELEMETRY_CACHE[cache_key]
        if now_mono - cached_at < CACHE_TTL_SECONDS:
            return cached_payload

    devices = _active_devices(db)
    service_devices = _filter_service_devices(devices, hypervisor, parent_device_id)
    device_map = _build_device_map(devices)

    selected_device: Device | None = None
    if device_id is not None:
        selected_device = next((d for d in devices if d.id == device_id), None)
        if selected_device is None:
            raise NotFoundError("Perangkat tidak ditemukan")
        if not is_admin and selected_device.kind not in SERVICE_KINDS:
            raise ForbiddenError("Akses telemetri perangkat ini hanya untuk administrator")

    service_mode = category in {"services", "overview"}
    start, end, step, rate_window = resolve_time_window(
        range_key,
        since_unix=since_unix,
        start_unix=start_unix,
        end_unix=end_unix,
    )
    checked_at = datetime.now(UTC)
    specs = build_category_specs(
        category,
        rate_window,
        selected_device,
        interface,
        service_devices=service_devices,
        is_admin=is_admin,
    )

    try:
        panels = _execute_specs(
            specs,
            start,
            end,
            step,
            device_map,
            is_admin=is_admin,
            service_mode=service_mode,
        )
        services = (
            fetch_service_cards(service_devices, is_admin=is_admin)
            if since_unix is None and service_mode
            else []
        )
        disk_bars = (
            fetch_disk_bars(category, selected_device)
            if since_unix is None and is_admin and category in {"linux", "windows"}
            else []
        )
        interfaces = (
            list_snmp_interfaces(devices, selected_device)
            if since_unix is None and is_admin and category == "network"
            else []
        )
    except (httpx.HTTPError, RuntimeError, ValueError) as exc:
        return TelemetryDashboardRead(
            available=False,
            category=category,
            range_key=range_key,
            step_seconds=step,
            start_unix=start,
            end_unix=end,
            checked_at=checked_at,
            panels=[],
            message=f"Prometheus belum dapat dihubungi: {exc}",
        )

    result = TelemetryDashboardRead(
        available=True,
        category=category,
        range_key=range_key,
        step_seconds=step,
        start_unix=start,
        end_unix=end,
        checked_at=checked_at,
        panels=panels,
        services=services,
        disk_bars=disk_bars,
        available_interfaces=interfaces,
    )
    if since_unix is None:
        _TELEMETRY_CACHE[cache_key] = (now_mono, result)
    return result


def get_device_telemetry(
    db: Session,
    device_id: int,
    *,
    range_key: TelemetryRangeKey = "1h",
    since_unix: int | None = None,
    start_unix: int | None = None,
    end_unix: int | None = None,
    is_admin: bool = True,
) -> TelemetryDashboardRead:
    devices = _active_devices(db)
    device = next((d for d in devices if d.id == device_id), None)
    if device is None:
        raise NotFoundError("Perangkat tidak ditemukan")
    if not is_admin and device.kind not in SERVICE_KINDS:
        raise ForbiddenError("Akses telemetri perangkat ini hanya untuk administrator")

    cache_key = ("device", is_admin, device_id, range_key, start_unix, end_unix)
    now_mono = time.monotonic()
    if since_unix is None and range_key != "custom" and cache_key in _TELEMETRY_CACHE:
        cached_at, cached_payload = _TELEMETRY_CACHE[cache_key]
        if now_mono - cached_at < CACHE_TTL_SECONDS:
            return cached_payload

    category: TelemetryCategory = (
        "services"
        if not is_admin
        else "linux"
        if (
            device.kind == "linux_server"
            or (device.kind == "hypervisor" and device.prometheus_job == "node")
        )
        else "windows"
        if (
            device.kind == "windows_server"
            or (device.kind == "hypervisor" and device.prometheus_job == "windows")
        )
        else "network"
        if (
            device.kind in NETWORK_KINDS
            or (device.kind == "hypervisor" and device.prometheus_job == "snmp")
        )
        else "services"
    )
    start, end, step, rate_window = resolve_time_window(
        range_key,
        since_unix=since_unix,
        start_unix=start_unix,
        end_unix=end_unix,
    )
    checked_at = datetime.now(UTC)
    specs = build_device_specs(device, rate_window, is_admin=is_admin)
    device_map = _build_device_map([device])
    service_mode = not is_admin or device.kind in SERVICE_KINDS

    try:
        panels = _execute_specs(
            specs,
            start,
            end,
            step,
            device_map,
            is_admin=is_admin,
            service_mode=service_mode,
        )
    except (httpx.HTTPError, RuntimeError, ValueError) as exc:
        return TelemetryDashboardRead(
            available=False,
            category=category,
            range_key=range_key,
            step_seconds=step,
            start_unix=start,
            end_unix=end,
            checked_at=checked_at,
            panels=[],
            message=f"Prometheus belum dapat dihubungi: {exc}",
        )

    result = TelemetryDashboardRead(
        available=True,
        category=category,
        range_key=range_key,
        step_seconds=step,
        start_unix=start,
        end_unix=end,
        checked_at=checked_at,
        panels=panels,
    )
    if since_unix is None:
        _TELEMETRY_CACHE[cache_key] = (now_mono, result)
    return result
