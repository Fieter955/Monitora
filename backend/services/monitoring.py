import re
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from schemas.monitoring import AlertRead, InternetHealth, MonitoringSummary
from services.alert_validation import (
    is_alert_validated,
    list_alert_validations,
    requires_human_validation,
)
from services.device import is_in_maintenance
from services.prometheus import prometheus_client

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)

PHYSICAL_KINDS = frozenset(
    {
        DeviceKind.HYPERVISOR.value,
        DeviceKind.ROUTER.value,
        DeviceKind.SWITCH.value,
        DeviceKind.ACCESS_POINT.value,
        DeviceKind.HUB.value,
        DeviceKind.CCTV.value,
        DeviceKind.OTHER.value,
    }
)


def _is_unplugged_on_map(device: Device) -> bool:
    return (
        device.kind in PHYSICAL_KINDS
        and device.archived_at is None
        and device.room_id is not None
        and (
            device.uplink_type == ""
            or (device.uplink_type == "device" and device.uplink_device_id is None)
        )
    )


def _sanitize_internet_health_for_viewer(
    inet: InternetHealth | None,
) -> InternetHealth | None:
    """Menyusun ringkasan status internet kantor ramah awam tanpa nama perangkat/IP."""
    if inet is None:
        return None
    if inet.status == "healthy":
        plain_summary = "Jalur internet utama kantor berjalan lancar."
    elif inet.cause == "isp_upstream":
        plain_summary = (
            "Sambungan internet dari penyedia layanan (ISP) sedang gangguan, "
            "namun aplikasi internal di jaringan kantor tetap dapat digunakan."
        )
    elif inet.cause == "wan_link":
        plain_summary = "Kabel jalur internet utama kantor terdeteksi terputus."
    elif inet.cause == "lan_or_router":
        plain_summary = "Perangkat penghubung internet utama kantor sedang tidak merespons."
    elif inet.cause == "dns":
        plain_summary = (
            "Jalur internet aktif, namun pembacaan nama alamat website (DNS) "
            "sedang bermasalah."
        )
    elif inet.cause == "https":
        plain_summary = "Koneksi aman (HTTPS) menuju website luar kantor sedang terhambat."
    else:
        plain_summary = "Kondisi sambungan internet utama kantor sedang diperiksa."
    return inet.model_copy(update={"gateway_device_id": None, "summary": plain_summary})


def get_monitoring_summary(db: Session, *, is_admin: bool = True) -> MonitoringSummary:
    query = (
        select(Device)
        .where(
            Device.is_active.is_(True),
            Device.archived_at.is_(None),
            Device.prometheus_job != "none",
            Device.prometheus_target != "not-monitored",
        )
        .order_by(Device.name)
    )
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
    devices = list(db.scalars(query))
    summary = prometheus_client.summary(devices)
    if not is_admin and not summary.available:
        summary.message = (
            "Sistem pengumpul data pemantauan sedang memuat ulang atau belum terhubung. "
            "Daftar layanan tetap aman dan akan diperbarui otomatis."
        )
    maintenance_ids = {d.id for d in devices if is_in_maintenance(d)}
    if not is_admin:
        if summary.available:
            try:
                if summary.internet_health is not None:
                    summary.internet_health = _sanitize_internet_health_for_viewer(
                        summary.internet_health
                    )
                else:
                    gateways = list(
                        db.scalars(
                            select(Device).where(
                                Device.is_active.is_(True),
                                Device.archived_at.is_(None),
                                Device.network_role == "gateway",
                            )
                        )
                    )
                    if gateways:
                        raw_inet = prometheus_client.internet_health(
                            gateways, summary.checked_at
                        )
                        summary.internet_health = _sanitize_internet_health_for_viewer(
                            raw_inet
                        )
            except Exception:
                summary.internet_health = None
            try:
                viewer_alerts = get_alerts(db, state="firing", is_admin=False)
                summary.firing_alerts = len(viewer_alerts)
            except Exception:
                pass
        else:
            summary.internet_health = None
    else:
        unplugged_devices = list(
            db.scalars(
                select(Device).where(
                    Device.archived_at.is_(None),
                    Device.room_id.is_not(None),
                    Device.kind.in_(PHYSICAL_KINDS),
                )
            )
        )
        validations = list_alert_validations(db, active_only=True)
        validated_unplugged_ids = {
            v.device_id
            for v in validations
            if v.alert_code == "PerangkatTidakTerhubung" and v.device_id is not None
        }
        unplugged_count = sum(
            1
            for item in unplugged_devices
            if _is_unplugged_on_map(item)
            and item.id not in validated_unplugged_ids
            and item.id not in maintenance_ids
        )
        # Hitung ulang firing_alerts agar selaras dengan daftar alert (mengecualikan maintenance & validasi)
        try:
            active_alerts = get_alerts(db, state="firing", is_admin=True)
            summary.firing_alerts = len(active_alerts)
        except Exception:
            if unplugged_count > 0:
                summary.firing_alerts += unplugged_count
    return summary


