from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.exceptions import DuplicateDataError, UnprocessableEntityError
from models.device import Device
from models.location import Location, LocationKind
from schemas.location import (
    RoomMergeRequest,
    RoomMergeResponse,
    RoomSplitRequest,
    RoomSplitResponse,
)
from services.location import (
    get_location_or_404,
    prune_parent_layout_element,
    sync_parent_layout_label,
)


def _require_room(location_id: int, db: Session, label: str = "Lokasi") -> Location:
    """Memastikan lokasi ada dan berjenis room."""
    location = get_location_or_404(location_id, db)
    if location.kind != LocationKind.ROOM.value:
        raise UnprocessableEntityError(f"{label} harus berjenis ruangan (room)")
    return location


def _move_devices_to_room(
    devices: list[Device], target_room_id: int, target_room_name: str
) -> int:
    """Memindahkan daftar perangkat ke ruangan tujuan dan menyinkronkan label lokasinya."""
    for device in devices:
        device.room_id = target_room_id
        device.location = target_room_name
    return len(devices)


def split_room(
    room_id: int, payload: RoomSplitRequest, db: Session
) -> RoomSplitResponse:
    """Memecah satu ruangan menjadi dua dan memindahkan perangkat terpilih secara atomik.

    Args:
        room_id: ID ruangan asal yang disekat.
        payload: Nama ruangan baru, opsional nama baru ruangan asal, dan ID perangkat pindah.
        db: Sesi database SQLAlchemy.

    Returns:
        RoomSplitResponse berisi ruangan asal, ruangan baru, dan jumlah perangkat dipindah.

    Raises:
        NotFoundError: Bila ruangan asal tidak ditemukan.
        UnprocessableEntityError: Bila lokasi bukan ruangan atau perangkat bukan dari ruangan asal.
        DuplicateDataError: Bila nama ruangan sudah digunakan di lantai yang sama.
    """
    room = _require_room(room_id, db, "Ruangan yang disekat")
    new_name = payload.new_room_name.strip()
    if not new_name:
        raise UnprocessableEntityError("Nama ruangan baru tidak boleh kosong")

    rename_target = (
        payload.rename_original.strip() if payload.rename_original is not None else None
    )
    if rename_target == "":
        raise UnprocessableEntityError("Nama ruangan asal tidak boleh kosong")

    move_ids = list(dict.fromkeys(payload.move_device_ids))
    devices_to_move: list[Device] = []
    if move_ids:
        devices_to_move = list(
            db.scalars(select(Device).where(Device.id.in_(move_ids)))
        )
        if len(devices_to_move) != len(move_ids):
            raise UnprocessableEntityError("Sebagian perangkat tidak ditemukan")
        if any(device.room_id != room.id for device in devices_to_move):
            raise UnprocessableEntityError(
                "Hanya perangkat di dalam ruangan asal yang dapat dipindahkan"
            )

    if rename_target and rename_target != room.name:
        room.name = rename_target
        sync_parent_layout_label(room.parent_id, room.id, rename_target, db)
        staying_devices = list(
            db.scalars(
                select(Device).where(
                    Device.room_id == room.id,
                    ~Device.id.in_(move_ids) if move_ids else True,
                )
            )
        )
        for dev in staying_devices:
            dev.location = rename_target

    new_room = Location(
        name=new_name,
        kind=LocationKind.ROOM.value,
        parent_id=room.parent_id,
        sort_order=room.sort_order + 1,
    )
    db.add(new_room)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError(
            "Nama ruangan sudah digunakan pada lantai ini"
        ) from exc

    moved_count = _move_devices_to_room(devices_to_move, new_room.id, new_room.name)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError(
            "Nama ruangan sudah digunakan pada lantai ini"
        ) from exc

    db.refresh(room)
    db.refresh(new_room)
    return RoomSplitResponse(
        original_room=room,
        new_room=new_room,
        moved_device_count=moved_count,
    )


def merge_rooms(
    target_room_id: int, payload: RoomMergeRequest, db: Session
) -> RoomMergeResponse:
    """Menggabungkan dua ruangan di lantai yang sama beserta seluruh perangkatnya.

    Args:
        target_room_id: ID ruangan utama yang dipertahankan.
        payload: ID ruangan kedua yang dilebur dan opsional nama gabungan baru.
        db: Sesi database SQLAlchemy.

    Returns:
        RoomMergeResponse berisi ruangan hasil gabungan, ID ruangan terhapus, dan jumlah perangkat.

    Raises:
        NotFoundError: Bila salah satu ruangan tidak ditemukan.
        UnprocessableEntityError: Bila lokasi bukan ruangan, sama, atau beda lantai.
        DuplicateDataError: Bila nama gabungan bentrok dengan ruangan lain di lantai yang sama.
    """
    if target_room_id == payload.source_room_id:
        raise UnprocessableEntityError(
            "Pilih dua ruangan yang berbeda untuk digabungkan"
        )

    target = _require_room(target_room_id, db, "Ruangan utama")
    source = _require_room(payload.source_room_id, db, "Ruangan yang digabung")
    if target.parent_id != source.parent_id:
        raise UnprocessableEntityError(
            "Hanya ruangan pada lantai yang sama yang dapat digabungkan"
        )

    merged_name = (
        payload.merged_name.strip() if payload.merged_name is not None else target.name
    )
    if not merged_name:
        raise UnprocessableEntityError("Nama ruangan gabungan tidak boleh kosong")

    source_devices = list(db.scalars(select(Device).where(Device.room_id == source.id)))
    moved_count = _move_devices_to_room(source_devices, target.id, merged_name)

    prune_parent_layout_element(source.parent_id, source.id, db)
    source_id = source.id
    db.delete(source)
    db.flush()

    if merged_name != target.name:
        target.name = merged_name
        sync_parent_layout_label(target.parent_id, target.id, merged_name, db)
        target_devices = list(
            db.scalars(select(Device).where(Device.room_id == target.id))
        )
        for dev in target_devices:
            dev.location = merged_name

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError(
            "Nama ruangan sudah digunakan pada lantai ini"
        ) from exc

    db.refresh(target)
    return RoomMergeResponse(
        merged_room=target,
        removed_room_id=source_id,
        moved_device_count=moved_count,
    )
