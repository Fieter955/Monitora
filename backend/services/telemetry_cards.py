import math
from typing import Any

from models.device import Device, DeviceKind
from schemas.telemetry import (
    DiskPartitionBarRead,
    ServiceDiagnosisScope,
    ServiceLoadLevel,
    TelemetryServiceCardRead,
)
from services.device import is_in_maintenance
from services.prometheus import SUMMARY_QUERIES, prometheus_client
from services.telemetry_queries import (
    LINUX_FS_EXCLUDE,
    LINUX_MOUNT_EXCLUDE,
    fetch_disk_bars,
    instance_filter,
)

BYTES_PER_GB = 1024**3
_SEVERITY_ORDER: dict[ServiceLoadLevel, int] = {
    "down": 0,
    "full": 1,
    "busy": 2,
    "maintenance": 3,
    "normal": 4,
    "unknown": 5,
}


def _instance_value_map(result: list[dict[str, Any]]) -> dict[str, float]:
    values: dict[str, float] = {}
    for item in result:
        instance = item.get("metric", {}).get("instance")
        raw_val = item.get("value", [None, None])[1]
        if not instance or raw_val is None:
            continue
        try:
            num = float(raw_val)
        except (TypeError, ValueError):
            continue
        if math.isfinite(num):
            values[str(instance)] = num
    return values


def _compute_storage_tuples(
    used_bytes_map: dict[str, float],
    total_bytes_map: dict[str, float],
) -> dict[str, tuple[float, float, float]]:
    storage: dict[str, tuple[float, float, float]] = {}
    for instance, total_bytes in total_bytes_map.items():
        if total_bytes <= 0:
            continue
        used_bytes = max(0.0, min(total_bytes, used_bytes_map.get(instance, 0.0)))
        used_pct = round((used_bytes / total_bytes) * 100.0, 1)
        used_gb = round(used_bytes / BYTES_PER_GB, 1)
        total_gb = round(total_bytes / BYTES_PER_GB, 1)
        storage[instance] = (used_pct, used_gb, total_gb)
    return storage


def fetch_unified_storage(devices: list[Device]) -> dict[str, tuple[float, float, float]]:
    """Hitung 1 angka penyimpanan terpadu (used_pct, used_gb, total_gb) per instance VM."""
    linux_targets = [
        d.prometheus_target for d in devices if d.kind == DeviceKind.LINUX_SERVER.value
    ]
    win_targets = [
        d.prometheus_target for d in devices if d.kind == DeviceKind.WINDOWS_SERVER.value
    ]
    used_map: dict[str, float] = {}
    total_map: dict[str, float] = {}

    if linux_targets:
        linux_inst = instance_filter(None, "node", targets=linux_targets)
        linux_sel = f"{{{linux_inst},{LINUX_FS_EXCLUDE},{LINUX_MOUNT_EXCLUDE}}}"
        guard = (
            'and on(instance,device,mountpoint) node_filesystem_readonly{job="node"} == 0 '
            'and on(instance,device,mountpoint) node_filesystem_device_error{job="node"} == 0'
        )
        linux_used_expr = (
            "sum by(instance) (max by(instance, device) ("
            f"(node_filesystem_size_bytes{linux_sel} - node_filesystem_avail_bytes{linux_sel}) "
            f"{guard}))"
        )
        linux_total_expr = (
            "sum by(instance) (max by(instance, device) ("
            f"node_filesystem_size_bytes{linux_sel} {guard}))"
        )
        used_map.update(_instance_value_map(prometheus_client.query(linux_used_expr)))
        total_map.update(_instance_value_map(prometheus_client.query(linux_total_expr)))

    if win_targets:
        win_inst = instance_filter(None, "windows", targets=win_targets)
        win_sel = f'{{{win_inst},volume!="_Total"}}'
        win_used_expr = (
            f"sum by(instance) (windows_logical_disk_size_bytes{win_sel} "
            f"- windows_logical_disk_free_bytes{win_sel})"
        )
        win_total_expr = f"sum by(instance) (windows_logical_disk_size_bytes{win_sel})"
        used_map.update(_instance_value_map(prometheus_client.query(win_used_expr)))
        total_map.update(_instance_value_map(prometheus_client.query(win_total_expr)))

    return _compute_storage_tuples(used_map, total_map)


