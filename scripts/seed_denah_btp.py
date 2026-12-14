"""Seeding idempoten struktur lokasi, 5 denah PNG, dan posisi awal perangkat BTP."""

from pathlib import Path
import sys

from sqlalchemy import select

from db.session import SessionLocal
from models.device import Device
from models.location import Location, LocationKind
from schemas.location import LocationCreate, LocationUpdate
from services.location import create_location, update_location, upload_floorplan


def ensure_location(
    db,
    *,
    name: str,
    kind: LocationKind,
    parent_id: int | None = None,
    sort_order: int = 0,
    address: str = "",
    map_x: float | None = None,
    map_y: float | None = None,
) -> Location:
    """Mengambil lokasi yang sudah ada atau membuatnya baru secara idempoten."""
    existing = db.scalar(
        select(Location).where(Location.parent_id == parent_id, Location.name == name)
    )
    if existing is not None:
        if (map_x is not None and existing.map_x is None) or (
            map_y is not None and existing.map_y is None
        ):
            existing = update_location(
                existing.id,
                LocationUpdate(
                    map_x=existing.map_x if existing.map_x is not None else map_x,
                    map_y=existing.map_y if existing.map_y is not None else map_y,
                ),
                db,
            )
        return existing
    return create_location(
        LocationCreate(
            name=name,
            kind=kind,
            parent_id=parent_id,
            sort_order=sort_order,
            address=address,
            map_x=map_x,
            map_y=map_y,
        ),
        db,
    )


def apply_png(db, location_id: int, png_path: Path) -> None:
    """Mengunggah berkas PNG ke lokasi target melalui service resmi Monitora."""
    content = png_path.read_bytes()
    upload_floorplan(location_id, png_path.name, "image/png", content, db)


def main(denah_dir: Path) -> None:
    with SessionLocal() as db:
        site = ensure_location(
            db,
            name="Balai Teknik Pantai",
            kind=LocationKind.SITE,
            address="Balai Teknik Pantai, Yogyakarta",
        )
        apply_png(db, site.id, denah_dir / "01-site-plan-balai-teknik-pantai.png")

        kantor = ensure_location(
            db,
            name="Gedung Kantor Balai Teknik Pantai",
            kind=LocationKind.BUILDING,
            parent_id=site.id,
            sort_order=1,
            map_x=47.25,
            map_y=36.5,
        )
        kantor_lt1 = ensure_location(
            db,
            name="Lantai 1",
            kind=LocationKind.FLOOR,
            parent_id=kantor.id,
            sort_order=1,
        )
        apply_png(db, kantor_lt1.id, denah_dir / "02-gedung-kantor-lantai-1.png")

        for idx, room_name in enumerate(
            [
                "Area Lobby / Depan",
                "Lab 1",
                "Lab 2",
                "Lab 3",
                "Lab 4",
                "Ruang Baca Barat",
                "Ruang Baca Timur",
                "Ruang Main Anak-Anak",
                "Area Belakang",
            ],
            start=1,
        ):
            ensure_location(
                db,
                name=room_name,
                kind=LocationKind.ROOM,
                parent_id=kantor_lt1.id,
                sort_order=idx,
            )

        kantor_lt2 = ensure_location(
            db,
            name="Lantai 2",
            kind=LocationKind.FLOOR,
            parent_id=kantor.id,
            sort_order=2,
        )
        apply_png(db, kantor_lt2.id, denah_dir / "03-gedung-kantor-lantai-2.png")

        kantor_lt2_rooms: dict[str, Location] = {}
        for idx, room_name in enumerate(
            [
                "Ruang Server",
                "Lingkungan Divisi Teknis",
                "Lingkungan Divisi Admin",
                "Ruang Rapat",
                "Pantry",
                "Musola",
            ],
            start=1,
        ):
            kantor_lt2_rooms[room_name] = ensure_location(
                db,
                name=room_name,
                kind=LocationKind.ROOM,
                parent_id=kantor_lt2.id,
                sort_order=idx,
            )

        dormi = ensure_location(
            db,
            name="Gedung Dormi",
            kind=LocationKind.BUILDING,
            parent_id=site.id,
            sort_order=2,
            map_x=73.25,
            map_y=31.9,
        )
        for floor_order, (floor_name, filename) in enumerate(
            [
                ("Lantai 1", "04-gedung-dormi-lantai-1.png"),
                ("Lantai 2", "05-gedung-dormi-lantai-2.png"),
            ],
            start=1,
        ):
            floor = ensure_location(
                db,
                name=floor_name,
                kind=LocationKind.FLOOR,
                parent_id=dormi.id,
                sort_order=floor_order,
            )
            apply_png(db, floor.id, denah_dir / filename)
            for idx, room_name in enumerate(
                ["Zona Pemancar 1 (Utara)", "Zona Pemancar 2 (Selatan)"],
                start=1,
            ):
                ensure_location(
                    db,
                    name=room_name,
                    kind=LocationKind.ROOM,
                    parent_id=floor.id,
                    sort_order=idx,
                )

        # Tempatkan perangkat yang belum punya room_id sebagai estimasi awal
        device_placements = {
            "Switch RG-ES05": (
                kantor_lt2_rooms["Ruang Server"].id,
                11.3,
                26.0,
                "Gedung Kantor / Lantai 2 / Ruang Server",
            ),
            "Server Monitora (Docker VM)": (
                kantor_lt2_rooms["Ruang Server"].id,
                11.3,
                36.5,
                "Gedung Kantor / Lantai 2 / Ruang Server",
            ),
            "Router RG-EW1200": (
                kantor_lt2_rooms["Lingkungan Divisi Teknis"].id,
                32.1,
                37.0,
                "Gedung Kantor / Lantai 2 / Lingkungan Divisi Teknis",
            ),
            "Ubuntu": (
                kantor_lt2_rooms["Lingkungan Divisi Teknis"].id,
                32.1,
                66.0,
                "Gedung Kantor / Lantai 2 / Lingkungan Divisi Teknis",
            ),
        }

        updated_devices: list[str] = []
        for name, (room_id, x, y, loc_label) in device_placements.items():
            device = db.scalar(
                select(Device).where(Device.name == name, Device.archived_at.is_(None))
            )
            if device is not None and device.room_id is None:
                device.room_id = room_id
                device.floorplan_x = x
                device.floorplan_y = y
                if not device.location:
                    device.location = loc_label
                updated_devices.append(name)

        db.commit()
        print(f"Seed selesai. Perangkat ditempatkan awal: {updated_devices}")


if __name__ == "__main__":
    target_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("docs/assets/denah")
    main(target_dir)
