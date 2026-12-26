"""Layanan deteksi IP baru/hilang di balik Hub via tabel ARP SNMP MikroTik & pencatatan outage."""

import logging
import re
from datetime import datetime, timedelta

import httpx
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from core.config import settings
from models.device import Device, DeviceKind
from models.ip_discovery import (
    ConnectivityOutageEvent,
    DiscoveredIpEndpoint,
    IpActivityEvent,
)
from models.network import DeviceObservation, NetworkPort
from models.system_setting import SystemSetting
from models.user import utcnow
from services.ai_telegram import notify_ip_events_telegram, notify_isp_transition_telegram
from services.port_occupancy import build_port_occupancy_map
from services.probes import icmp_probe

logger = logging.getLogger(__name__)
_snmp_client = httpx.Client(timeout=10.0)
_ARP_LINE_RE = re.compile(
    r"^(?P<metric>ipNetToMedia(?:PhysAddress|Type))\{(?P<labels>[^}]+)\}\s+(?P<value>\S+)"
)
_LABEL_RE = re.compile(r'([A-Za-z0-9_]+)="([^"]*)"')
_MISS_THRESHOLD = 2

_OUI_VENDORS: dict[str, str] = {
    "00:0C:29": "VMware",
    "00:50:56": "VMware",
    "BC:24:11": "Proxmox/QEMU",
    "52:54:00": "QEMU/KVM",
    "B8:69:F4": "MikroTik",
    "CC:2D:E0": "MikroTik",
    "48:8F:5A": "MikroTik",
    "D4:CA:6D": "MikroTik",
    "64:D1:54": "MikroTik",
    "74:4D:28": "MikroTik",
    "08:55:31": "MikroTik",
    "DC:2C:6E": "MikroTik",
    "24:5A:4C": "Ubiquiti",
    "78:8A:20": "Ubiquiti",
    "F0:9F:C2": "Ubiquiti",
    "B4:FB:E4": "Ubiquiti",
    "AC:8B:A9": "Ubiquiti",
    "50:C7:BF": "TP-Link",
    "C0:25:E9": "TP-Link",
    "E8:DE:27": "TP-Link",
    "14:CC:20": "TP-Link",
    "EC:08:6B": "TP-Link",
    "B0:BE:76": "TP-Link",
    "C4:2F:90": "Hikvision",
    "44:19:B6": "Hikvision",
    "A4:14:37": "Hikvision",
    "3C:EF:8C": "Dahua",
    "A0:BD:1D": "Dahua",
    "00:1B:21": "Intel",
    "3C:97:0E": "Intel",
    "A4:4C:C8": "Dell",
    "18:66:DA": "Dell",
    "3C:D9:2B": "HP",
    "00:1A:4B": "HP",
    "00:E0:4C": "Realtek",
    "00:11:32": "Synology",
    "B8:27:EB": "Raspberry Pi",
    "DC:A6:32": "Raspberry Pi",
    "24:0A:C4": "Espressif IoT",
    "A4:CF:12": "Espressif IoT",
}


def lookup_mac_vendor(mac: str) -> str:
    """Mengidentifikasi vendor perangkat dari 3 byte OUI MAC Address."""
    normalized = normalize_mac(mac)
    if len(normalized) < 8:
        return ""
    return _OUI_VENDORS.get(normalized[:8], "")


def normalize_mac(raw: str) -> str:
    cleaned = re.sub(r"[^0-9A-Fa-f]", "", raw or "").upper()
    if len(cleaned) != 12:
        return (raw or "").strip().upper()
    return ":".join(cleaned[i : i + 2] for i in range(0, 12, 2))


def parse_snmp_arp_metrics(text: str) -> list[dict[str, str]]:
    """Mem-parsing metrik Prometheus dari modul snmp-exporter ip_arp menjadi entri ARP."""
    entries: dict[tuple[str, str], dict[str, str]] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        match = _ARP_LINE_RE.match(line)
        if not match:
            continue
        labels = {k: v for k, v in _LABEL_RE.findall(match.group("labels"))}
        if_idx = labels.get("ipNetToMediaIfIndex", "").strip()
        ip_addr = labels.get("ipNetToMediaNetAddress", "").strip()
        if not if_idx or not ip_addr:
            continue
        row = entries.setdefault(
            (if_idx, ip_addr),
            {"if_index": if_idx, "ip_address": ip_addr, "mac_address": "", "arp_type": "3"},
        )
        if match.group("metric") == "ipNetToMediaPhysAddress":
            mac = labels.get("ipNetToMediaPhysAddress", "")
            if mac:
                row["mac_address"] = normalize_mac(mac)
        else:
            row["arp_type"] = match.group("value").strip()
    return [row for row in entries.values() if row["arp_type"] != "2"]