def _extract_host(target: str) -> str:
    cleaned = target.strip()
    if not cleaned:
        return ""
    if "://" in cleaned:
        return (urlparse(cleaned).hostname or "").casefold()
    if ":" in cleaned and cleaned.count(":") == 1:
        return cleaned.split(":", 1)[0].casefold()
    return cleaned.casefold()


def _resolve_alert_device(
    item: AlertRead,
    devices: list[Device],
    devices_by_id: dict[int, Device],
) -> Device | None:
    if item.device_id is not None and item.device_id in devices_by_id:
        return devices_by_id[item.device_id]

    instance = item.instance.strip()
    if not instance:
        return None

    for candidate in devices:
        if instance in {candidate.prometheus_target, candidate.web_url}:
            return candidate
    for candidate in devices:
        if candidate.address and instance == candidate.address:
            return candidate

    instance_host = _extract_host(instance)
    if not instance_host:
        return None

    host_matches = [
        candidate
        for candidate in devices
        if instance_host
        in {
            _extract_host(candidate.address),
            _extract_host(candidate.prometheus_target),
            _extract_host(candidate.web_url),
        }
        - {""}
    ]
    if not host_matches:
        return None
    for candidate in host_matches:
        if candidate.web_name or candidate.kind in SERVICE_KINDS:
            return candidate
    return host_matches[0]


_IP_PORT_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b")
_LINUX_PATH_RE = re.compile(r"(?:\s+/[A-Za-z0-9._/\-]+)+")


