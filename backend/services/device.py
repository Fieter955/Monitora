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
from schemas.credential import CredentialSecret
from schemas.device import BulkPlacementUpdate, DeviceCreate, DeviceRead, DeviceUpdate
from services.network_sync import clear_legacy_observation
from services.probes import normalize_exporter_target

EXPORTER_DEFAULT_PORTS = {
    (DeviceKind.LINUX_SERVER.value, "node"): 9100,
    (DeviceKind.WINDOWS_SERVER.value, "windows"): 9182,
}

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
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
    if room is None or room.kind != LocationKind.ROOM.value:
        raise UnprocessableEntityError("Lokasi penempatan harus berupa ruang")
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


def validate_references(values: dict, db: Session) -> None:
    room_id = values.get("room_id")
    if room_id is not None:
        room = db.get(Location, room_id)
        if room is None or room.kind != LocationKind.ROOM.value:
            raise UnprocessableEntityError("Lokasi perangkat harus berupa ruang")
    profile_id = values.get("credential_profile_id")
    if profile_id is not None and db.get(CredentialProfile, profile_id) is None:
        raise UnprocessableEntityError("Profil kredensial tidak ditemukan")


def validate_device_semantics(values: dict, current: Device | None = None) -> None:
    kind = values.get("kind", current.kind if current else None)
    stream_url = values.get("stream_url", current.stream_url if current else "")
    if kind == "cctv" and not stream_url:
        raise UnprocessableEntityError("CCTV memerlukan URL stream RTSP")


def normalize_device_exporter_target(target: str, kind: str, job: str) -> str:
    """Tambahkan port default exporter untuk server Linux/Windows jika belum ada."""
    default_port = EXPORTER_DEFAULT_PORTS.get((kind, job))
    if default_port is None:
        return target
    return normalize_exporter_target(target, default_port) or target


def create_device(payload: DeviceCreate, db: Session) -> Device:
    values = payload.model_dump(mode="json", exclude={"credential"})
    values["prometheus_target"] = normalize_device_exporter_target(
        values["prometheus_target"], values["kind"], values["prometheus_job"]
    )
    if payload.credential is not None:
        values["credential_profile_id"] = save_credential_profile(payload.credential, db).id
    validate_references(values, db)
    validate_device_semantics(values)
    device = Device(**values)
    db.add(device)
    try:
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
    validate_references(values, db)
    validate_device_semantics(values, device)
    if (
        values.get("prometheus_job") == "icmp"
        and device.prometheus_job != "icmp"
    ):
        values["credential_profile_id"] = None
        clear_legacy_observation(db, device.id, source="librenms")
    if "prometheus_target" in values:
        values["prometheus_target"] = normalize_device_exporter_target(
            values["prometheus_target"],
            values.get("kind", device.kind),
            values.get("prometheus_job", device.prometheus_job),
        )
    for key, value in values.items():
        setattr(device, key, value)
    try:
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
    db.commit()
