import re
from dataclasses import dataclass

from models.device import Device, DeviceKind
from schemas.monitoring import SnmpInterfaceRead
from schemas.telemetry import DiskPartitionBarRead, MetricUnit, TelemetryCategory
from services.prometheus import (
    SNMP_DISK_DESCR,
    SNMP_DISK_TYPE,
    SNMP_RAM_DESCR,
    SNMP_RAM_TYPE,
    _promql_string,
    prometheus_client,
)

LINUX_FS_EXCLUDE = (
    'fstype!~"autofs|binfmt_misc|bpf|cgroup2?|configfs|debugfs|devpts|devtmpfs|'
    "fuse.rawBridge|fuse[.].*|fusectl|hugetlbfs|iso9660|mqueue|nsfs|overlay|proc|procfs|"
    'pstore|rpc_pipefs|securityfs|selinuxfs|squashfs|erofs|sysfs|tmpfs|tracefs|9p|drvfs|vboxsf|ramfs|romfs"'
)
LINUX_MOUNT_EXCLUDE = (
    'mountpoint!~"^/(dev|proc|run/credentials/.+|sys|var/lib/docker/.+|'
    "var/lib/containers/storage/.+|parent-distro|run/desktop|usr/lib/wsl|"
    'mnt/docker-desktop-disk|mnt/host/wsl[^/]*|mnt/wslg?|boot|etc/(hosts|hostname|resolv[.]conf)|snap)(/.*)?$"'
)
NON_LOOPBACK_IF = 'device!~"lo|veth.*|docker.*|br-.*|virbr.*|tap.*|fwbr.*|fwpr.*|fwln.*|vnet.*|cni.*|flannel.*|cali.*"'
IDLE_MODE = 'mode="idle"'


@dataclass(frozen=True)
class QueryTargetSpec:
    expr: str
    prefix: str = ""


@dataclass(frozen=True)
class PanelQuerySpec:
    panel_id: str
    title: str
    subtitle: str
    unit: MetricUnit
    min_value: float | None
    max_value: float | None
    targets: tuple[QueryTargetSpec, ...]
    max_series: int | None = None
    per_device_limit: bool = False


def instance_filter(
    device: Device | None,
    job: str | None = None,
    *,
    targets: list[str] | None = None,
) -> str:
    clauses: list[str] = []
    if job:
        clauses.append(f'job="{_promql_string(job)}"')
    if device is not None:
        clauses.append(f'instance="{_promql_string(device.prometheus_target)}"')
    elif targets is not None:
        unique = [t for t in dict.fromkeys(targets) if t]
        if not unique:
            clauses.append('instance="__none__"' )
        elif len(unique) == 1:
            clauses.append(f'instance="{_promql_string(unique[0])}"')
        else:
            joined = "|".join(re.escape(t) for t in unique)
            clauses.append(f'instance=~"{_promql_string(joined)}"')
    return ",".join(clauses)


def _join_selector(*parts: str) -> str:
    clauses = [part for part in parts if part]
    return "{" + ",".join(clauses) + "}" if clauses else ""


def build_category_specs(
    category: TelemetryCategory,
    rate_window: str,
    device: Device | None,
    interface: str | None,
    *,
    service_devices: list[Device] | None = None,
    is_admin: bool = True,
) -> list[PanelQuerySpec]:
    if category in {"services", "overview"}:
        return build_service_specs(
            rate_window,
            service_devices or ([] if device is None else [device]),
            device,
            is_admin=is_admin,
        )
    if category == "linux":
        return _linux_specs(rate_window, device)
    if category == "windows":
        return _windows_specs(rate_window, device)
    if device is not None and device.kind == DeviceKind.HYPERVISOR.value:
        if device.prometheus_job == "node":
            return _linux_specs(rate_window, device)
        if device.prometheus_job == "windows":
            return _windows_specs(rate_window, device)
    return _network_specs(rate_window, device, interface)


def _web_targets(devices: list[Device], selected: Device | None) -> list[str]:
    candidates = [selected] if selected is not None else devices
    targets: list[str] = []
    for item in candidates:
        web_url = (getattr(item, "web_url", "") or "").strip()
        if web_url:
            targets.append(web_url)
        elif item.kind == DeviceKind.WEBSITE.value and item.prometheus_target:
            targets.append(item.prometheus_target)
    return list(dict.fromkeys(targets))


