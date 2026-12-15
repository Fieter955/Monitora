from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.exceptions import (
    ConflictError,
    DuplicateDataError,
    NotFoundError,
    UnprocessableEntityError,
)
from models.device import Device
from models.location import Location, LocationKind, MapLayout
from schemas.location import LocationCreate, LocationUpdate, MapElementItem, MapLayoutUpsert

PARENT_KIND = {
    LocationKind.SITE.value: None,
    LocationKind.BUILDING.value: LocationKind.SITE.value,
    LocationKind.FLOOR.value: LocationKind.BUILDING.value,
    LocationKind.ROOM.value: LocationKind.FLOOR.value,
}
SITE_ELEMENT_KINDS = {
    "building",
    "mess",
    "guard_post",
    "rooftop",
    "road",
    "parking",
    "gate",
    "green_zone",
    "label",
    "custom",
}
SITE_BUILDING_ELEMENT_KINDS = {"building", "mess", "guard_post"}
FLOOR_ELEMENT_KINDS = {
    "room",
    "corridor",
    "stairs",
    "door",
    "toilet",
    "rack",
    "partition",
    "wall",
    "label",
    "custom",
}


def get_location_or_404(location_id: int, db: Session) -> Location:
    location = db.get(Location, location_id)
    if location is None:
        raise NotFoundError("Lokasi tidak ditemukan")
    return location


def validate_subtype(kind: str, subtype: str) -> None:
    if not subtype:
        return
    if subtype in {"mess", "guard_post"} and kind != LocationKind.BUILDING.value:
        raise UnprocessableEntityError("Subtype mess/guard_post hanya berlaku untuk lokasi gedung")
    if subtype == "rooftop" and kind != LocationKind.FLOOR.value:
        raise UnprocessableEntityError("Subtype rooftop hanya berlaku untuk lokasi lantai")


def validate_parent(kind: str, parent_id: int | None, db: Session) -> None:
    expected = PARENT_KIND[kind]
    if expected is None:
        if parent_id is not None:
            raise UnprocessableEntityError("Site tidak boleh memiliki induk")
        return
    if parent_id is None:
        raise UnprocessableEntityError(f"{kind} harus memiliki lokasi induk")
    parent = get_location_or_404(parent_id, db)
    if parent.kind != expected:
        raise UnprocessableEntityError(f"Induk {kind} harus berjenis {expected}")


def ensure_default_site(db: Session) -> Location:
    """Pastikan selalu ada satu node akar kompleks agar gedung bisa dibuat tanpa multi-site."""
    site = db.scalar(
        select(Location).where(Location.kind == LocationKind.SITE.value).order_by(Location.id)
    )
    if site is None:
        site = Location(name="Kompleks Utama", kind=LocationKind.SITE.value, sort_order=1)
        db.add(site)
        db.flush()
    return site


def list_locations(db: Session) -> list[Location]:
    return list(
        db.scalars(select(Location).order_by(Location.sort_order, Location.name, Location.id))
    )


def create_location(payload: LocationCreate, db: Session) -> Location:
    data = payload.model_dump(mode="json")
    if payload.kind == LocationKind.BUILDING and data.get("parent_id") is None:
        data["parent_id"] = ensure_default_site(db).id
    validate_subtype(payload.kind.value, data.get("subtype", ""))
    validate_parent(payload.kind.value, data.get("parent_id"), db)
    location = Location(**data)
    db.add(location)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError("Nama lokasi sudah digunakan pada induk ini") from exc
    db.refresh(location)
    return location


def sync_parent_layout_label(
    parent_id: int | None, child_id: int, new_name: str, db: Session
) -> None:
    if parent_id is None:
        return
    layout = db.scalar(select(MapLayout).where(MapLayout.location_id == parent_id))
    if layout is None:
        return
    changed = False
    updated_elements: list[dict] = []
    for el in layout.elements:
        if el.get("location_id") == child_id and el.get("label") != new_name:
            updated_elements.append({**el, "label": new_name})
            changed = True
        else:
            updated_elements.append(el)
    if changed:
        layout.elements = updated_elements


