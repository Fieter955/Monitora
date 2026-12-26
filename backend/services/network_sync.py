# quality: ignore[Q303] modul sinkronisasi jaringan, port, link, dan observasi kesehatan terpadu
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import settings
from core.security import decrypt_credentials
from models.credential import CredentialProfile
from models.device import Device, DeviceKind
from models.network import (
    DeviceObservation,
    NetworkLink,
    NetworkPort,
    PortExpectation,
    PortExpectationMode,
)
from models.user import utcnow
from schemas.network import DeviceHealthRead, DeviceIssue, NetworkPortRead
from services.librenms import LibreNMSClient, LibreNMSUnavailable, librenms_client
from services.probes import rtsp_probe, tcp_probe

NETWORK_KINDS = {
    DeviceKind.ROUTER.value,
    DeviceKind.SWITCH.value,
    DeviceKind.ACCESS_POINT.value,
}
OCTETS_TO_BITS = 8
HIGH_SPEED_MULTIPLIER = 1_000_000
RTSP_DEFAULT_PORT = 554


def get_or_create_observation(db: Session, device_id: int, source: str) -> DeviceObservation:
    observation = db.scalar(
        select(DeviceObservation).where(DeviceObservation.device_id == device_id)
    )
    if observation is None:
        observation = DeviceObservation(device_id=device_id, source=source)
        db.add(observation)
    return observation


def clear_legacy_observation(db: Session, device_id: int, source: str = "librenms") -> None:
    observation = db.scalar(
        select(DeviceObservation).where(
            DeviceObservation.device_id == device_id,
            DeviceObservation.source == source,
        )
    )
    if observation is not None:
        db.delete(observation)