def build_service_specs(
    rate_window: str,
    devices: list[Device],
    device: Device | None,
    *,
    is_admin: bool = True,
) -> list[PanelQuerySpec]:
    web_targets = _web_targets(devices, device)
    if device is not None and device.kind == DeviceKind.WEBSITE.value:
        if not web_targets:
            return []
        web_sel = _join_selector(instance_filter(None, "blackbox", targets=web_targets))
        return [
            PanelQuerySpec(
                "service-web-latency",
                "Waktu Respon Website",
                "Kecepatan buka halaman website dalam milidetik (makin kecil makin cepat)",
                "ms",
                0.0,
                None,
                (QueryTargetSpec(f"probe_duration_seconds{web_sel} * 1000"),),
            ),
            PanelQuerySpec(
                "service-web-state",
                "Ketersediaan Website",
                "Aktif (1) = dapat dibuka, Mati (0) = gagal diakses",
                "state",
                0.0,
                1.0,
                (QueryTargetSpec(f"probe_success{web_sel}"),),
            ),
        ]

    host_targets = [
        d.prometheus_target
        for d in devices
        if d.kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}
    ]
    inst = instance_filter(device, targets=host_targets if device is None else None)
    idle_sel = _join_selector(inst, IDLE_MODE)
    linux_cpu = (
        "100 - (avg by(instance, device_name) "
        f"(rate(node_cpu_seconds_total{idle_sel}[{rate_window}])) * 100)"
    )
    win_cpu = (
        "100 - (avg by(instance, device_name) "
        f"(rate(windows_cpu_time_total{idle_sel}[{rate_window}])) * 100)"
    )
    sel = f"{{{inst}}}" if inst else ""
    linux_mem = (
        f"100 * (1 - (node_memory_MemAvailable_bytes{sel} / node_memory_MemTotal_bytes{sel}))"
    )
    win_mem = (
        f"100 * (1 - (windows_memory_available_bytes{sel} / "
        f"(windows_memory_physical_total_bytes{sel} "
        f"or windows_cs_physical_memory_bytes{sel})))"
    )
    nic_sel = _join_selector(inst, NON_LOOPBACK_IF)
    net_in = (
        f"sum by(instance, device_name) "
        f"(rate(node_network_receive_bytes_total{nic_sel}[{rate_window}])) or "
        f"sum by(instance, device_name) "
        f"(rate(windows_net_bytes_received_total{sel}[{rate_window}]))"
    )
    net_out = (
        f"sum by(instance, device_name) "
        f"(rate(node_network_transmit_bytes_total{nic_sel}[{rate_window}])) or "
        f"sum by(instance, device_name) "
        f"(rate(windows_net_bytes_sent_total{sel}[{rate_window}]))"
    )

    specs: list[PanelQuerySpec] = [
        PanelQuerySpec(
            "service-cpu",
            "Beban Prosesor (CPU)",
            "Pemakaian prosesor per layanan web / VM"
            if is_admin
            else "Persentase pemakaian prosesor layanan web",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(f"({linux_cpu}) or ({win_cpu})"),),
        ),
        PanelQuerySpec(
            "service-memory",
            "Pemakaian Memori (RAM)",
            "Persentase kapasitas RAM terpakai",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(f"({linux_mem}) or ({win_mem})"),),
        ),
    ]

    if web_targets:
        web_sel = _join_selector(instance_filter(None, "blackbox", targets=web_targets))
        specs.append(
            PanelQuerySpec(
                "service-web-latency",
                "Waktu Respon Website",
                "Kecepatan buka halaman website dalam milidetik (makin kecil makin cepat)",
                "ms",
                0.0,
                None,
                (QueryTargetSpec(f"probe_duration_seconds{web_sel} * 1000"),),
            )
        )
        if device is not None:
            specs.append(
                PanelQuerySpec(
                    "service-web-state",
                    "Status Website vs VM",
                    "Membedakan aplikasi website mati dari VM yang mati",
                    "state",
                    0.0,
                    1.0,
                    (
                        QueryTargetSpec(f'up{{{inst}}}', "VM · "),
                        QueryTargetSpec(f"probe_success{web_sel}", "Web · "),
                    ),
                )
            )

    specs.append(
        PanelQuerySpec(
            "service-network",
            "Lalu Lintas Data Layanan",
            "Kecepatan aliran data masuk dan keluar pada layanan",
            "Bps",
            0.0,
            None,
            (QueryTargetSpec(net_in, "Masuk · "), QueryTargetSpec(net_out, "Keluar · ")),
        )
    )
    return specs