def _humanize_alert_for_viewer(
    item: AlertRead,
    device: Device | None,
) -> tuple[str, str]:
    """Menyusun judul dan keterangan bebas IP/path Linux bagi akun Pengamat (non-IT)."""
    target_label = (device.web_name or device.name) if device is not None else "Layanan kantor"
    code = (item.alert_code or "").strip()

    title_templates = {
        "TargetTidakTerjangkau": "Mesin Virtual (VM) atau layanan tidak merespons",
        "WebsiteTidakTersedia": "Halaman website tidak bisa dibuka",
        "SertifikatSegeraBerakhir": "Keamanan HTTPS website segera berakhir",
        "PenggunaanCPUtinggi": "Beban prosesor server layanan mulai padat",
        "PenggunaanCPUKritis": "Beban prosesor server layanan sangat penuh",
        "PenggunaanMemoriTinggi": "Memori kerja (RAM) server layanan mulai padat",
        "PenggunaanMemoriKritis": "Memori kerja (RAM) server layanan hampir habis",
        "RuangDiskMenipis": "Ruang penyimpanan server layanan mulai menipis",
        "RuangDiskKritis": "Ruang penyimpanan server layanan hampir penuh",
        "ServiceWindowsBerhenti": "Program pendukung di server layanan berhenti",
        "GangguanISP": "Jalur internet utama kantor (ISP) sedang gangguan",
        "LinkWANPutus": "Kabel jalur internet utama kantor terputus",
        "GangguanDNS": "Pembacaan alamat website internet (DNS) bermasalah",
    }
    title = title_templates.get(code, item.name)

    templates = {
        "TargetTidakTerjangkau": (
            f"Pemantauan mesin virtual (VM) pada {target_label} tidak merespons "
            "selama lebih dari 1 menit."
        ),
        "WebsiteTidakTersedia": (
            f"Halaman website {target_label} tidak dapat dibuka selama lebih dari 2 menit."
        ),
        "SertifikatSegeraBerakhir": (
            f"Masa berlaku keamanan HTTPS pada {target_label} tersisa kurang dari 14 hari."
        ),
        "PenggunaanCPUtinggi": (
            f"Beban prosesor (CPU) mesin virtual (VM) {target_label} melewati 80%."
        ),
        "PenggunaanCPUKritis": (
            f"Beban prosesor (CPU) mesin virtual (VM) {target_label} sangat penuh "
            "(di atas 95%)."
        ),
        "PenggunaanMemoriTinggi": (
            f"Pemakaian memori (RAM) mesin virtual (VM) {target_label} melewati 85%."
        ),
        "PenggunaanMemoriKritis": (
            f"Pemakaian memori (RAM) mesin virtual (VM) {target_label} sangat penuh "
            "(di atas 95%)."
        ),
        "RuangDiskMenipis": (
            f"Sisa ruang penyimpanan mesin virtual (VM) {target_label} kurang dari 15%."
        ),
        "RuangDiskKritis": (
            f"Sisa ruang penyimpanan mesin virtual (VM) {target_label} kritis "
            "(kurang dari 5%)."
        ),
        "ServiceWindowsBerhenti": (
            f"Salah satu program pendukung pada mesin virtual (VM) {target_label} "
            "berhenti berjalan."
        ),
        "GangguanISP": (
            "Jalur internet utama kantor (ISP) sedang terputus sementara "
            "jaringan lokal tetap aktif."
        ),
        "GangguanDNS": "Pembacaan alamat domain internet (DNS) sedang bermasalah.",
    }
    if code in templates:
        return title, templates[code]

    cleaned = _IP_PORT_RE.sub(target_label, item.summary or "")
    cleaned = _LINUX_PATH_RE.sub("", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return title, cleaned or f"Terdeteksi gangguan pada {target_label}."


def get_alerts(
    db: Session | None = None,
    state: str | None = None,
    *,
    is_admin: bool = True,
) -> list[AlertRead]:
    try:
        results = prometheus_client.alerts()
    except Exception:
        return []
    filtered = [item for item in results if state is None or item.state == state]
    if db is None:
        return filtered

    devices = list(db.scalars(select(Device).where(Device.archived_at.is_(None))))
    devices_by_id = {device.id: device for device in devices}
    validations = list_alert_validations(db, active_only=True)
    enriched: list[AlertRead] = []
    for item in filtered:
        device = _resolve_alert_device(item, devices, devices_by_id)
        if device is not None and is_in_maintenance(device):
            continue
        if not is_admin and device is not None and device.kind not in SERVICE_KINDS:
            continue

        # Cek validasi menggunakan instance dan summary asli sebelum disederhanakan untuk viewer.
        raw_alert = AlertRead(
            name=item.name,
            alert_code=item.alert_code,
            severity=item.severity,
            state=item.state,
            instance=item.instance,
            summary=item.summary,
            active_since=item.active_since,
            device_id=device.id if device is not None else item.device_id,
            device_name=device.name if device is not None else None,
            web_name=(device.web_name or None) if device is not None else None,
            device_kind=device.kind if device is not None else None,
            requires_human_validation=requires_human_validation(item.alert_code),
        )
        if is_alert_validated(raw_alert, validations):
            continue

        if not is_admin:
            instance_value = (
                (device.web_name or device.name) if device is not None else "Layanan internal"
            )
            human_title, human_summary = _humanize_alert_for_viewer(item, device)
            raw_alert = raw_alert.model_copy(
                update={
                    "name": human_title,
                    "instance": instance_value,
                    "summary": human_summary,
                }
            )
        enriched.append(raw_alert)
    if is_admin and state in {None, "firing"}:
        seen_unplugged = {
            item.device_id
            for item in enriched
            if item.alert_code == "PerangkatTidakTerhubung" and item.device_id is not None
        }
        for device in devices:
            if device.id in seen_unplugged or is_in_maintenance(device) or not _is_unplugged_on_map(device):
                continue
            unplugged_alert = AlertRead(
                name="Perangkat tidak terhubung ke sumber jaringan",
                alert_code="PerangkatTidakTerhubung",
                severity="warning",
                state="firing",
                instance=device.address or device.name,
                summary=(
                    f"{device.name} terpasang di peta tetapi belum terhubung ke perangkat "
                    "jaringan induk (nganggur)."
                ),
                active_since=device.updated_at.isoformat() if device.updated_at else "",
                device_id=device.id,
                device_name=device.name,
                web_name=device.web_name or None,
                device_kind=device.kind,
                requires_human_validation=True,
            )
            if is_alert_validated(unplugged_alert, validations):
                continue
            enriched.append(unplugged_alert)
    return enriched


def get_discovery_targets(
    db: Session, kinds: set[str], job: str, *, include_network_role: bool = False
) -> list[dict]:
    devices = list(
        db.scalars(
            select(Device)
            .where(
                Device.is_active.is_(True),
                Device.archived_at.is_(None),
                Device.kind.in_(kinds),
                Device.prometheus_job == job,
            )
            .order_by(Device.name)
        )
    )
    results = []
    for device in devices:
        labels = {
            "device_id": str(device.id),
            "device_name": device.name,
            "location": device.location or "-",
        }
        if include_network_role:
            labels["network_role"] = device.network_role
        results.append({
            "targets": [device.prometheus_target],
            "labels": labels,
        })
    return results


def get_node_discovery(db: Session) -> list[dict]:
    return get_discovery_targets(
        db,
        {DeviceKind.LINUX_SERVER.value, DeviceKind.HYPERVISOR.value},
        "node",
    )


def get_windows_discovery(db: Session) -> list[dict]:
    return get_discovery_targets(
        db,
        {DeviceKind.WINDOWS_SERVER.value, DeviceKind.HYPERVISOR.value},
        "windows",
    )


def get_blackbox_discovery(db: Session) -> list[dict]:
    devices = list(
        db.scalars(
            select(Device)
            .where(
                Device.is_active.is_(True),
                Device.archived_at.is_(None),
            )
            .order_by(Device.name)
        )
    )
    results: list[dict] = []
    seen_targets: set[str] = set()
    for device in devices:
        target = ""
        if device.kind == DeviceKind.WEBSITE.value and device.prometheus_job == "blackbox":
            target = (device.web_url or device.prometheus_target).strip()
        elif device.kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}:
            target = (device.web_url or "").strip()
        if not target or target == "not-monitored" or target in seen_targets:
            continue
        seen_targets.add(target)
        labels = {
            "device_id": str(device.id),
            "device_name": device.name,
            "location": device.location or "-",
        }
        if device.web_name:
            labels["web_name"] = device.web_name
        results.append({"targets": [target], "labels": labels})
    return results