def as_int(value: Any) -> int | None:
    try:
        return int(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def as_float(value: Any, multiplier: float = 1.0) -> float | None:
    try:
        return round(float(value) * multiplier, 2) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def credentials_for(device: Device, db: Session) -> dict[str, str] | None:
    if not device.credential_profile_id:
        return None
    profile = db.get(CredentialProfile, device.credential_profile_id)
    if profile is None:
        return None
    payload = decrypt_credentials(profile.encrypted_payload)
    payload["kind"] = profile.kind
    return payload


def add_device_to_librenms(
    device: Device,
    db: Session,
    client: LibreNMSClient = librenms_client,
) -> int:
    if device.librenms_device_id:
        return device.librenms_device_id
    device_id = client.add_device(
        device.address,
        device.name,
        device.location,
        credentials_for(device, db),
    )
    device.librenms_device_id = device_id
    device.monitoring_level = "full"
    db.flush()
    return device_id


def _apply_remote_port_values(
    port: NetworkPort,
    item: dict[str, Any],
    source_port_id: int,
    now: datetime,
) -> None:
    speed = as_int(item.get("ifSpeed"))
    if not speed and as_int(item.get("ifHighSpeed")):
        speed = as_int(item.get("ifHighSpeed")) * HIGH_SPEED_MULTIPLIER
    port.if_index = as_int(item.get("ifIndex"))
    port.name = str(item.get("ifName") or item.get("ifDescr") or source_port_id)
    port.description = str(item.get("ifDescr") or "")
    port.alias = str(item.get("ifAlias") or "")
    port.admin_status = str(item.get("ifAdminStatus") or "unknown").lower()
    port.oper_status = str(item.get("ifOperStatus") or "unknown").lower()
    port.speed_bps = speed
    port.rx_bps = as_float(item.get("ifInOctets_rate"), OCTETS_TO_BITS)
    port.tx_bps = as_float(item.get("ifOutOctets_rate"), OCTETS_TO_BITS)
    port.errors_in = as_float(item.get("ifInErrors_delta"))
    port.errors_out = as_float(item.get("ifOutErrors_delta"))
    port.discards_in = as_float(item.get("ifInDiscards_delta"))
    port.discards_out = as_float(item.get("ifOutDiscards_delta"))
    port.mac_address = str(item.get("ifPhysAddress") or "")
    port.last_seen_at = now


def sync_network_device(
    device: Device,
    db: Session,
    client: LibreNMSClient = librenms_client,
) -> list[NetworkPort]:
    librenms_id = add_device_to_librenms(device, db, client)
    remote = client.get_device(librenms_id)
    ports = client.get_ports(librenms_id)
    now = utcnow()
    is_online = str(remote.get("status", "0")) in {"1", "true", "True"}
    device.last_seen_at = now if is_online else device.last_seen_at
    observation = get_or_create_observation(db, device.id, source="librenms")
    observation.source = "librenms"
    observation.status = "online" if is_online else "offline"
    observation.reason = (
        "LibreNMS menerima respons perangkat"
        if is_online
        else "LibreNMS menandai perangkat tidak terjangkau"
    )
    observation.checked_at = now
    device.capabilities = {
        "snmp": str(remote.get("snmp_disable", "0")) not in {"1", "true", "True"},
        "os": remote.get("os"),
        "hardware": remote.get("hardware"),
        "serial": remote.get("serial"),
        "ports": len(ports),
    }

    existing = {
        port.source_port_id: port
        for port in db.scalars(select(NetworkPort).where(NetworkPort.device_id == device.id))
    }
    synced: list[NetworkPort] = []
    for item in ports:
        source_port_id = as_int(item.get("port_id"))
        if source_port_id is None:
            continue
        port = existing.get(source_port_id)
        if port is None:
            port = NetworkPort(device_id=device.id, source_port_id=source_port_id, name="unknown")
            db.add(port)
        _apply_remote_port_values(port, item, source_port_id, now)
        synced.append(port)
    db.flush()
    update_expectation_counters(synced, db)
    return synced


def update_expectation_counters(ports: list[NetworkPort], db: Session) -> None:
    if not ports:
        return
    expectations = {
        item.port_id: item
        for item in db.scalars(
            select(PortExpectation).where(PortExpectation.port_id.in_([port.id for port in ports]))
        )
    }
    for port in ports:
        expectation = expectations.get(port.id)
        if expectation is None:
            continue
        mismatch = (
            expectation.mode == PortExpectationMode.REQUIRED.value and port.oper_status != "up"
        ) or (expectation.mode == PortExpectationMode.SPARE.value and port.oper_status == "up")
        expectation.consecutive_mismatches = (
            expectation.consecutive_mismatches + 1 if mismatch else 0
        )


def sync_links(db: Session, client: LibreNMSClient = librenms_client) -> None:
    links = client.get_links()
    devices_by_remote = {
        device.librenms_device_id: device
        for device in db.scalars(select(Device).where(Device.librenms_device_id.is_not(None)))
    }
    ports_by_remote = {port.source_port_id: port for port in db.scalars(select(NetworkPort))}
    now = utcnow()
    seen: set[str] = set()
    for item in links:
        source_id = as_int(item.get("local_device_id"))
        local_device = devices_by_remote.get(source_id)
        if local_device is None:
            continue
        source_key = f"librenms:{item.get('id')}"
        seen.add(source_key)
        link = db.scalar(select(NetworkLink).where(NetworkLink.source_key == source_key))
        if link is None:
            link = NetworkLink(
                source_key=source_key,
                origin=str(item.get("protocol") or "discovered").lower(),
                local_device_id=local_device.id,
            )
            db.add(link)
        remote_device = devices_by_remote.get(as_int(item.get("remote_device_id")))
        local_port = ports_by_remote.get(as_int(item.get("local_port_id")))
        remote_port = ports_by_remote.get(as_int(item.get("remote_port_id")))
        link.local_port_id = local_port.id if local_port else None
        link.remote_device_id = remote_device.id if remote_device else None
        link.remote_port_id = remote_port.id if remote_port else None
        link.remote_name = str(item.get("remote_hostname") or "")
        link.remote_port_name = str(item.get("remote_port") or "")
        link.active = bool(as_int(item.get("active")) if item.get("active") is not None else 1)
        link.last_seen_at = now
    for stale in db.scalars(
        select(NetworkLink).where(
            NetworkLink.origin != "manual", NetworkLink.source_key.not_in(seen or {"-"})
        )
    ):
        stale.active = False


def sync_cctv_device(device: Device, db: Session) -> None:
    credentials = credentials_for(device, db)
    if device.stream_url:
        result = rtsp_probe(device.stream_url, credentials)
    else:
        result = tcp_probe(device.address, RTSP_DEFAULT_PORT)
        result.status = "missing_stream"
        result.reason = "Kamera terjangkau, tetapi URL stream belum dikonfigurasi"
    observation = get_or_create_observation(db, device.id, source="rtsp")
    observation.status = (
        "online" if result.reachable and result.status == "streaming" else "offline"
    )
    observation.stream_status = result.status
    observation.reason = result.reason[:255]
    observation.latency_ms = result.latency_ms
    observation.checked_at = utcnow()
    if result.reachable:
        device.last_seen_at = observation.checked_at
    device.monitoring_level = "stream" if device.stream_url else "basic"
    device.capabilities = {"rtsp": bool(device.stream_url), "onvif": False}


def sync_all(db: Session, client: LibreNMSClient = librenms_client) -> None:
    devices = list(
        db.scalars(select(Device).where(Device.is_active.is_(True), Device.archived_at.is_(None)))
    )
    for device in devices:
        try:
            if device.kind in NETWORK_KINDS and device.prometheus_job == "snmp":
                sync_network_device(device, db, client)
            elif device.kind in NETWORK_KINDS and device.prometheus_job == "icmp":
                device.monitoring_level = "basic"
                device.capabilities = {"icmp": True}
                clear_legacy_observation(db, device.id, source="librenms")
            elif device.kind == DeviceKind.CCTV.value and device.prometheus_job != "none":
                sync_cctv_device(device, db)
            elif device.kind == DeviceKind.HUB.value or device.prometheus_job == "none":
                device.monitoring_level = "limited"
        except (LibreNMSUnavailable, OSError, ValueError) as exc:
            observation = get_or_create_observation(db, device.id, source="librenms")
            observation.status = "unknown"
            observation.reason = str(exc)[:255]
            observation.checked_at = utcnow()
    if client.configured:
        try:
            sync_links(db, client)
        except LibreNMSUnavailable:
            pass
    db.commit()

    # Pelacakan IP baru/hilang di balik Hub, pencatatan outage ISP vs perangkat, & pruning log DB
    try:
        from services.ip_discovery import (
            prune_old_db_events,
            sync_all_gateway_ip_discovery,
            sync_connectivity_outages,
        )

        sync_all_gateway_ip_discovery(db, notify_telegram=True)
        sync_connectivity_outages(db)
        prune_old_db_events(db)
        db.commit()
    except Exception:
        db.rollback()


def port_to_read(port: NetworkPort, expectation: PortExpectation | None) -> NetworkPortRead:
    mode = PortExpectationMode(expectation.mode) if expectation else PortExpectationMode.SPARE
    if expectation and expectation.consecutive_mismatches >= 2:
        condition = "disconnected" if mode == PortExpectationMode.REQUIRED else "unexpected_active"
    elif port.oper_status == "unknown":
        condition = "unknown"
    else:
        condition = "healthy" if port.oper_status == "up" else "normal_empty"
    utilization = None
    if port.speed_bps and (port.rx_bps is not None or port.tx_bps is not None):
        utilization = round(max(port.rx_bps or 0, port.tx_bps or 0) / port.speed_bps * 100, 2)
    return NetworkPortRead(
        id=port.id,
        device_id=port.device_id,
        source_port_id=port.source_port_id,
        if_index=port.if_index,
        name=port.name,
        description=port.description,
        alias=port.alias,
        admin_status=port.admin_status,
        oper_status=port.oper_status,
        speed_bps=port.speed_bps,
        rx_bps=port.rx_bps,
        tx_bps=port.tx_bps,
        utilization_percent=utilization,
        errors_in=port.errors_in,
        errors_out=port.errors_out,
        discards_in=port.discards_in,
        discards_out=port.discards_out,
        mac_address=port.mac_address,
        expectation=mode,
        expected_device_id=expectation.expected_device_id if expectation else None,
        expectation_label=expectation.label if expectation else "",
        condition=condition,
        last_seen_at=port.last_seen_at,
    )


def _collect_port_issues(port_reads: list[NetworkPortRead]) -> list[DeviceIssue]:
    issues: list[DeviceIssue] = []
    for port in port_reads:
        if port.condition == "disconnected":
            issues.append(
                DeviceIssue(
                    code="required_port_down",
                    severity="critical",
                    title=f"{port.name} terputus",
                    detail=f"Port wajib {port.expectation_label or port.name} tidak aktif.",
                    port_id=port.id,
                )
            )
        elif port.condition == "unexpected_active":
            issues.append(
                DeviceIssue(
                    code="unexpected_port_active",
                    severity="warning",
                    title=f"Perangkat asing pada {port.name}",
                    detail="Port cadangan yang belum ditugaskan terdeteksi aktif.",
                    port_id=port.id,
                )
            )
    return issues


def _collect_observation_issues(
    device: Device, observation: DeviceObservation | None
) -> list[DeviceIssue]:
    issues: list[DeviceIssue] = []
    if observation and observation.status == "offline":
        issues.append(
            DeviceIssue(
                code="network_device_down",
                severity="critical",
                title="Perangkat tidak terjangkau",
                detail=observation.reason or "Pemeriksaan koneksi perangkat gagal.",
            )
        )
    elif observation and observation.status == "unknown":
        issues.append(
            DeviceIssue(
                code="monitoring_unavailable",
                severity="warning",
                title="Mesin monitoring tidak tersedia",
                detail=observation.reason or "Kondisi perangkat belum dapat dipastikan.",
            )
        )
    if (
        device.kind == DeviceKind.CCTV.value
        and observation
        and observation.stream_status != "streaming"
    ):
        issues.append(
            DeviceIssue(
                code="cctv_stream_down",
                severity="critical",
                title="Stream CCTV tidak tersedia",
                detail=observation.reason or "Handshake stream tidak berhasil.",
            )
        )
    return issues


def _check_unplugged_issue(device: Device) -> DeviceIssue | None:
    is_physical = device.kind in {
        DeviceKind.HYPERVISOR.value,
        DeviceKind.ROUTER.value,
        DeviceKind.SWITCH.value,
        DeviceKind.ACCESS_POINT.value,
        DeviceKind.HUB.value,
        DeviceKind.CCTV.value,
        DeviceKind.OTHER.value,
    }
    if not is_physical or device.archived_at is not None or device.room_id is None:
        return None
    if device.uplink_type == "" or (
        device.uplink_type == "device" and device.uplink_device_id is None
    ):
        return DeviceIssue(
            code="unplugged_device",
            severity="warning",
            title="Perangkat tidak terhubung ke sumber jaringan",
            detail=(
                "Kabel jaringan perangkat ini belum dicolokkan atau terlepas dari "
                "switch/router induk."
            ),
        )
    return None


def _check_stale_issue(
    device: Device, checked_at: Any, stale_before: Any
) -> DeviceIssue | None:
    needs_fresh_observation = (
        device.prometheus_job == "snmp" and device.kind in NETWORK_KINDS
    ) or device.kind == DeviceKind.CCTV.value
    if needs_fresh_observation and (checked_at is None or checked_at < stale_before):
        return DeviceIssue(
            code="monitoring_data_stale",
            severity="warning",
            title="Data monitoring terlambat",
            detail="Belum ada data baru dalam dua siklus pemeriksaan.",
        )
    return None


def device_health(device: Device, db: Session) -> DeviceHealthRead:
    ports = list(db.scalars(select(NetworkPort).where(NetworkPort.device_id == device.id)))
    expectations = {
        item.port_id: item
        for item in db.scalars(
            select(PortExpectation).where(
                PortExpectation.port_id.in_([port.id for port in ports] or [-1])
            )
        )
    }
    port_reads = [port_to_read(port, expectations.get(port.id)) for port in ports]
    issues = _collect_port_issues(port_reads)

    observation = db.scalar(
        select(DeviceObservation).where(DeviceObservation.device_id == device.id)
    )
    if (
        device.prometheus_job == "icmp"
        and observation is not None
        and observation.source == "librenms"
    ):
        observation = None

    checked_at = observation.checked_at if observation else device.last_seen_at
    if checked_at is not None and checked_at.tzinfo is None:
        from datetime import UTC
        checked_at = checked_at.replace(tzinfo=UTC)

    issues.extend(_collect_observation_issues(device, observation))

    stale_before = utcnow() - timedelta(seconds=settings.network_stale_after_seconds)
    stale_issue = _check_stale_issue(device, checked_at, stale_before)
    if stale_issue:
        issues.append(stale_issue)
    unplugged_issue = _check_unplugged_issue(device)
    if unplugged_issue:
        issues.append(unplugged_issue)

    if any(item.severity == "critical" for item in issues):
        status = "critical"
    elif issues:
        status = "warning"
    elif checked_at is None:
        status = "unknown"
    else:
        status = "healthy"

    return DeviceHealthRead(
        device_id=device.id,
        status=status,
        monitoring_level=device.monitoring_level,
        checked_at=checked_at,
        last_seen_at=device.last_seen_at,
        reason=observation.reason if observation else "",
        issues=issues,
        ports=port_reads,
    )