def _classify_service(
    *,
    is_external_web: bool = False,
    in_maintenance: bool = False,
    maintenance_reason: str = "",
    host_up: bool | None,
    web_online: bool | None,
    web_http_status: int | None = None,
    ssl_expiry_days: float | None = None,
    cpu: float | None,
    mem: float | None,
    storage_pct: float | None,
    web_latency_ms: float | None,
) -> tuple[ServiceLoadLevel, str, ServiceDiagnosisScope, str]:
    """Mengklasifikasikan kondisi layanan dengan pemisahan diagnosis VM vs Aplikasi Web."""
    if in_maintenance:
        note = f"Pemeliharaan terjadwal: {maintenance_reason}" if maintenance_reason else "Sedang dalam jendela pemeliharaan terjadwal"
        return ("maintenance", note, "maintenance", "Pemeliharaan")

    http_note = f" (HTTP {web_http_status})" if web_http_status else ""

    if is_external_web:
        if web_online is False:
            return (
                "down",
                f"Website eksternal tidak dapat diakses{http_note}",
                "external_down",
                "Web Eksternal Mati",
            )
    else:
        if host_up is False and web_online is False:
            return (
                "down",
                f"Server VM dan endpoint website keduanya tidak merespons{http_note}",
                "both_down",
                "VM & Web Mati",
            )
        if host_up is True and web_online is False:
            return (
                "down",
                f"VM hidup normal, tetapi aplikasi website tidak merespons{http_note}",
                "web_down_vm_ok",
                "Web Mati · VM Normal",
            )
        if host_up is False and web_online is True:
            return (
                "busy",
                "Website masih merespons, namun agent exporter/VM tidak terjangkau",
                "vm_down",
                "Agent VM Bermasalah",
            )
        if host_up is False:
            return (
                "down",
                "Server VM / exporter tidak merespons",
                "vm_down",
                "VM Mati",
            )
        if web_online is False:
            return (
                "down",
                f"Endpoint website tidak dapat diakses{http_note}",
                "web_down_vm_ok",
                "Web Tidak Merespons",
            )

    if ssl_expiry_days is not None and ssl_expiry_days <= 0:
        return (
            "down",
            "Sertifikat SSL/TLS website sudah kedaluwarsa",
            "ssl_expiring",
            "SSL Kedaluwarsa",
        )

    if (
        (cpu is not None and cpu >= 90)
        or (mem is not None and mem >= 90)
        or (storage_pct is not None and storage_pct >= 90)
    ):
        if storage_pct is not None and storage_pct >= 90:
            return ("full", f"Penyimpanan VM hampir penuh ({storage_pct:.0f}%)", "vm_resource", "Beban VM Kritis")
        if cpu is not None and cpu >= 90 and mem is not None and mem >= 90:
            return ("full", "Beban prosesor & memori VM sangat tinggi", "vm_resource", "Beban VM Kritis")
        if cpu is not None and cpu >= 90:
            return ("full", f"Beban prosesor VM sangat tinggi ({cpu:.0f}%)", "vm_resource", "Beban VM Kritis")
        return ("full", f"Pemakaian memori VM sangat tinggi ({mem or 0:.0f}%)", "vm_resource", "Beban VM Kritis")

    if ssl_expiry_days is not None and ssl_expiry_days < 14:
        return (
            "busy",
            f"Sertifikat SSL segera berakhir ({ssl_expiry_days:.0f} hari lagi)",
            "ssl_expiring",
            "SSL Segera Berakhir",
        )

    if (
        (cpu is not None and cpu >= 75)
        or (mem is not None and mem >= 75)
        or (storage_pct is not None and storage_pct >= 80)
        or (web_latency_ms is not None and web_latency_ms >= 1500)
    ):
        if storage_pct is not None and storage_pct >= 80:
            return ("busy", f"Penyimpanan VM mulai penuh ({storage_pct:.0f}%)", "vm_resource", "Beban VM Padat")
        if web_latency_ms is not None and web_latency_ms >= 1500:
            return ("busy", f"Respon web melambat ({web_latency_ms:.0f} ms)", "web_slow", "Respon Web Lambat")
        return ("busy", "Beban layanan VM sedang padat", "vm_resource", "Beban VM Padat")

    if any(val is not None for val in (cpu, mem, storage_pct, host_up, web_online)):
        if is_external_web:
            return ("normal", "Website eksternal berjalan normal", "healthy", "Web Eksternal Normal")
        if web_online is True and host_up is True:
            return ("normal", "Server VM dan website berjalan normal", "healthy", "VM & Web Normal")
        return ("normal", "Layanan berjalan normal", "healthy", "Normal")

    return ("unknown", "Menunggu data metrik", "unknown", "Menunggu Data")


def _sort_key(card: TelemetryServiceCardRead) -> tuple[int, float, str]:
    peak = max(
        card.cpu_percent or 0.0,
        card.memory_percent or 0.0,
        card.storage_used_percent or 0.0,
    )
    return (_SEVERITY_ORDER[card.load_level], -peak, card.service_name.casefold())