def _linux_specs(rate_window: str, device: Device | None) -> list[PanelQuerySpec]:
    base = instance_filter(device, "node")
    cpu_expr = (
        "100 - (avg by(instance, device_name) "
        f'(rate(node_cpu_seconds_total{{{base},mode="idle"}}[{rate_window}])) * 100)'
    )
    mem_expr = (
        f"100 * (1 - (node_memory_MemAvailable_bytes{{{base}}} "
        f"/ node_memory_MemTotal_bytes{{{base}}}))"
    )
    rx_expr = (
        "sum by(instance, device_name) "
        f"(rate(node_network_receive_bytes_total{{{base},{NON_LOOPBACK_IF}}}[{rate_window}]))"
    )
    tx_expr = (
        "sum by(instance, device_name) "
        f"(rate(node_network_transmit_bytes_total{{{base},{NON_LOOPBACK_IF}}}[{rate_window}]))"
    )
    uptime_expr = f"node_time_seconds{{{base}}} - node_boot_time_seconds{{{base}}}"
    return [
        PanelQuerySpec(
            "linux-cpu",
            "Penggunaan CPU (Linux)",
            "Pemantauan sistem Linux",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(cpu_expr),),
        ),
        PanelQuerySpec(
            "linux-memory",
            "Penggunaan Memori (Linux)",
            "Pemantauan sistem Linux",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(mem_expr),),
        ),
        PanelQuerySpec(
            "linux-network",
            "Lalu Lintas Jaringan (Linux)",
            "Total trafik masuk dan keluar per server",
            "Bps",
            0.0,
            None,
            (QueryTargetSpec(rx_expr, "Masuk · "), QueryTargetSpec(tx_expr, "Keluar · ")),
        ),
        PanelQuerySpec(
            "linux-uptime",
            "Waktu Aktif (Uptime) Linux",
            "Lama menyala tanpa terputus sejak terakhir dinyalakan",
            "seconds",
            0.0,
            None,
            (QueryTargetSpec(uptime_expr),),
        ),
    ]


def _windows_specs(rate_window: str, device: Device | None) -> list[PanelQuerySpec]:
    base = instance_filter(device, "windows")
    cpu_expr = (
        "100 - (avg by(instance, device_name) "
        f'(rate(windows_cpu_time_total{{{base},mode="idle"}}[{rate_window}])) * 100)'
    )
    mem_expr = (
        f"100 * (1 - (windows_memory_available_bytes{{{base}}} / "
        f"(windows_memory_physical_total_bytes{{{base}}} "
        f"or windows_cs_physical_memory_bytes{{{base}}})))"
    )
    rx_expr = (
        f"sum by(instance, device_name) "
        f"(rate(windows_net_bytes_received_total{{{base}}}[{rate_window}]))"
    )
    tx_expr = (
        f"sum by(instance, device_name) "
        f"(rate(windows_net_bytes_sent_total{{{base}}}[{rate_window}]))"
    )
    uptime_expr = (
        f"(time() - windows_system_boot_time_timestamp{{{base}}}) "
        f"or windows_system_system_up_time{{{base}}}"
    )
    return [
        PanelQuerySpec(
            "windows-cpu",
            "Penggunaan CPU (Windows)",
            "Pemantauan sistem Windows",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(cpu_expr),),
        ),
        PanelQuerySpec(
            "windows-memory",
            "Penggunaan Memori (Windows)",
            "Pemantauan sistem Windows",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(mem_expr),),
        ),
        PanelQuerySpec(
            "windows-network",
            "Lalu Lintas Jaringan (Windows)",
            "Total trafik masuk dan keluar per server",
            "Bps",
            0.0,
            None,
            (QueryTargetSpec(rx_expr, "Masuk · "), QueryTargetSpec(tx_expr, "Keluar · ")),
        ),
        PanelQuerySpec(
            "windows-uptime",
            "Waktu Aktif (Uptime) Windows",
            "Lama menyala tanpa terputus sejak terakhir dinyalakan",
            "seconds",
            0.0,
            None,
            (QueryTargetSpec(uptime_expr),),
        ),
    ]


