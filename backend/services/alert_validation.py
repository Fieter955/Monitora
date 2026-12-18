from sqlalchemy import select
from sqlalchemy.orm import Session

from core.exceptions import NotFoundError, UnprocessableEntityError
from models.alert_validation import AlertValidation
from models.device import Device
from models.network import NetworkPort, PortExpectation, PortExpectationMode
from models.user import User
from schemas.monitoring import AlertRead, AlertValidateRequest
from services.device import sync_uplink_network_link
from services.network_sync import port_to_read

HUMAN_VALIDATED_ALERT_CODES = frozenset(
    {
        "PerangkatAsingTerdeteksi",
        "PerangkatTidakTerhubung",
        "PortWajibTerputus",
        "ServiceWindowsBerhenti",
    }
)


def requires_human_validation(alert_code: str) -> bool:
    """Menentukan apakah kode alert memerlukan validasi manusia di aplikasi."""
    return alert_code in HUMAN_VALIDATED_ALERT_CODES


def is_alert_validated(item: AlertRead, validations: list[AlertValidation]) -> bool:
    """Mengecek apakah alert aktif cocok dengan catatan validasi wajar yang masih berlaku."""
    for validation in validations:
        if not validation.is_active:
            continue
        if validation.alert_code != item.alert_code:
            continue
        if validation.device_id is not None and item.device_id is not None:
            if validation.device_id != item.device_id:
                continue
        elif validation.instance and validation.instance != item.instance:
            continue
        if validation.match_summary and validation.match_summary != item.summary:
            continue
        return True
    return False


def list_alert_validations(
    db: Session, *, active_only: bool = True
) -> list[AlertValidation]:
    """Mengambil daftar catatan validasi alert yang pernah dilakukan admin."""
    query = select(AlertValidation).order_by(AlertValidation.validated_at.desc())
    if active_only:
        query = query.where(AlertValidation.is_active.is_(True))
    return list(db.scalars(query))


def _update_device_ports_for_validation(
    db: Session,
    device: Device,
    *,
    target_condition: str,
    new_mode: PortExpectationMode,
) -> None:
    ports = list(db.scalars(select(NetworkPort).where(NetworkPort.device_id == device.id)))
    expectations = {
        exp.port_id: exp
        for exp in db.scalars(
            select(PortExpectation).where(
                PortExpectation.port_id.in_([port.id for port in ports])
            )
        )
    } if ports else {}

    for port in ports:
        exp = expectations.get(port.id)
        port_read = port_to_read(port, exp)
        if port_read.condition != target_condition:
            continue
        if exp is None:
            exp = PortExpectation(port_id=port.id)
            db.add(exp)
        exp.mode = new_mode.value
        exp.consecutive_mismatches = 0


def validate_alert(
    db: Session,
    payload: AlertValidateRequest,
    *,
    user: User,
) -> AlertValidation:
    """Memvalidasi kondisi alert sebagai wajar atau memperbarui baseline perangkat/port."""
    if payload.alert_code not in HUMAN_VALIDATED_ALERT_CODES:
        raise UnprocessableEntityError(
            "Jenis alert ini tidak menggunakan alur validasi wajar."
        )

    device = db.get(Device, payload.device_id) if payload.device_id is not None else None
    if payload.action in {"set_ports_required", "set_ports_spare", "move_to_stock"}:
        if device is None:
            raise NotFoundError("Perangkat target tidak ditemukan untuk aksi ini.")

        if payload.action == "set_ports_required":
            _update_device_ports_for_validation(
                db,
                device,
                target_condition="unexpected_active",
                new_mode=PortExpectationMode.REQUIRED,
            )
        elif payload.action == "set_ports_spare":
            _update_device_ports_for_validation(
                db,
                device,
                target_condition="disconnected",
                new_mode=PortExpectationMode.SPARE,
            )
        elif payload.action == "move_to_stock":
            device.room_id = None
            device.floorplan_x = None
            device.floorplan_y = None
            device.location = ""
            device.is_active = False
            device.uplink_type = ""
            device.uplink_device_id = None
            device.uplink_port_number = None
            sync_uplink_network_link(device, db)
            for child in db.scalars(
                select(Device).where(
                    Device.uplink_device_id == device.id, Device.archived_at.is_(None)
                )
            ):
                child.uplink_type = ""
                child.uplink_device_id = None
                child.uplink_port_number = None
                sync_uplink_network_link(child, db)

    match_summary = (
        payload.summary
        if payload.alert_code == "ServiceWindowsBerhenti"
        or payload.action in {"set_ports_required", "set_ports_spare"}
        else ""
    )

    validation = AlertValidation(
        alert_code=payload.alert_code,
        instance=payload.instance,
        device_id=device.id if device is not None else payload.device_id,
        device_name=device.name if device is not None else "",
        match_summary=match_summary,
        action_taken=payload.action,
        reason=payload.reason or "Divalidasi wajar oleh operator",
        validated_by_id=user.id,
        validated_by_username=user.username,
        is_active=True,
    )
    db.add(validation)
    db.commit()
    db.refresh(validation)
    return validation


def revoke_alert_validation(db: Session, validation_id: int) -> None:
    """Mencabut status validasi wajar agar alert kembali dipantau di halaman Alert."""
    validation = db.get(AlertValidation, validation_id)
    if validation is None:
        raise NotFoundError("Catatan validasi alert tidak ditemukan")
    validation.is_active = False
    db.commit()
