from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.exceptions import (
    DuplicateDataError,
    ForbiddenError,
    NotFoundError,
    UnprocessableEntityError,
)
from core.security import encrypt_credentials
from models.credential import CredentialProfile
from models.device import Device, DeviceKind, NetworkRole
from models.location import Location, LocationKind
from models.network import NetworkLink
from models.user import utcnow
from schemas.credential import CredentialSecret
from schemas.device import BulkPlacementUpdate, DeviceCreate, DeviceRead, DeviceUpdate
from services.network_sync import clear_legacy_observation
from services.probes import normalize_exporter_target

EXPORTER_DEFAULT_PORTS = {
    (DeviceKind.LINUX_SERVER.value, "node"): 9100,
    (DeviceKind.WINDOWS_SERVER.value, "windows"): 9182,
    (DeviceKind.HYPERVISOR.value, "node"): 9100,
    (DeviceKind.HYPERVISOR.value, "windows"): 9182,
}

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

NETWORK_PORT_KINDS = frozenset(
    {
        DeviceKind.ROUTER.value,
        DeviceKind.SWITCH.value,
        DeviceKind.ACCESS_POINT.value,
        DeviceKind.HUB.value,
    }
)


def redact_device_for_viewer(device: Device) -> DeviceRead:
    """Samarkan metadata infrastruktur sensitif (OS, IP, Hypervisor) untuk role viewer."""
    service_name = device.web_name or device.name
    kind = (
        DeviceKind.WEBSITE
        if device.kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}
        else DeviceKind(device.kind)
    )
    return DeviceRead(
        id=device.id,
        name=service_name,
        kind=kind,
        address="",
        location=device.location,
        prometheus_job="",
        prometheus_target="",
        notes=device.notes,
        is_active=device.is_active,
        room_id=device.room_id,
        credential_profile_id=None,
        librenms_device_id=None,
        capabilities={},
        monitoring_level=device.monitoring_level,
        stream_url="",
        floorplan_x=device.floorplan_x,
        floorplan_y=device.floorplan_y,
        asset_tag=device.asset_tag,
        physical_group=device.physical_group,
        physical_position=device.physical_position,
        network_role=NetworkRole(device.network_role),
        isp_name="",
        wan_if_name="",
        wan_if_index=None,
        web_name=service_name,
        web_url="",
        hypervisor_host="",
        parent_device_id=None,
        port_count=None,
        uplink_type="",
        uplink_device_id=None,
        uplink_port_number=None,
        last_seen_at=device.last_seen_at,
        archived_at=device.archived_at,
        created_at=device.created_at,
        updated_at=device.updated_at,
    )


def list_devices(db: Session, *, is_admin: bool = True) -> list[Device] | list[DeviceRead]:
    query = select(Device).where(Device.archived_at.is_(None)).order_by(Device.name)
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
        return [redact_device_for_viewer(device) for device in db.scalars(query)]
    return list(db.scalars(query))


def bulk_place_devices(payload: BulkPlacementUpdate, db: Session) -> list[Device]:
    room = db.get(Location, payload.room_id)
    if room is None or room.kind not in {LocationKind.ROOM.value, LocationKind.FLOOR.value}:
        raise UnprocessableEntityError("Lokasi penempatan harus berupa ruang atau lantai")
    if len(set(payload.device_ids)) != len(payload.device_ids):
        raise UnprocessableEntityError("Daftar perangkat memuat ID duplikat")
    devices = list(
        db.scalars(
            select(Device).where(
                Device.id.in_(payload.device_ids), Device.archived_at.is_(None)
            )
        )
    )
    if len(devices) != len(payload.device_ids):
        raise NotFoundError("Satu atau lebih perangkat tidak ditemukan")
    existing_rooms = {device.room_id for device in devices if device.room_id is not None}
    if existing_rooms and existing_rooms != {payload.room_id}:
        raise UnprocessableEntityError(
            "Penempatan massal hanya boleh untuk perangkat dalam ruang yang sama"
        )
    for device in devices:
        device.room_id = payload.room_id
        device.floorplan_x = payload.floorplan_x
        device.floorplan_y = payload.floorplan_y
        device.physical_group = payload.physical_group.strip()
    db.commit()
    for device in devices:
        db.refresh(device)
    return sorted(devices, key=lambda item: item.name.casefold())


def list_credential_profiles(db: Session) -> list[CredentialProfile]:
    return list(db.scalars(select(CredentialProfile).order_by(CredentialProfile.name)))


