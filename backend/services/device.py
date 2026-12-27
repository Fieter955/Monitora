from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse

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
from schemas.device import (
    BulkPlacementUpdate,
    DeviceCreate,
    DeviceMaintenanceRequest,
    DeviceRead,
    DeviceReplaceRequest,
    DeviceReplaceResponse,
    DeviceUpdate,
    DownstreamPortAssignment,
)
from services.network_sync import clear_legacy_observation
from services.port_occupancy import build_port_occupancy_map, count_active_slots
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


def is_in_maintenance(device: Device, now: datetime | None = None) -> bool:
    """Mengecek apakah perangkat sedang berada dalam jendela pemeliharaan aktif."""
    until = device.maintenance_until
    if until is None:
        return False
    if until.tzinfo is None:
        until = until.replace(tzinfo=UTC)
    ref = now if now is not None else datetime.now(UTC)
    if ref.tzinfo is None:
        ref = ref.replace(tzinfo=UTC)
    return until > ref


def redact_device_for_viewer(device: Device) -> DeviceRead:
    """Samarkan metadata infrastruktur sensitif (OS, IP, Hypervisor) untuk role viewer."""
    service_name = device.web_name or device.name
    kind = (
        DeviceKind.WEBSITE
        if device.kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}
        else DeviceKind(device.kind)
    )
    clean_web_url = (device.web_url or "").strip()
    if not clean_web_url and device.kind == DeviceKind.WEBSITE.value:
        cand = (device.prometheus_target or "").strip()
        if cand.startswith(("http://", "https://")):
            clean_web_url = cand
    safe_web_url = clean_web_url if clean_web_url.startswith(("http://", "https://")) else ""
    return DeviceRead(
        id=device.id,
        name=service_name,
        kind=kind,
        model_name="",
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
        web_url=safe_web_url,
        hypervisor_host="",
        parent_device_id=None,
        port_count=None,
        uplink_type="",
        uplink_device_id=None,
        uplink_port_number=None,
        port_occupancy=[],
        active_port_count=0,
        last_seen_at=device.last_seen_at,
        maintenance_until=device.maintenance_until,
        maintenance_reason=device.maintenance_reason,
        archived_at=device.archived_at,
        created_at=device.created_at,
        updated_at=device.updated_at,
    )


def list_devices(
    db: Session,
    *,
    is_admin: bool = True,
    include_archived: bool = False,
) -> list[Device] | list[DeviceRead]:
    query = select(Device).order_by(Device.name)
    if not (is_admin and include_archived):
        query = query.where(Device.archived_at.is_(None))
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
        return [redact_device_for_viewer(device) for device in db.scalars(query)]
    devices = list(db.scalars(query))
    occupancy_map = build_port_occupancy_map(db, devices)
    for device in devices:
        slots = occupancy_map.get(device.id, [])
        device.port_occupancy = slots  # type: ignore[attr-defined]
        device.active_port_count = count_active_slots(slots)  # type: ignore[attr-defined]
    return devices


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
        base_name = payload.name.strip()
        candidate_name = base_name
        suffix = 2
        while (
            db.scalar(
                select(CredentialProfile.id).where(CredentialProfile.name == candidate_name)
            )
            is not None
        ):
            candidate_name = f"{base_name} ({suffix})"
            suffix += 1
        profile = CredentialProfile(name="", kind="", encrypted_payload="")
        db.add(profile)
        profile.name = candidate_name
    else:
        profile.name = payload.name.strip()
    profile.kind = payload.kind.value
    profile.encrypted_payload = encrypt_credentials(secret)
    db.flush()
    return profile