def _network_specs(
    rate_window: str, device: Device | None, interface: str | None
) -> list[PanelQuerySpec]:
    icmp_sel = instance_filter(device, "icmp")
    snmp_inst = instance_filter(device)
    is_top6 = interface == "__top6__"
    selected_if = None if (not interface or is_top6) else interface
    if_clause = f'ifName="{_promql_string(selected_if)}"' if selected_if else ""
    port_sel = _join_selector(snmp_inst, if_clause)
    ram_type = _join_selector(snmp_inst, SNMP_RAM_TYPE)
    ram_descr = _join_selector(snmp_inst, SNMP_RAM_DESCR)
    disk_type = _join_selector(snmp_inst, SNMP_DISK_TYPE)
    disk_descr = _join_selector(snmp_inst, SNMP_DISK_DESCR)
    snmp_sel = f"{{{snmp_inst}}}" if snmp_inst else ""
    mem_snmp_expr = (
        f"max by(instance, device_name) "
        f"(100 * hrStorageUsed{ram_type} / (hrStorageSize{ram_type} > 0)) or "
        f"max by(instance, device_name) "
        f"(100 * hrStorageUsed{ram_descr} / (hrStorageSize{ram_descr} > 0))"
    )
    disk_snmp_expr = (
        f"max by(instance, device_name) "
        f"(100 * hrStorageUsed{disk_type} / (hrStorageSize{disk_type} > 0)) or "
        f"max by(instance, device_name) "
        f"(100 * hrStorageUsed{disk_descr} / (hrStorageSize{disk_descr} > 0))"
    )
    return [
        PanelQuerySpec(
            "network-icmp-latency",
            "Kecepatan Respon Perangkat",
            "Waktu balas koneksi dalam milidetik (makin kecil makin cepat)",
            "ms",
            0.0,
            None,
            (QueryTargetSpec(f"probe_duration_seconds{{{icmp_sel}}} * 1000"),),
        ),
        PanelQuerySpec(
            "network-icmp-availability",
            "Status Koneksi Perangkat",
            "Aktif (1) = terhubung, Mati (0) = tidak terjangkau",
            "state",
            0.0,
            1.0,
            (QueryTargetSpec(f"probe_success{{{icmp_sel}}}"),),
        ),
        PanelQuerySpec(
            "network-snmp-traffic",
            "Lalu Lintas Data per Port",
            (
                f"Fokus interface {selected_if}"
                if selected_if
                else "Top 6 interface tersibuk"
                if is_top6
                else "Semua interface aktif"
            ),
            "Bps",
            0.0,
            None,
            (
                QueryTargetSpec(f"rate(ifHCInOctets{port_sel}[{rate_window}])", "Masuk · "),
                QueryTargetSpec(f"rate(ifHCOutOctets{port_sel}[{rate_window}])", "Keluar · "),
            ),
            max_series=12 if is_top6 else None,
            per_device_limit=True,
        ),
        PanelQuerySpec(
            "network-snmp-errors",
            "Gangguan Paket pada Kabel / Port",
            "Jumlah paket data rusak atau terbuang per port (idealnya 0)",
            "count",
            0.0,
            None,
            (
                QueryTargetSpec(f"ifInErrors{port_sel}", "Paket Rusak Masuk · "),
                QueryTargetSpec(f"ifOutErrors{port_sel}", "Paket Rusak Keluar · "),
                QueryTargetSpec(f"ifInDiscards{port_sel}", "Paket Dibuang Masuk · "),
                QueryTargetSpec(f"ifOutDiscards{port_sel}", "Paket Dibuang Keluar · "),
            ),
            max_series=8 if is_top6 else None,
            per_device_limit=True,
        ),
        PanelQuerySpec(
            "network-snmp-cpu",
            "Beban Prosesor Perangkat (CPU)",
            "Pemakaian prosesor router atau switch",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(f"avg by(instance, device_name) (hrProcessorLoad{snmp_sel})"),),
        ),
        PanelQuerySpec(
            "network-snmp-memory",
            "Pemakaian Memori Perangkat (RAM)",
            "Pemakaian RAM router atau switch",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(mem_snmp_expr),),
        ),
        PanelQuerySpec(
            "network-snmp-disk",
            "Pemakaian Penyimpanan Internal",
            "Pemakaian penyimpanan internal perangkat jaringan",
            "percent",
            0.0,
            100.0,
            (QueryTargetSpec(disk_snmp_expr),),
        ),
    ]