def save_credential_profile(
    payload: CredentialSecret,
    db: Session,
    profile_id: int | None = None,
) -> CredentialProfile:
    secret = payload.model_dump(exclude={"name", "kind"}, exclude_none=True)
    profile = db.get(CredentialProfile, profile_id) if profile_id else None
    if profile is None:
        profile = CredentialProfile(name="", kind="", encrypted_payload="")
        db.add(profile)
    profile.name = payload.name.strip()
    profile.kind = payload.kind.value
    profile.encrypted_payload = encrypt_credentials(secret)
    db.flush()
    return profile


def validate_references(values: dict, db: Session, current: Device | None = None) -> None:
    room_id = values.get("room_id")
    if room_id is not None:
        room = db.get(Location, room_id)
        if room is None or room.kind not in {LocationKind.ROOM.value, LocationKind.FLOOR.value}:
            raise UnprocessableEntityError("Lokasi perangkat harus berupa ruang atau lantai")
    profile_id = values.get("credential_profile_id")
    if profile_id is not None and db.get(CredentialProfile, profile_id) is None:
        raise UnprocessableEntityError("Profil kredensial tidak ditemukan")
    if "parent_device_id" in values:
        parent_id = values.get("parent_device_id")
        if parent_id is not None:
            if current is not None and parent_id == current.id:
                raise UnprocessableEntityError(
                    "Perangkat tidak dapat menjadi server induk dirinya sendiri"
                )
            parent = db.get(Device, parent_id)
            if (
                parent is None
                or parent.archived_at is not None
                or parent.kind != DeviceKind.HYPERVISOR.value
            ):
                raise UnprocessableEntityError(
                    "Server fisik induk tidak ditemukan atau tidak valid"
                )
            values["hypervisor_host"] = parent.hypervisor_host


def validate_device_semantics(values: dict, current: Device | None = None) -> None:
    kind = values.get("kind", current.kind if current else None)
    job = values.get("prometheus_job", current.prometheus_job if current else "none")
    address = values.get("address", current.address if current else "")
    stream_url = values.get("stream_url", current.stream_url if current else "")
    if job != "none" and len(address.strip()) < 2:
        raise UnprocessableEntityError(
            "Alamat IP atau hostname wajib diisi jika perangkat dimonitoring"
        )
    if kind == "cctv" and job != "none" and not stream_url:
        raise UnprocessableEntityError("CCTV memerlukan URL stream RTSP")


def _ensure_no_uplink_cycle(device_id: int, target_id: int, db: Session) -> None:
    cursor: int | None = target_id
    visited: set[int] = {device_id}
    while cursor is not None:
        if cursor in visited:
            raise UnprocessableEntityError("Koneksi jaringan tidak boleh membentuk jalur melingkar")
        visited.add(cursor)
        parent = db.get(Device, cursor)
        cursor = parent.uplink_device_id if parent and parent.archived_at is None else None