def validate_references(
    values: dict,
    db: Session,
    current: Device | None = None,
    *,
    is_create: bool = False,
) -> None:
    room_id = values.get("room_id")
    if room_id is not None:
        room = db.get(Location, room_id)
        if room is None or room.kind not in {LocationKind.ROOM.value, LocationKind.FLOOR.value}:
            raise UnprocessableEntityError("Lokasi perangkat harus berupa ruang atau lantai")
    profile_id = values.get("credential_profile_id")
    if profile_id is not None and db.get(CredentialProfile, profile_id) is None:
        raise UnprocessableEntityError("Profil kredensial tidak ditemukan")

    kind = values.get("kind", current.kind if current else None)
    if kind == DeviceKind.WEBSITE.value:
        web_url = (
            values["web_url"]
            if "web_url" in values
            else (current.web_url if current else "")
        ).strip()
        if not web_url:
            raise UnprocessableEntityError(
                "URL website (http:// atau https://) wajib diisi untuk website eksternal"
            )
        values["web_url"] = web_url
        if not (values.get("address") or (current.address if current else "")).strip():
            values["address"] = urlparse(web_url).hostname or web_url
        values["prometheus_job"] = "blackbox"
        values["prometheus_target"] = web_url
        values["parent_device_id"] = None
        values["hypervisor_host"] = ""
        values["monitoring_level"] = "basic"
        return

    is_vm = kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}
    if is_vm or "parent_device_id" in values:
        parent_id = (
            values["parent_device_id"]
            if "parent_device_id" in values
            else (current.parent_device_id if current else None)
        )
        if is_vm and parent_id is None:
            raise UnprocessableEntityError(
                "VM wajib terdaftar pada Server Fisik induk yang ada di menu Perangkat"
            )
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
    web_url = values.get("web_url", current.web_url if current else "")
    stream_url = values.get("stream_url", current.stream_url if current else "")
    if kind == DeviceKind.WEBSITE.value:
        if job != "none" and not web_url.strip():
            raise UnprocessableEntityError("URL website wajib diisi jika layanan dimonitoring")
        return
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


def _ensure_no_active_vms(device: Device, db: Session) -> None:
    if device.kind != DeviceKind.HYPERVISOR.value:
        return
    vms = list(
        db.scalars(
            select(Device)
            .where(Device.parent_device_id == device.id, Device.archived_at.is_(None))
            .order_by(Device.name)
        )
    )
    if vms:
        vm_names = ", ".join((vm.web_name or vm.name) for vm in vms[:5])
        extra = f" (+{len(vms) - 5} lainnya)" if len(vms) > 5 else ""
        raise UnprocessableEntityError(
            f"Server fisik {device.name} masih memiliki {len(vms)} VM aktif ({vm_names}{extra}). "
            "Hapus seluruh VM terlebih dahulu sebelum menghapus atau memindahkan server ini."
        )


def validate_physical_topology_rules(
    values: dict,
    db: Session,
    current: Device | None = None,
    *,
    is_create: bool = False,
) -> None:
    """Validasi prasyarat gedung, stok vs peta, port jaringan, serta aturan depends-on."""
    kind = values.get("kind", current.kind if current else None)
    if kind not in PHYSICAL_KINDS:
        return

    room_id = values["room_id"] if "room_id" in values else (current.room_id if current else None)
    is_stock = room_id is None
    was_stock = current is not None and current.room_id is None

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

    if is_stock:
        values["uplink_type"] = ""
        values["uplink_device_id"] = None
        values["uplink_port_number"] = None
        return

    if is_create or was_stock:
        has_building = db.scalar(
            select(Location.id).where(Location.kind == LocationKind.BUILDING.value).limit(1)
        )
        if has_building is None:
            raise UnprocessableEntityError(
                "Peta belum memiliki Gedung. Buat minimal satu Gedung di menu Peta "
                "sebelum memasang perangkat."
            )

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

    if (is_create or was_stock) and uplink_type not in {"isp", "device"}:
        raise UnprocessableEntityError(
            "Setiap perangkat yang dipasang di peta wajib menentukan tujuan koneksi "
            "(ISP atau perangkat jaringan)"
        )
    if (
        not is_create
        and not was_stock
        and "uplink_type" in values
        and uplink_type not in {"isp", "device"}
    ):
        raise UnprocessableEntityError(
            "Tujuan koneksi perangkat fisik harus berupa ISP atau perangkat jaringan"
        )

    uplink_changed = (
        is_create
        or was_stock
        or (
            current is not None
            and (
                ("uplink_type" in values and values["uplink_type"] != (current.uplink_type or ""))
                or (
                    "uplink_device_id" in values
                    and values["uplink_device_id"] != current.uplink_device_id
                )
                or (
                    "uplink_port_number" in values
                    and values["uplink_port_number"] != current.uplink_port_number
                )
            )
        )
    )
    if not uplink_changed:
        return

    current_id = current.id if current is not None else None
    if uplink_type == "isp":
        if kind != DeviceKind.ROUTER.value:
            raise UnprocessableEntityError(
                "Hanya perangkat Router / MikroTik yang boleh terhubung langsung ke ISP."
            )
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
        if target is None or target.archived_at is not None or target.room_id is None:
            raise UnprocessableEntityError(
                "Perangkat jaringan tujuan tidak ditemukan atau masih berstatus stok"
            )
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