def update_location(location_id: int, payload: LocationUpdate, db: Session) -> Location:
    location = get_location_or_404(location_id, db)
    values = payload.model_dump(exclude_unset=True)
    old_parent_id = location.parent_id
    old_name = location.name
    parent_id = values.get("parent_id", location.parent_id)
    subtype = values.get("subtype", location.subtype)
    validate_subtype(location.kind, subtype)
    validate_parent(location.kind, parent_id, db)
    if parent_id == location.id:
        raise UnprocessableEntityError("Lokasi tidak dapat menjadi induknya sendiri")
    for key, value in values.items():
        setattr(location, key, value)
    if location.parent_id != old_parent_id:
        prune_parent_layout_element(old_parent_id, location.id, db)
    elif location.name != old_name:
        sync_parent_layout_label(location.parent_id, location.id, location.name, db)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError("Nama lokasi sudah digunakan pada induk ini") from exc
    db.refresh(location)
    return location


def prune_parent_layout_element(parent_id: int | None, child_id: int, db: Session) -> None:
    if parent_id is None:
        return
    layout = db.scalar(select(MapLayout).where(MapLayout.location_id == parent_id))
    if layout is None:
        return
    filtered = [el for el in layout.elements if el.get("location_id") != child_id]
    if len(filtered) != len(layout.elements):
        layout.elements = filtered


def _collect_subtree_ids(root_id: int, db: Session) -> list[int]:
    collected = [root_id]
    frontier = [root_id]
    while frontier:
        children = list(
            db.scalars(select(Location.id).where(Location.parent_id.in_(frontier)))
        )
        if not children:
            break
        collected.extend(children)
        frontier = children
    return collected


def delete_location(location_id: int, db: Session, *, cascade: bool = False) -> None:
    location = get_location_or_404(location_id, db)
    if cascade:
        subtree_ids = _collect_subtree_ids(location.id, db)
        if db.scalar(select(Device.id).where(Device.room_id.in_(subtree_ids)).limit(1)):
            raise ConflictError(
                "Masih ada perangkat di lantai atau ruangan ini. Pindahkan perangkat terlebih dahulu"
            )
    else:
        has_devices = db.scalar(select(Device.id).where(Device.room_id == location.id).limit(1))
        has_children = db.scalar(select(Location.id).where(Location.parent_id == location.id).limit(1))
        if has_devices or has_children:
            raise ConflictError("Pindahkan perangkat dan hapus lokasi turunannya terlebih dahulu")
    prune_parent_layout_element(location.parent_id, location.id, db)
    db.delete(location)
    db.commit()


def list_map_layouts(db: Session) -> list[MapLayout]:
    return list(db.scalars(select(MapLayout).order_by(MapLayout.location_id)))