def fetch_gateway_arp_entries(target: str) -> list[dict[str, str]]:
    url = f"{settings.snmp_exporter_url.rstrip('/')}/snmp"
    response = _snmp_client.get(
        url,
        params={"target": target, "auth": "office_v2", "module": "ip_arp"},
    )
    response.raise_for_status()
    return parse_snmp_arp_metrics(response.text)


def _auto_configure_port_tracking(
    db: Session,
    gateway: Device,
    ports: list[NetworkPort],
) -> None:
    occupancy = build_port_occupancy_map(db, [gateway]).get(gateway.id, [])
    slot_by_port_id = {s.snmp_port_id: s for s in occupancy if s.snmp_port_id is not None}
    for port in ports:
        if port.ip_tracking_configured:
            continue
        slot = slot_by_port_id.get(port.id)
        is_wan = bool(
            (slot and slot.state == "isp")
            or (gateway.wan_if_index is not None and port.if_index == gateway.wan_if_index)
            or (gateway.wan_if_name and port.name.lower() == gateway.wan_if_name.lower())
        )
        if is_wan:
            port.track_ip_changes = False
        elif slot and slot.occupant_device_id is not None:
            port.track_ip_changes = True
        elif port.oper_status == "up":
            port.track_ip_changes = True
        else:
            port.track_ip_changes = False
        port.ip_tracking_configured = True
    db.flush()