def _resolve_monitoring_target(values: dict) -> None:
    """Menyelaraskan target Prometheus dengan jenis perangkat dan job yang dipilih."""
    kind = values["kind"]
    job = values["prometheus_job"]
    if kind == DeviceKind.WEBSITE.value:
        if job == "none":
            values["prometheus_target"] = "not-monitored"
            values["monitoring_level"] = "limited"
        else:
            web_url = values.get("web_url", "").strip()
            values["prometheus_job"] = "blackbox"
            values["prometheus_target"] = web_url or values.get("prometheus_target", "")
            values["monitoring_level"] = "basic"
        return

    if job == "none":
        values["prometheus_target"] = "not-monitored"
        values["monitoring_level"] = "limited"
        return

    raw_target = values.get("prometheus_target", "")
    if raw_target in {"", "not-monitored"}:
        raw_target = values.get("address", "")
    values["prometheus_target"] = normalize_device_exporter_target(raw_target, kind, job)


def _attach_device_occupancy(device: Device, db: Session) -> Device:
    slots = build_port_occupancy_map(db, [device]).get(device.id, [])
    device.port_occupancy = slots  # type: ignore[attr-defined]
    device.active_port_count = count_active_slots(slots)  # type: ignore[attr-defined]
    return device


def create_device(payload: DeviceCreate, db: Session) -> Device:
    values = payload.model_dump(mode="json", exclude={"credential"})
    _resolve_monitoring_target(values)
    if payload.credential is not None and values["prometheus_job"] != "none":
        values["credential_profile_id"] = save_credential_profile(payload.credential, db).id
    validate_references(values, db, is_create=True)
    validate_device_semantics(values)
    validate_physical_topology_rules(values, db, is_create=True)
    if values.get("kind") in PHYSICAL_KINDS and values.get("room_id") is None:
        values["is_active"] = False
    device = Device(**values)
    db.add(device)
    try:
        db.flush()
        sync_uplink_network_link(device, db)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError(
            "Label aset sudah digunakan"
        ) from exc
    db.refresh(device)
    return _attach_device_occupancy(device, db)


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
        return _attach_device_occupancy(device, db)
    if device.kind not in SERVICE_KINDS:
        raise ForbiddenError("Detail perangkat infrastruktur hanya untuk administrator")
    return redact_device_for_viewer(device)