def _group_partitions(
    devices: list[Device], bars: list[DiskPartitionBarRead]
) -> dict[int, list[DiskPartitionBarRead]]:
    by_device: dict[int, list[DiskPartitionBarRead]] = {}
    for device in devices:
        keys = {device.name, device.prometheus_target}
        matched = [bar for bar in bars if bar.device_name in keys]
        if matched:
            by_device[device.id] = matched
    return by_device


def fetch_service_cards(
    devices: list[Device], *, is_admin: bool
) -> list[TelemetryServiceCardRead]:
    if not devices:
        return []

    up_map = _instance_value_map(prometheus_client.query(SUMMARY_QUERIES["up"][0]))
    probe_map = _instance_value_map(prometheus_client.query(SUMMARY_QUERIES["probe"][0]))
    cpu_map = _instance_value_map(prometheus_client.query(SUMMARY_QUERIES["cpu"][0]))
    mem_map = _instance_value_map(prometheus_client.query(SUMMARY_QUERIES["memory"][0]))
    web_lat_map = _instance_value_map(
        prometheus_client.query('probe_duration_seconds{job="blackbox"} * 1000')
    )
    web_http_map = _instance_value_map(
        prometheus_client.query('probe_http_status_code{job="blackbox"}')
    )
    ssl_days_map = _instance_value_map(
        prometheus_client.query('(probe_ssl_earliest_cert_expiry{job="blackbox"} - time()) / 86400')
    )
    storage_map = fetch_unified_storage(devices)

    partitions_by_id: dict[int, list[DiskPartitionBarRead]] = {}
    if is_admin:
        partitions_by_id = _group_partitions(devices, fetch_disk_bars("services", None))

    cards: list[TelemetryServiceCardRead] = []
    for device in devices:
        target = device.prometheus_target
        is_vm = device.kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}
        is_external_web = device.kind == DeviceKind.WEBSITE.value
        in_maint = is_in_maintenance(device)
        host_raw = up_map.get(target) if is_vm else None
        host_up = (host_raw == 1.0) if host_raw is not None else None

        web_target = (device.web_url or "").strip() or (target if is_external_web else "")
        web_raw = probe_map.get(web_target) if web_target else None
        web_online = (web_raw == 1.0) if web_raw is not None else None
        web_latency = (
            round(web_lat_map[web_target], 1) if web_target and web_target in web_lat_map else None
        )
        raw_status = web_http_map.get(web_target) if web_target else None
        web_http_status = int(raw_status) if raw_status is not None and raw_status > 0 else None
        raw_ssl = ssl_days_map.get(web_target) if web_target else None
        ssl_expiry_days = round(raw_ssl, 1) if raw_ssl is not None else None

        cpu = round(cpu_map[target], 1) if is_vm and target in cpu_map else None
        mem = round(mem_map[target], 1) if is_vm and target in mem_map else None
        stor = storage_map.get(target) if is_vm else None
        stor_pct = stor[0] if stor else None
        stor_used_gb = stor[1] if stor else None
        stor_total_gb = stor[2] if stor else None

        load_level, status_summary, diagnosis_scope, diagnosis_label = _classify_service(
            is_external_web=is_external_web,
            in_maintenance=in_maint,
            maintenance_reason=device.maintenance_reason or "",
            host_up=host_up,
            web_online=web_online,
            web_http_status=web_http_status,
            ssl_expiry_days=ssl_expiry_days,
            cpu=cpu,
            mem=mem,
            storage_pct=stor_pct,
            web_latency_ms=web_latency,
        )

        viewer_web_url = web_target if web_target.startswith(("http://", "https://")) else None
        cards.append(
            TelemetryServiceCardRead(
                device_id=device.id,
                service_name=device.web_name or device.name,
                load_level=load_level,
                status_summary=status_summary,
                cpu_percent=cpu,
                memory_percent=mem,
                storage_used_percent=stor_pct,
                storage_used_gb=stor_used_gb,
                storage_total_gb=stor_total_gb,
                vm_online=host_up,
                web_online=web_online,
                web_http_status=web_http_status,
                web_latency_ms=web_latency,
                ssl_expiry_days=ssl_expiry_days,
                diagnosis_scope=diagnosis_scope,
                diagnosis_label=diagnosis_label,
                maintenance_until=device.maintenance_until if in_maint else None,
                maintenance_reason=device.maintenance_reason if in_maint else "",
                vm_name=device.name if is_admin else None,
                os_kind=device.kind if is_admin else None,  # type: ignore[arg-type]
                hypervisor_host=(device.hypervisor_host or "") if is_admin else None,  # type: ignore[arg-type]
                parent_device_id=device.parent_device_id if is_admin else None,
                address=device.address if is_admin else None,
                web_url=(web_target or "") if is_admin else viewer_web_url,
                partitions=partitions_by_id.get(device.id, []) if is_admin else [],
            )
        )

    return sorted(cards, key=_sort_key)