def validate_physical_topology_rules(
    values: dict,
    db: Session,
    current: Device | None = None,
    *,
    is_create: bool = False,
) -> None:
    """Validasi prasyarat gedung, port jaringan, serta aturan depends-on / ISP tunggal."""
    kind = values.get("kind", current.kind if current else None)
    if kind not in PHYSICAL_KINDS:
        return

    if is_create:
        has_building = db.scalar(
            select(Location.id).where(Location.kind == LocationKind.BUILDING.value).limit(1)
        )
        if has_building is None:
            raise UnprocessableEntityError(
                "Peta belum memiliki Gedung. Buat minimal satu Gedung di menu Peta "
                "sebelum mendaftarkan perangkat."
            )

    port_count = (
        values["port_count"]
        if "port_count" in values
        else (current.port_count if current else None)
    )
    check_port_required = is_create or "port_count" in values or "kind" in values
    if (
        kind in NETWORK_PORT_KINDS
        and check_port_required
        and (port_count is None or port_count < 1)
    ):
        raise UnprocessableEntityError("Perangkat jaringan wajib mengisi jumlah port minimal 1")

    if current is not None and "port_count" in values and port_count is not None:
        children = list(
            db.scalars(
                select(Device).where(
                    Device.uplink_device_id == current.id,
                    Device.archived_at.is_(None),
                )
            )
        )
        if len(children) > port_count:
            raise UnprocessableEntityError(
                f"Jumlah port tidak boleh kurang dari {len(children)} "
                "perangkat yang sedang terhubung"
            )
        highest_port = max((c.uplink_port_number or 0) for c in children) if children else 0
        if highest_port > port_count:
            raise UnprocessableEntityError(
                f"Port {highest_port} sedang terpakai; jumlah port minimal harus {highest_port}"
            )

    uplink_type = (
        values["uplink_type"]
        if "uplink_type" in values
        else (current.uplink_type if current else "")
    )
    uplink_device_id = (
        values["uplink_device_id"]
        if "uplink_device_id" in values
        else (current.uplink_device_id if current else None)
    )
    uplink_port_number = (
        values["uplink_port_number"]
        if "uplink_port_number" in values
        else (current.uplink_port_number if current else None)
    )

    if is_create and uplink_type not in {"isp", "device"}:
        raise UnprocessableEntityError(
            "Setiap perangkat fisik wajib menentukan tujuan koneksi (ISP atau perangkat jaringan)"
        )
    if not is_create and "uplink_type" in values and uplink_type not in {"isp", "device"}:
        raise UnprocessableEntityError(
            "Tujuan koneksi perangkat fisik harus berupa ISP atau perangkat jaringan"
        )

    uplink_changed = is_create or any(
        field in values for field in ("uplink_type", "uplink_device_id", "uplink_port_number")
    )
    if not uplink_changed:
        return

    current_id = current.id if current is not None else None
    if uplink_type == "isp":
        existing_isp = db.scalar(
            select(Device).where(
                Device.archived_at.is_(None),
                Device.uplink_type == "isp",
                Device.id != (current_id or -1),
            )
        )
        if existing_isp is not None:
            raise UnprocessableEntityError(
                f"Koneksi ISP sudah digunakan oleh {existing_isp.name}. "
                "Hanya 1 perangkat yang boleh terhubung ke ISP."
            )
        values["uplink_device_id"] = None
        values["uplink_port_number"] = None
    elif uplink_type == "device":
        if uplink_device_id is None:
            raise UnprocessableEntityError("Pilih perangkat jaringan tempat koneksi dicolokkan")
        if current_id is not None and uplink_device_id == current_id:
            raise UnprocessableEntityError("Perangkat tidak dapat terhubung ke dirinya sendiri")
        target = db.get(Device, uplink_device_id)
        if target is None or target.archived_at is not None:
            raise UnprocessableEntityError("Perangkat jaringan tujuan tidak ditemukan")
        if current_id is not None:
            _ensure_no_uplink_cycle(current_id, target.id, db)

        siblings = list(
            db.scalars(
                select(Device).where(
                    Device.uplink_device_id == target.id,
                    Device.archived_at.is_(None),
                    Device.id != (current_id or -1),
                )
            )
        )
        if target.port_count is not None:
            if len(siblings) >= target.port_count:
                raise UnprocessableEntityError(
                    f"Seluruh port pada {target.name} sudah penuh "
                    f"({target.port_count}/{target.port_count})"
                )
            if uplink_port_number is None:
                raise UnprocessableEntityError(
                    f"Pilih nomor port pada {target.name} (1 - {target.port_count})"
                )
            if uplink_port_number < 1 or uplink_port_number > target.port_count:
                raise UnprocessableEntityError(
                    f"Nomor port pada {target.name} harus antara 1 sampai {target.port_count}"
                )
            occupied = next(
                (s for s in siblings if s.uplink_port_number == uplink_port_number), None
            )
            if occupied is not None:
                raise UnprocessableEntityError(
                    f"Port {uplink_port_number} pada {target.name} "
                    f"sudah digunakan oleh {occupied.name}"
                )


def sync_uplink_network_link(device: Device, db: Session) -> None:
    """Sinkronkan hubungan depends-on perangkat ke NetworkLink agar garis LAN & topologi selaras."""
    source_key = f"uplink:{device.id}"
    existing = db.scalar(select(NetworkLink).where(NetworkLink.source_key == source_key))
    if (
        device.archived_at is None
        and device.uplink_type == "device"
        and device.uplink_device_id is not None
    ):
        remote_port_name = f"Port {device.uplink_port_number}" if device.uplink_port_number else ""
        media = device.uplink_media or "lan"
        if existing is None:
            db.add(
                NetworkLink(
                    source_key=source_key,
                    origin="manual",
                    local_device_id=device.id,
                    remote_device_id=device.uplink_device_id,
                    remote_port_name=remote_port_name,
                    media=media,
                    active=True,
                    last_seen_at=utcnow(),
                )
            )
        else:
            existing.local_device_id = device.id
            existing.remote_device_id = device.uplink_device_id
            existing.remote_port_name = remote_port_name
            existing.media = media
            existing.active = True
            existing.last_seen_at = utcnow()
    elif existing is not None:
        db.delete(existing)