def _validate_layout_elements(
    parent: Location, elements: list[MapElementItem], db: Session
) -> dict[int, Location]:
    is_site = parent.kind == LocationKind.SITE.value
    allowed_kinds = SITE_ELEMENT_KINDS if is_site else FLOOR_ELEMENT_KINDS
    seen_ids: set[str] = set()
    bound_ids: list[int] = []
    element_by_loc_id: dict[int, MapElementItem] = {}
    for element in elements:
        if element.id in seen_ids:
            raise UnprocessableEntityError(f"ID elemen peta duplikat: {element.id}")
        seen_ids.add(element.id)
        if element.kind.value not in allowed_kinds:
            raise UnprocessableEntityError(
                f"Elemen {element.kind.value} tidak diizinkan pada peta {parent.kind}"
            )
        if element.location_id is not None:
            if is_site:
                if element.kind.value not in (
                    SITE_BUILDING_ELEMENT_KINDS | {"rooftop"}
                ):
                    raise UnprocessableEntityError(
                        "Hanya elemen gedung, mess, pos satpam, atau dak beton "
                        "yang dapat terikat ke lokasi"
                    )
            elif element.kind.value != LocationKind.ROOM.value:
                raise UnprocessableEntityError("Hanya elemen room yang dapat terikat ke lokasi")
            if element.location_id in bound_ids:
                raise UnprocessableEntityError(
                    "Satu lokasi tidak boleh muncul lebih dari satu kali"
                )
            bound_ids.append(element.location_id)
            element_by_loc_id[element.location_id] = element

    bound_locations: dict[int, Location] = {}
    if bound_ids:
        rows = list(db.scalars(select(Location).where(Location.id.in_(bound_ids))))
        bound_locations = {row.id: row for row in rows}
        building_ids = (
            set(
                db.scalars(
                    select(Location.id).where(
                        Location.parent_id == parent.id,
                        Location.kind == LocationKind.BUILDING.value,
                    )
                )
            )
            if is_site
            else set()
        )
        for loc_id in bound_ids:
            target = bound_locations.get(loc_id)
            el = element_by_loc_id[loc_id]
            if target is None:
                raise UnprocessableEntityError(
                    "Elemen lokasi merujuk ke lokasi yang tidak ditemukan"
                )
            if is_site:
                if el.kind.value == "rooftop":
                    if (
                        target.kind != LocationKind.FLOOR.value
                        or target.subtype != "rooftop"
                        or target.parent_id not in building_ids
                    ):
                        raise UnprocessableEntityError(
                            "Elemen dak beton harus merujuk ke lantai rooftop "
                            "dari gedung di situs ini"
                        )
                else:
                    if target.parent_id != parent.id or target.kind != LocationKind.BUILDING.value:
                        raise UnprocessableEntityError(
                            "Elemen lokasi harus merujuk langsung ke gedung di situs ini"
                        )
            else:
                if target.parent_id != parent.id or target.kind != LocationKind.ROOM.value:
                    raise UnprocessableEntityError(
                        "Elemen lokasi harus merujuk langsung ke ruang di lantai ini"
                    )
    return bound_locations


def upsert_map_layout(location_id: int, payload: MapLayoutUpsert, db: Session) -> MapLayout:
    parent = get_location_or_404(location_id, db)
    if parent.kind not in {LocationKind.SITE.value, LocationKind.FLOOR.value}:
        raise UnprocessableEntityError(
            "Desain peta hanya dapat disimpan pada Site Plan atau Lantai"
        )
    bound_locations = _validate_layout_elements(parent, payload.elements, db)
    if parent.kind == LocationKind.SITE.value:
        for element in payload.elements:
            if element.location_id is not None and element.location_id in bound_locations:
                target_loc = bound_locations[element.location_id]
                if target_loc.kind == LocationKind.BUILDING.value:
                    target_loc.map_x = round(element.x + element.width / 2, 2)
                    target_loc.map_y = round(element.y + element.height / 2, 2)

    layout = db.scalar(select(MapLayout).where(MapLayout.location_id == location_id))
    if layout is None:
        layout = MapLayout(location_id=location_id)
        db.add(layout)
    layout.canvas_width = payload.canvas_width
    layout.canvas_height = payload.canvas_height
    layout.grid_size = payload.grid_size
    layout.elements = [item.model_dump(mode="json") for item in payload.elements]
    db.commit()
    db.refresh(layout)
    return layout


def delete_map_layout(location_id: int, db: Session) -> None:
    get_location_or_404(location_id, db)
    layout = db.scalar(select(MapLayout).where(MapLayout.location_id == location_id))
    if layout is None:
        raise NotFoundError("Desain peta untuk lokasi ini belum tersedia")
    db.delete(layout)
    db.commit()


def get_location_devices(location_id: int, db: Session) -> list[dict]:
    get_location_or_404(location_id, db)
    devices = list(
        db.scalars(
            select(Device)
            .where(Device.room_id == location_id, Device.archived_at.is_(None))
            .order_by(Device.name)
        )
    )
    return [
        {
            "id": device.id,
            "name": device.name,
            "kind": device.kind,
            "address": device.address,
            "floorplan_x": device.floorplan_x,
            "floorplan_y": device.floorplan_y,
            "monitoring_level": device.monitoring_level,
        }
        for device in devices
    ]