def _resolve_aware(dt: datetime | None, fallback: datetime) -> datetime:
    from datetime import UTC

    if dt is None:
        return fallback
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def process_gateway_arp_entries(
    db: Session,
    gateway: Device,
    arp_entries: list[dict[str, str]],
    *,
    now: datetime | None = None,
    notify_telegram: bool = True,
) -> dict[str, int]:
    """Menyinkronkan daftar IP ARP ke database dan mencatat event muncul/hilang/kembali."""
    ref_now = now or utcnow()
    ports = list(db.scalars(select(NetworkPort).where(NetworkPort.device_id == gateway.id)))
    _auto_configure_port_tracking(db, gateway, ports)

    tracked_by_if_index = {
        p.if_index: p for p in ports if p.track_ip_changes and p.if_index is not None
    }
    if not tracked_by_if_index:
        return {"appeared": 0, "disappeared": 0, "reconnected": 0}

    occupancy = build_port_occupancy_map(db, [gateway]).get(gateway.id, [])
    downstream_by_port_id = {
        s.snmp_port_id: (s.occupant_device_id, s.occupant_device_name)
        for s in occupancy
        if s.snmp_port_id is not None and s.occupant_device_id is not None
    }
    devices_by_ip = {
        d.address.strip(): d
        for d in db.scalars(select(Device).where(Device.archived_at.is_(None)))
        if d.address and d.address.strip()
    }
    existing_by_ip = {
        ep.ip_address: ep
        for ep in db.scalars(
            select(DiscoveredIpEndpoint).where(
                DiscoveredIpEndpoint.gateway_device_id == gateway.id
            )
        )
    }

    seen_ips: set[str] = set()
    counts = {"appeared": 0, "disappeared": 0, "reconnected": 0}
    tg_lines: list[str] = []

    for entry in arp_entries:
        try:
            if_idx = int(entry["if_index"])
        except (KeyError, ValueError):
            continue
        port = tracked_by_if_index.get(if_idx)
        if port is None:
            continue
        ip_addr = entry.get("ip_address", "").strip()
        if not ip_addr or ip_addr in seen_ips:
            continue
        seen_ips.add(ip_addr)

        mac = entry.get("mac_address", "")
        vendor = lookup_mac_vendor(mac)
        down_id, down_name = downstream_by_port_id.get(port.id, (None, ""))
        matched = devices_by_ip.get(ip_addr)
        ep = existing_by_ip.get(ip_addr)

        if ep is None:
            ep = DiscoveredIpEndpoint(
                gateway_device_id=gateway.id,
                port_id=port.id,
                if_index=if_idx,
                if_name=port.name,
                downstream_device_id=down_id,
                downstream_device_name=down_name,
                matched_device_id=matched.id if matched else None,
                ip_address=ip_addr,
                mac_address=mac,
                mac_vendor=vendor,
                status="online",
                consecutive_misses=0,
                first_seen_at=ref_now,
                last_seen_at=ref_now,
            )
            db.add(ep)
            db.flush()
            existing_by_ip[ip_addr] = ep
            path_label = f"{port.name} → {down_name}" if down_name else port.name
            db.add(
                IpActivityEvent(
                    endpoint_id=ep.id,
                    gateway_device_id=gateway.id,
                    gateway_device_name=gateway.name,
                    port_name=port.name,
                    downstream_device_name=down_name,
                    ip_address=ip_addr,
                    mac_address=mac,
                    mac_vendor=vendor,
                    matched_device_name=matched.name if matched else "",
                    event_type="ip_appeared",
                    occurred_at=ref_now,
                    detail=f"IP baru terdeteksi pada jalur {path_label}",
                )
            )
            counts["appeared"] += 1
            tg_lines.append(f"IP Baru {ip_addr} ({vendor or mac or 'perangkat'}) di {path_label}")
        else:
            was_disconnected = ep.status == "disconnected"
            offline_dur = None
            if was_disconnected and ep.last_disconnected_at is not None:
                offline_dur = max(
                    0,
                    int(
                        (ref_now - _resolve_aware(ep.last_disconnected_at, ref_now)).total_seconds()
                    ),
                )
            ep.port_id = port.id
            ep.if_index = if_idx
            ep.if_name = port.name
            ep.downstream_device_id = down_id
            ep.downstream_device_name = down_name
            ep.matched_device_id = matched.id if matched else ep.matched_device_id
            if mac:
                ep.mac_address = mac
                ep.mac_vendor = vendor or ep.mac_vendor
            ep.status = "online"
            ep.consecutive_misses = 0
            ep.last_seen_at = ref_now
            if was_disconnected:
                path_label = f"{port.name} → {down_name}" if down_name else port.name
                db.add(
                    IpActivityEvent(
                        endpoint_id=ep.id,
                        gateway_device_id=gateway.id,
                        gateway_device_name=gateway.name,
                        port_name=port.name,
                        downstream_device_name=down_name,
                        ip_address=ip_addr,
                        mac_address=ep.mac_address,
                        mac_vendor=ep.mac_vendor,
                        matched_device_name=matched.name if matched else "",
                        event_type="ip_reconnected",
                        occurred_at=ref_now,
                        offline_duration_seconds=offline_dur,
                        detail=f"IP aktif kembali pada jalur {path_label}",
                    )
                )
                counts["reconnected"] += 1
                tg_lines.append(f"IP Kembali {ip_addr} di {path_label}")

    # Verifikasi IP yang sebelumnya online namun hilang dari tabel ARP pada port yang sedang dilacak
    for ep in existing_by_ip.values():
        if ep.status != "online" or ep.ip_address in seen_ips:
            continue
        if ep.if_index is None or ep.if_index not in tracked_by_if_index:
            continue
        probe = icmp_probe(ep.ip_address)
        if probe.reachable:
            ep.consecutive_misses = 0
            ep.last_seen_at = ref_now
            continue
        ep.consecutive_misses += 1
        if ep.consecutive_misses >= _MISS_THRESHOLD:
            ep.status = "disconnected"
            ep.last_disconnected_at = ref_now
            matched = devices_by_ip.get(ep.ip_address)
            path_label = (
                f"{ep.if_name} → {ep.downstream_device_name}"
                if ep.downstream_device_name
                else ep.if_name
            )
            db.add(
                IpActivityEvent(
                    endpoint_id=ep.id,
                    gateway_device_id=gateway.id,
                    gateway_device_name=gateway.name,
                    port_name=ep.if_name,
                    downstream_device_name=ep.downstream_device_name,
                    ip_address=ep.ip_address,
                    mac_address=ep.mac_address,
                    mac_vendor=ep.mac_vendor,
                    matched_device_name=matched.name if matched else "",
                    event_type="ip_disappeared",
                    occurred_at=ref_now,
                    detail=f"IP hilang dari ARP & tidak merespons ping pada {path_label}",
                )
            )
            counts["disappeared"] += 1
            tg_lines.append(f"IP Hilang/Dicabut {ep.ip_address} dari {path_label}")

    db.flush()
    if notify_telegram and tg_lines:
        notify_ip_events_telegram(db, tg_lines)
    return counts


def sync_all_gateway_ip_discovery(db: Session, *, notify_telegram: bool = True) -> dict[str, int]:
    """Memindai tabel ARP SNMP seluruh router/switch aktif yang mendukung SNMP."""
    totals = {"appeared": 0, "disappeared": 0, "reconnected": 0}
    gateways = list(
        db.scalars(
            select(Device).where(
                Device.archived_at.is_(None),
                Device.is_active.is_(True),
                Device.kind.in_([DeviceKind.ROUTER.value, DeviceKind.SWITCH.value]),
                Device.prometheus_job == "snmp",
            )
        )
    )
    for gateway in gateways:
        try:
            entries = fetch_gateway_arp_entries(gateway.prometheus_target)
            res = process_gateway_arp_entries(
                db, gateway, entries, notify_telegram=notify_telegram
            )
            for k, v in res.items():
                totals[k] += v
        except Exception as exc:
            logger.warning("Scan ARP %s dilewati: %s", gateway.name, type(exc).__name__)
    db.commit()
    return totals