def _apply_downstream_assignments(
    source_parent_id: int,
    target_device: Device,
    target_port_count: int | None,
    assignments: list[DownstreamPortAssignment],
    db: Session,
) -> tuple[list[int], list[int]]:
    """Terapkan pemetaan ulang port atau pencabutan kabel perangkat hilir secara atomik."""
    children = list(
        db.scalars(
            select(Device).where(
                Device.uplink_device_id == source_parent_id,
                Device.archived_at.is_(None),
            )
        )
    )
    children_by_id = {child.id: child for child in children}
    seen_ids: set[int] = set()
    for item in assignments:
        if item.child_device_id in seen_ids:
            raise UnprocessableEntityError("Daftar pemetaan perangkat hilir memuat ID duplikat")
        if item.child_device_id not in children_by_id:
            raise UnprocessableEntityError(
                f"Perangkat #{item.child_device_id} tidak terhubung ke perangkat induk ini"
            )
        seen_ids.add(item.child_device_id)

    reassigned: list[int] = []
    unplugged: list[int] = []

    for item in assignments:
        if item.action == "unplug":
            child = children_by_id[item.child_device_id]
            child.uplink_type = ""
            child.uplink_device_id = None
            child.uplink_port_number = None
            sync_uplink_network_link(child, db)
            unplugged.append(child.id)

    used_ports: set[int] = set()
    # Hitung port yang tetap terpakai oleh child yang tidak tercantum di assignments
    for child_id, child in children_by_id.items():
        if child_id in seen_ids:
            continue
        if target_device.id != source_parent_id:
            child.uplink_device_id = target_device.id
        if child.uplink_port_number is not None:
            if target_port_count is not None and (
                child.uplink_port_number < 1 or child.uplink_port_number > target_port_count
            ):
                raise UnprocessableEntityError(
                    f"Port {child.uplink_port_number} melebihi kapasitas port baru "
                    f"({target_port_count})"
                )
            if child.uplink_port_number in used_ports:
                raise UnprocessableEntityError(
                    f"Konflik nomor port {child.uplink_port_number} pada {target_device.name}"
                )
            used_ports.add(child.uplink_port_number)
        sync_uplink_network_link(child, db)
        reassigned.append(child.id)

    for item in assignments:
        if item.action != "connect":
            continue
        child = children_by_id[item.child_device_id]
        port_num = item.port_number
        if target_port_count is not None:
            if port_num is None:
                raise UnprocessableEntityError(
                    f"Pilih nomor port pada {target_device.name} untuk {child.name}"
                )
            if port_num < 1 or port_num > target_port_count:
                raise UnprocessableEntityError(
                    f"Nomor port untuk {child.name} harus antara 1 sampai {target_port_count}"
                )
            if port_num in used_ports:
                raise UnprocessableEntityError(
                    f"Port {port_num} pada {target_device.name} "
                    "digunakan oleh lebih dari satu perangkat"
                )
            used_ports.add(port_num)
        child.uplink_type = "device"
        child.uplink_device_id = target_device.id
        child.uplink_port_number = port_num
        sync_uplink_network_link(child, db)
        reassigned.append(child.id)

    return reassigned, unplugged