def build_device_specs(
    device: Device, rate_window: str, *, is_admin: bool = True
) -> list[PanelQuerySpec]:
    if not is_admin and device.kind in {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }:
        return build_service_specs(rate_window, [device], device, is_admin=False)
    if device.kind == DeviceKind.LINUX_SERVER.value:
        return _linux_specs(rate_window, device)[:3]
    if device.kind == DeviceKind.WINDOWS_SERVER.value:
        return _windows_specs(rate_window, device)[:3]
    if device.kind == DeviceKind.HYPERVISOR.value:
        if device.prometheus_job == "node":
            return _linux_specs(rate_window, device)[:3]
        if device.prometheus_job == "windows":
            return _windows_specs(rate_window, device)[:3]
        if device.prometheus_job == "none":
            return []
    if device.prometheus_job == "none":
        return []
    target = _promql_string(device.prometheus_target)
    if device.kind == DeviceKind.WEBSITE.value:
        http_lat = f'probe_duration_seconds{{job="blackbox",instance="{target}"}} * 1000'
        http_ok = f'probe_success{{job="blackbox",instance="{target}"}}'
        return [
            PanelQuerySpec(
                "device-http-latency",
                "Latensi Respons HTTP",
                "Waktu respons target website",
                "ms",
                0.0,
                None,
                (QueryTargetSpec(http_lat),),
            ),
            PanelQuerySpec(
                "device-http-state",
                "Ketersediaan Layanan",
                "1 = Online, 0 = Tidak tersedia",
                "state",
                0.0,
                1.0,
                (QueryTargetSpec(http_ok),),
            ),
        ]
    if device.prometheus_job == "snmp":
        in_expr = f'rate(ifHCInOctets{{instance="{target}"}}[{rate_window}])'
        out_expr = f'rate(ifHCOutOctets{{instance="{target}"}}[{rate_window}])'
        cpu_expr = f'avg by(instance, device_name) (hrProcessorLoad{{instance="{target}"}})'
        ram_expr = (
            f"max by(instance, device_name) "
            f'(100 * hrStorageUsed{{instance="{target}",{SNMP_RAM_TYPE}}} / '
            f'(hrStorageSize{{instance="{target}",{SNMP_RAM_TYPE}}} > 0)) or '
            f"max by(instance, device_name) "
            f'(100 * hrStorageUsed{{instance="{target}",{SNMP_RAM_DESCR}}} / '
            f'(hrStorageSize{{instance="{target}",{SNMP_RAM_DESCR}}} > 0))'
        )
        disk_expr = (
            f"max by(instance, device_name) "
            f'(100 * hrStorageUsed{{instance="{target}",{SNMP_DISK_TYPE}}} / '
            f'(hrStorageSize{{instance="{target}",{SNMP_DISK_TYPE}}} > 0)) or '
            f"max by(instance, device_name) "
            f'(100 * hrStorageUsed{{instance="{target}",{SNMP_DISK_DESCR}}} / '
            f'(hrStorageSize{{instance="{target}",{SNMP_DISK_DESCR}}} > 0))'
        )
        return [
            PanelQuerySpec(
                "device-snmp-traffic",
                "Trafik Interface Teratas (SNMP)",
                "Top 4 interface paling aktif",
                "Bps",
                0.0,
                None,
                (QueryTargetSpec(in_expr, "Masuk · "), QueryTargetSpec(out_expr, "Keluar · ")),
                max_series=8,
            ),
            PanelQuerySpec(
                "device-snmp-cpu",
                "Beban CPU & Memori (SNMP)",
                "Persentase penggunaan sumber daya perangkat",
                "percent",
                0.0,
                100.0,
                (QueryTargetSpec(cpu_expr, "CPU · "), QueryTargetSpec(ram_expr, "Memori · ")),
            ),
            PanelQuerySpec(
                "device-snmp-disk",
                "Penggunaan Penyimpanan (SNMP)",
                "Persentase kapasitas storage / datastore terpakai",
                "percent",
                0.0,
                100.0,
                (QueryTargetSpec(disk_expr, "Storage · "),),
            ),
        ]
    return [
        PanelQuerySpec(
            "device-icmp-latency",
            "Latensi ICMP",
            "Waktu respons ping dalam milidetik",
            "ms",
            0.0,
            None,
            (QueryTargetSpec(f'probe_duration_seconds{{instance="{target}"}} * 1000'),),
        ),
        PanelQuerySpec(
            "device-icmp-state",
            "Ketersediaan Perangkat",
            "1 = Online, 0 = Offline",
            "state",
            0.0,
            1.0,
            (QueryTargetSpec(f'probe_success{{instance="{target}"}}'),),
        ),
    ]