def get_icmp_discovery(db: Session) -> list[dict]:
    return get_discovery_targets(
        db,
        {
            DeviceKind.ROUTER.value,
            DeviceKind.SWITCH.value,
            DeviceKind.ACCESS_POINT.value,
            DeviceKind.HYPERVISOR.value,
            DeviceKind.OTHER.value,
        },
        "icmp",
    )


def get_snmp_discovery(db: Session) -> list[dict]:
    return get_discovery_targets(
        db,
        {
            DeviceKind.ROUTER.value,
            DeviceKind.SWITCH.value,
            DeviceKind.ACCESS_POINT.value,
            DeviceKind.HYPERVISOR.value,
        },
        "snmp",
        include_network_role=True,
    )


def get_gateway_discovery(db: Session) -> list[dict]:
    devices = list(
        db.scalars(
            select(Device)
            .where(
                Device.is_active.is_(True),
                Device.archived_at.is_(None),
                Device.kind == DeviceKind.ROUTER.value,
                Device.network_role == "gateway",
            )
            .order_by(Device.name)
        )
    )
    return [
        {
            "targets": [device.address],
            "labels": {
                "device_id": str(device.id),
                "device_name": device.name,
                "location": device.location or "-",
                "network_role": device.network_role,
            },
        }
        for device in devices
    ]