def update_device(device_id: int, payload: DeviceUpdate, db: Session) -> Device:
    device = get_device_or_404(device_id, db)
    values = payload.model_dump(
        exclude_unset=True, mode="json", exclude={"credential", "downstream_assignments"}
    )
    if payload.credential is not None:
        values["credential_profile_id"] = save_credential_profile(
            payload.credential, db, device.credential_profile_id
        ).id

    moving_to_stock = (
        device.kind in PHYSICAL_KINDS
        and "room_id" in values
        and values["room_id"] is None
        and device.room_id is not None
    )
    moving_from_stock = (
        device.kind in PHYSICAL_KINDS
        and device.room_id is None
        and values.get("room_id") is not None
    )
    if moving_to_stock or (
        "kind" in values and values["kind"] != DeviceKind.HYPERVISOR.value
    ):
        _ensure_no_active_vms(device, db)

    if moving_to_stock:
        values.setdefault("floorplan_x", None)
        values.setdefault("floorplan_y", None)
        values.setdefault("location", "")
        values.setdefault("is_active", False)
    elif moving_from_stock:
        values.setdefault("is_active", True)

    validate_references(values, db, device)
    effective_kind = values.get("kind", device.kind)
    validate_device_semantics(values, device)

    if payload.downstream_assignments is not None:
        next_port_count = values.get("port_count", device.port_count)
        _apply_downstream_assignments(
            device.id, device, next_port_count, payload.downstream_assignments, db
        )
        db.flush()

    validate_physical_topology_rules(values, db, device, is_create=False)
    if (
        values.get("prometheus_job") == "icmp"
        and device.prometheus_job != "icmp"
    ):
        values["credential_profile_id"] = None
        clear_legacy_observation(db, device.id, source="librenms")
    effective_job = values.get("prometheus_job", device.prometheus_job)
    if effective_job == "none":
        values["prometheus_target"] = "not-monitored"
        values["monitoring_level"] = "limited"
        values["credential_profile_id"] = None
        clear_legacy_observation(db, device.id, source="librenms")
    elif effective_kind == DeviceKind.WEBSITE.value:
        next_web_url = values.get("web_url", device.web_url).strip()
        if next_web_url:
            values["prometheus_job"] = "blackbox"
            values["prometheus_target"] = next_web_url
    elif "prometheus_target" in values:
        raw_target = values["prometheus_target"]
        if raw_target in {"", "not-monitored"}:
            raw_target = values.get("address", device.address)
        values["prometheus_target"] = normalize_device_exporter_target(
            raw_target,
            effective_kind,
            effective_job,
        )
    elif (
        effective_kind
        in {
            DeviceKind.LINUX_SERVER.value,
            DeviceKind.WINDOWS_SERVER.value,
            DeviceKind.HYPERVISOR.value,
        }
        and ("address" in values or "kind" in values or "prometheus_job" in values)
    ):
        values["prometheus_target"] = normalize_device_exporter_target(
            values.get("address", device.address),
            effective_kind,
            effective_job,
        )
    for key, value in values.items():
        setattr(device, key, value)
    if moving_to_stock:
        for child in db.scalars(
            select(Device).where(Device.uplink_device_id == device.id, Device.archived_at.is_(None))
        ):
            child.uplink_type = ""
            child.uplink_device_id = None
            child.uplink_port_number = None
            sync_uplink_network_link(child, db)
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
            "Label aset sudah digunakan"
        ) from exc
    db.refresh(device)
    return _attach_device_occupancy(device, db)


def delete_device(device_id: int, db: Session) -> None:
    """Mengarsipkan perangkat secara lunak (soft-archive) agar histori tetap tersimpan."""
    device = get_device_or_404(device_id, db)
    _ensure_no_active_vms(device, db)
    for child in db.scalars(
        select(Device).where(Device.uplink_device_id == device.id, Device.archived_at.is_(None))
    ):
        child.uplink_type = ""
        child.uplink_device_id = None
        child.uplink_port_number = None
        sync_uplink_network_link(child, db)
    device.archived_at = utcnow()
    device.is_active = False
    device.maintenance_until = None
    device.maintenance_reason = ""
    device.uplink_type = ""
    device.uplink_device_id = None
    device.uplink_port_number = None
    sync_uplink_network_link(device, db)
    db.commit()