def fetch_disk_bars(
    category: TelemetryCategory, device: Device | None
) -> list[DiskPartitionBarRead]:
    bars: list[DiskPartitionBarRead] = []
    if category in {"services", "overview", "linux"}:
        base = instance_filter(device, "node")
        linux_sel = f"{{{base},{LINUX_FS_EXCLUDE},{LINUX_MOUNT_EXCLUDE}}}"
        linux_expr = (
            "topk by(device_name,instance,device) (1, "
            f"(100 * (1 - node_filesystem_avail_bytes{linux_sel} "
            f"/ node_filesystem_size_bytes{linux_sel})) "
            'and on(instance,device,mountpoint) node_filesystem_readonly{job="node"} == 0 '
            'and on(instance,device,mountpoint) node_filesystem_device_error{job="node"} == 0)'
        )
        bars.extend(_parse_disk_result(prometheus_client.query(linux_expr), "mountpoint"))
    if category in {"services", "overview", "windows"}:
        base = instance_filter(device, "windows")
        win_expr = (
            f'100 * (1 - windows_logical_disk_free_bytes{{{base},volume!="_Total"}} '
            f'/ windows_logical_disk_size_bytes{{{base},volume!="_Total"}})'
        )
        bars.extend(_parse_disk_result(prometheus_client.query(win_expr), "volume"))
    return sorted(bars, key=lambda item: (-item.used_percent, item.label.casefold()))


def _parse_disk_result(result: list[dict], mount_key: str) -> list[DiskPartitionBarRead]:
    parsed: list[DiskPartitionBarRead] = []
    for item in result:
        metric = item.get("metric", {})
        raw_val = item.get("value", [None, None])[1]
        try:
            pct = round(float(raw_val), 2)
        except (TypeError, ValueError):
            continue
        device_name = metric.get("device_name") or metric.get("instance") or "Host"
        mount = metric.get(mount_key) or "/"
        parsed.append(
            DiskPartitionBarRead(
                label=f"{device_name} · {mount}",
                device_name=device_name,
                mount_or_volume=mount,
                used_percent=max(0.0, min(100.0, pct)),
            )
        )
    return parsed


def list_snmp_interfaces(devices: list[Device], device: Device | None) -> list[str]:
    targets = [device] if device is not None else [d for d in devices if d.prometheus_job == "snmp"]
    names: set[str] = set()
    for target in targets[:10]:
        try:
            interfaces: list[SnmpInterfaceRead] = prometheus_client.snmp_interfaces(
                target.prometheus_target
            )
        except Exception:
            continue
        for iface in interfaces:
            if iface.if_name:
                names.add(iface.if_name)
    return sorted(names, key=str.casefold)