def sync_connectivity_outages(db: Session, *, now: datetime | None = None) -> None:
    """Merekam transisi putus/pulih ISP utama vs perangkat internal ke PostgreSQL."""
    ref_now = now or utcnow()
    try:
        from services.monitoring import get_monitoring_summary

        summary = get_monitoring_summary(db, is_admin=True)
    except Exception:
        return

    open_events = list(
        db.scalars(
            select(ConnectivityOutageEvent).where(ConnectivityOutageEvent.status == "open")
        )
    )
    open_isp = next((e for e in open_events if e.scope == "isp"), None)
    inet = summary.internet_health
    if inet is not None:
        if inet.status == "critical" and open_isp is None:
            gw_name = "Jalur ISP Utama"
            gw_id = inet.gateway_device_id
            if_name = ""
            if gw_id is not None:
                gw = db.get(Device, gw_id)
                if gw is not None:
                    gw_name = gw.name
                    if_name = gw.wan_if_name or ""
            db.add(
                ConnectivityOutageEvent(
                    scope="isp",
                    device_id=gw_id,
                    device_name=gw_name,
                    interface_name=if_name,
                    cause_code=inet.cause,
                    summary=inet.summary[:255],
                    status="open",
                    started_at=ref_now,
                )
            )
            notify_isp_transition_telegram(db, is_down=True, summary=inet.summary)
        elif inet.status == "healthy" and open_isp is not None:
            open_isp.status = "resolved"
            open_isp.resolved_at = ref_now
            open_isp.duration_seconds = max(
                0, int((ref_now - _resolve_aware(open_isp.started_at, ref_now)).total_seconds())
            )
            notify_isp_transition_telegram(
                db,
                is_down=False,
                summary=f"Koneksi ISP kembali normal setelah {open_isp.duration_seconds} detik.",
            )

    open_by_dev = {
        e.device_id: e for e in open_events if e.scope == "device" and e.device_id is not None
    }
    obs_by_dev = {
        o.device_id: o for o in db.scalars(select(DeviceObservation))
    }
    dev_by_id = {
        d.id: d for d in db.scalars(select(Device).where(Device.archived_at.is_(None)))
    }
    for metric in summary.devices:
        dev = dev_by_id.get(metric.device_id)
        if dev is None or metric.in_maintenance:
            continue
        obs = obs_by_dev.get(dev.id)
        is_offline = metric.status == "offline" or (obs is not None and obs.status == "offline")
        existing_ev = open_by_dev.get(dev.id)
        if is_offline and existing_ev is None:
            db.add(
                ConnectivityOutageEvent(
                    scope="device",
                    device_id=dev.id,
                    device_name=dev.web_name or dev.name,
                    interface_name=dev.wan_if_name or "",
                    cause_code="device_offline",
                    summary=f"{dev.name} tidak terjangkau.",
                    status="open",
                    started_at=ref_now,
                )
            )
        elif not is_offline and metric.status == "online" and existing_ev is not None:
            existing_ev.status = "resolved"
            existing_ev.resolved_at = ref_now
            existing_ev.duration_seconds = max(
                0,
                int((ref_now - _resolve_aware(existing_ev.started_at, ref_now)).total_seconds()),
            )
    db.flush()


def prune_old_db_events(db: Session, *, now: datetime | None = None) -> None:
    """Membersihkan log event PostgreSQL yang melewati batas db_event_retention_days."""
    setting = db.get(SystemSetting, 1)
    if setting is None or setting.db_event_retention_days <= 0:
        return
    cutoff = (now or utcnow()) - timedelta(days=setting.db_event_retention_days)
    db.execute(
        delete(IpActivityEvent).where(
            IpActivityEvent.occurred_at < cutoff,
            IpActivityEvent.restored_archive_uid.is_(None),
        ),
        execution_options={"synchronize_session": False},
    )
    db.execute(
        delete(ConnectivityOutageEvent).where(
            ConnectivityOutageEvent.status == "resolved",
            ConnectivityOutageEvent.resolved_at.is_not(None),
            ConnectivityOutageEvent.resolved_at < cutoff,
            ConnectivityOutageEvent.restored_archive_uid.is_(None),
        ),
        execution_options={"synchronize_session": False},
    )
    db.flush()