def restore_device(device_id: int, db: Session) -> Device:
    """Memulihkan perangkat atau layanan website dari arsip."""
    device = db.get(Device, device_id)
    if device is None:
        raise NotFoundError("Perangkat tidak ditemukan")
    if device.archived_at is None:
        raise UnprocessableEntityError("Perangkat ini tidak sedang berada di arsip")

    if device.kind in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}:
        if device.parent_device_id is None:
            raise UnprocessableEntityError(
                "VM tidak memiliki Server Fisik induk. Pulihkan atau daftarkan Server Fisik terlebih dahulu."
            )
        parent = db.get(Device, device.parent_device_id)
        if parent is None or parent.archived_at is not None:
            raise UnprocessableEntityError(
                "Server Fisik induk masih di arsip atau sudah dihapus. Pulihkan Server Fisik induk terlebih dahulu."
            )
        device.archived_at = None
        device.is_active = True
    elif device.kind == DeviceKind.WEBSITE.value:
        device.archived_at = None
        device.is_active = True
    else:
        # Perangkat fisik selalu dipulihkan ke Stok agar tidak menimpa koordinat/port lama yang mungkin sudah terpakai
        device.archived_at = None
        device.room_id = None
        device.floorplan_x = None
        device.floorplan_y = None
        device.location = ""
        device.is_active = False
        device.uplink_type = ""
        device.uplink_device_id = None
        device.uplink_port_number = None

    db.commit()
    db.refresh(device)
    return device


def permanently_delete_device(device_id: int, db: Session) -> None:
    """Menghapus perangkat yang sudah diarsipkan secara permanen dari database."""
    device = db.get(Device, device_id)
    if device is None:
        raise NotFoundError("Perangkat tidak ditemukan")
    if device.archived_at is None:
        raise UnprocessableEntityError(
            "Arsipkan perangkat terlebih dahulu sebelum menghapus permanen"
        )
    _ensure_no_active_vms(device, db)
    for link in db.scalars(
        select(NetworkLink).where(
            (NetworkLink.local_device_id == device.id) | (NetworkLink.remote_device_id == device.id)
        )
    ):
        db.delete(link)
    db.delete(device)
    db.commit()


def set_device_maintenance(
    device_id: int,
    payload: DeviceMaintenanceRequest,
    db: Session,
) -> Device:
    """Mengaktifkan atau mengakhiri jendela pemeliharaan berbatas waktu pada perangkat."""
    device = get_device_or_404(device_id, db)
    if payload.duration_minutes is None or payload.duration_minutes == 0:
        device.maintenance_until = None
        device.maintenance_reason = ""
    else:
        device.maintenance_until = utcnow() + timedelta(minutes=payload.duration_minutes)
        device.maintenance_reason = payload.reason.strip()
    db.commit()
    db.refresh(device)
    return device