def normalize_device_exporter_target(target: str, kind: str, job: str) -> str:
    """Tambahkan port default exporter untuk server Linux/Windows/Hypervisor jika belum ada."""
    default_port = EXPORTER_DEFAULT_PORTS.get((kind, job))
    if default_port is None:
        return target
    return normalize_exporter_target(target, default_port) or target


def create_device(payload: DeviceCreate, db: Session) -> Device:
    values = payload.model_dump(mode="json", exclude={"credential"})
    if values["prometheus_job"] == "none":
        values["prometheus_target"] = "not-monitored"
        values["monitoring_level"] = "limited"
    else:
        values["prometheus_target"] = normalize_device_exporter_target(
            values["prometheus_target"], values["kind"], values["prometheus_job"]
        )
    if payload.credential is not None:
        values["credential_profile_id"] = save_credential_profile(payload.credential, db).id
    validate_references(values, db)
    validate_device_semantics(values)
    validate_physical_topology_rules(values, db, is_create=True)
    device = Device(**values)
    db.add(device)
    try:
        db.flush()
        sync_uplink_network_link(device, db)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError(
            "Nama perangkat atau label aset sudah digunakan"
        ) from exc
    db.refresh(device)
    return device


def get_device_or_404(device_id: int, db: Session) -> Device:
    device = db.get(Device, device_id)
    if device is None or device.archived_at is not None:
        raise NotFoundError("Perangkat tidak ditemukan")
    return device


def get_device_for_user(
    device_id: int, db: Session, *, is_admin: bool = True
) -> Device | DeviceRead:
    device = get_device_or_404(device_id, db)
    if is_admin:
        return device
    if device.kind not in SERVICE_KINDS:
        raise ForbiddenError("Detail perangkat infrastruktur hanya untuk administrator")
    return redact_device_for_viewer(device)


def update_device(device_id: int, payload: DeviceUpdate, db: Session) -> Device:
    device = get_device_or_404(device_id, db)
    values = payload.model_dump(exclude_unset=True, mode="json", exclude={"credential"})
    if payload.credential is not None:
        values["credential_profile_id"] = save_credential_profile(
            payload.credential, db, device.credential_profile_id
        ).id
    validate_references(values, db, device)
    validate_device_semantics(values, device)
    validate_physical_topology_rules(values, db, device, is_create=False)
    if (
        values.get("prometheus_job") == "icmp"
        and device.prometheus_job != "icmp"
    ):
        values["credential_profile_id"] = None
        clear_legacy_observation(db, device.id, source="librenms")
    if values.get("prometheus_job") == "none":
        values["prometheus_target"] = "not-monitored"
        values["monitoring_level"] = "limited"
        values["credential_profile_id"] = None
        clear_legacy_observation(db, device.id, source="librenms")
    elif "prometheus_target" in values:
        values["prometheus_target"] = normalize_device_exporter_target(
            values["prometheus_target"],
            values.get("kind", device.kind),
            values.get("prometheus_job", device.prometheus_job),
        )
    for key, value in values.items():
        setattr(device, key, value)
    if device.kind == DeviceKind.HYPERVISOR.value and "hypervisor_host" in values:
        for child_vm in db.scalars(
            select(Device).where(Device.parent_device_id == device.id, Device.archived_at.is_(None))
        ):
            child_vm.hypervisor_host = device.hypervisor_host
    try:
        sync_uplink_network_link(device, db)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError(
            "Nama perangkat atau label aset sudah digunakan"
        ) from exc
    db.refresh(device)
    return device


def delete_device(device_id: int, db: Session) -> None:
    device = get_device_or_404(device_id, db)
    device.archived_at = datetime.now(UTC)
    device.is_active = False
    device.uplink_type = ""
    device.uplink_device_id = None
    device.uplink_port_number = None
    sync_uplink_network_link(device, db)
    for child in db.scalars(
        select(Device).where(Device.uplink_device_id == device.id, Device.archived_at.is_(None))
    ):
        child.uplink_type = ""
        child.uplink_device_id = None
        child.uplink_port_number = None
        sync_uplink_network_link(child, db)
    for link in db.scalars(
        select(NetworkLink).where(
            (NetworkLink.local_device_id == device.id) | (NetworkLink.remote_device_id == device.id)
        )
    ):
        link.active = False
    db.commit()