def replace_device(
    device_id: int, payload: DeviceReplaceRequest, db: Session
) -> DeviceReplaceResponse:
    """Ganti perangkat terpasang dengan perangkat dari stok atau perangkat baru secara atomik."""
    old_device = get_device_or_404(device_id, db)
    if old_device.kind not in PHYSICAL_KINDS:
        raise UnprocessableEntityError("Hanya perangkat fisik atau jaringan yang dapat diganti")

    active_vms = list(
        db.scalars(
            select(Device).where(
                Device.parent_device_id == old_device.id, Device.archived_at.is_(None)
            )
        )
    )
    active_children = list(
        db.scalars(
            select(Device).where(
                Device.uplink_device_id == old_device.id, Device.archived_at.is_(None)
            )
        )
    )

    if payload.replacement_source == "stock":
        if payload.stock_device_id is None:
            raise UnprocessableEntityError("Pilih perangkat pengganti dari daftar stok")
        if payload.stock_device_id == old_device.id:
            raise UnprocessableEntityError("Perangkat tidak dapat digantikan oleh dirinya sendiri")
        replacement = get_device_or_404(payload.stock_device_id, db)
        if replacement.kind not in PHYSICAL_KINDS:
            raise UnprocessableEntityError("Perangkat pengganti harus berupa perangkat fisik")
        if replacement.room_id is not None:
            raise UnprocessableEntityError(
                f"{replacement.name} sudah terpasang di peta dan bukan berstatus stok"
            )
    else:
        if payload.new_device is None:
            raise UnprocessableEntityError("Isi data perangkat pengganti baru")
        if payload.new_device.kind.value not in PHYSICAL_KINDS:
            raise UnprocessableEntityError("Perangkat pengganti harus berupa perangkat fisik")
        new_values = payload.new_device.model_dump(mode="json", exclude={"credential"})
        _resolve_monitoring_target(new_values)
        if payload.new_device.credential is not None and new_values["prometheus_job"] != "none":
            new_values["credential_profile_id"] = save_credential_profile(
                payload.new_device.credential, db
            ).id
        validate_references(new_values, db, is_create=True)
        validate_device_semantics(new_values)
        replacement = Device(**new_values)
        db.add(replacement)
        db.flush()

    if active_vms and replacement.kind != DeviceKind.HYPERVISOR.value:
        raise UnprocessableEntityError(
            f"Server fisik {old_device.name} memiliki {len(active_vms)} VM aktif sehingga "
            "hanya boleh diganti dengan perangkat Server Fisik / Hypervisor."
        )

    # Salin lokasi fisik & denah dari perangkat lama ke perangkat pengganti
    replacement.room_id = old_device.room_id
    replacement.location = old_device.location
    replacement.floorplan_x = old_device.floorplan_x
    replacement.floorplan_y = old_device.floorplan_y
    replacement.physical_group = old_device.physical_group
    replacement.physical_position = old_device.physical_position
    replacement.is_active = True

    # Lepas perangkat lama lebih dulu agar port uplink lamanya bebas dipakai pengganti (jika sama)
    old_device.uplink_type = ""
    old_device.uplink_device_id = None
    old_device.uplink_port_number = None
    if payload.old_device_disposition == "stock":
        old_device.room_id = None
        old_device.location = ""
        old_device.floorplan_x = None
        old_device.floorplan_y = None
        old_device.physical_group = ""
        old_device.physical_position = ""
        old_device.is_active = False
    else:
        old_device.archived_at = datetime.now(UTC)
        old_device.is_active = False
    sync_uplink_network_link(old_device, db)
    db.flush()

    uplink_values = {
        "kind": replacement.kind,
        "room_id": replacement.room_id,
        "port_count": replacement.port_count,
        "uplink_type": payload.uplink_type,
        "uplink_media": payload.uplink_media,
        "uplink_device_id": payload.uplink_device_id,
        "uplink_port_number": payload.uplink_port_number,
    }
    validate_physical_topology_rules(uplink_values, db, replacement, is_create=True)
    replacement.uplink_type = uplink_values["uplink_type"]
    replacement.uplink_media = uplink_values["uplink_media"]
    replacement.uplink_device_id = uplink_values["uplink_device_id"]
    replacement.uplink_port_number = uplink_values["uplink_port_number"]
    sync_uplink_network_link(replacement, db)

    if active_vms:
        for vm in active_vms:
            vm.parent_device_id = replacement.id
            vm.hypervisor_host = replacement.hypervisor_host

    reassigned_children: list[int] = []
    unplugged_children: list[int] = []
    if active_children:
        if payload.downstream_assignments:
            reassigned_children, unplugged_children = _apply_downstream_assignments(
                old_device.id,
                replacement,
                replacement.port_count,
                payload.downstream_assignments,
                db,
            )
        else:
            auto_assignments = [
                DownstreamPortAssignment(
                    child_device_id=child.id,
                    action="connect",
                    port_number=child.uplink_port_number,
                )
                for child in active_children
            ]
            reassigned_children, unplugged_children = _apply_downstream_assignments(
                old_device.id,
                replacement,
                replacement.port_count,
                auto_assignments,
                db,
            )

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError(
            "Label aset sudah digunakan"
        ) from exc
    db.refresh(replacement)
    return DeviceReplaceResponse(
        replacement=DeviceRead.model_validate(replacement),
        old_device_id=old_device.id,
        old_device_disposition=payload.old_device_disposition,
        reassigned_children=reassigned_children,
        unplugged_children=unplugged_children,
    )
