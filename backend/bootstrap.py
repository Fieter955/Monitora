from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.config import settings
from core.security import hash_password
from db.session import SessionLocal
from models.device import Device, DeviceKind, NetworkRole
from models.location import Location, LocationKind, MapLayout
from models.network import NetworkLink
from models.user import User, UserRole, utcnow
from services.alert_playbook import ensure_default_playbooks

DEMO_DEVICE_SPECS = (
    {
        "name": "Router Utama",
        "kind": DeviceKind.ROUTER.value,
        "model_name": "MikroTik RB750Gr3",
        "address": "192.168.1.1",
        "location": "Ruang Server",
        "prometheus_job": "icmp",
        "prometheus_target": "192.168.1.1",
        "network_role": NetworkRole.GATEWAY.value,
        "asset_tag": "RT-RS-01",
        "physical_group": "Rack 01",
        "port_count": 5,
        "uplink_type": "isp",
        "notes": "Gateway LAN contoh. Tambahkan kredensial SNMP untuk discovery port dan LLDP/CDP.",
    },
    {
        "name": "Hub Utama",
        "kind": DeviceKind.HUB.value,
        "model_name": "Switch Unmanaged 8-Port",
        "address": "Tidak ada IP (unmanaged)",
        "location": "Ruang Server",
        "prometheus_job": "none",
        "prometheus_target": "not-monitored",
        "monitoring_level": "limited",
        "network_role": NetworkRole.DISTRIBUTION.value,
        "asset_tag": "HB-RS-01",
        "physical_group": "Rack 01",
        "port_count": 8,
        "uplink_type": "device",
        "uplink_parent_name": "Router Utama",
        "uplink_port_number": 1,
        "notes": "Hub unmanaged tidak memiliki alamat IP dan tidak dapat melaporkan kondisi port.",
    },
    {
        "name": "Server Fisik Utama",
        "kind": DeviceKind.HYPERVISOR.value,
        "model_name": "Dell PowerEdge R740",
        "hypervisor_host": "",
        "address": "Tidak dimonitor",
        "location": "Ruang Server",
        "prometheus_job": "none",
        "prometheus_target": "not-monitored",
        "monitoring_level": "limited",
        "network_role": NetworkRole.ENDPOINT.value,
        "asset_tag": "HV-RS-01",
        "physical_group": "Rack 01",
        "uplink_type": "device",
        "uplink_parent_name": "Hub Utama",
        "uplink_port_number": 1,
        "notes": "Server fisik penampung VM layanan.",
    },
    {
        "name": "Access Point",
        "kind": DeviceKind.ACCESS_POINT.value,
        "model_name": "TP-Link EAP225",
        "address": "192.168.1.2",
        "location": "Ruang Server",
        "prometheus_job": "icmp",
        "prometheus_target": "192.168.1.2",
        "network_role": NetworkRole.ACCESS.value,
        "asset_tag": "AP-RS-01",
        "port_count": 1,
        "uplink_type": "device",
        "uplink_parent_name": "Hub Utama",
        "uplink_port_number": 2,
        "notes": "Alamat manajemen access point contoh. Tambahkan kredensial SNMP bila tersedia.",
    },
    {
        "name": "Server Monitoring",
        "kind": DeviceKind.LINUX_SERVER.value,
        "address": "192.168.1.10",
        "location": "Ruang Server",
        "prometheus_job": "node",
        "prometheus_target": "node-exporter:9100",
        "network_role": NetworkRole.ENDPOINT.value,
        "asset_tag": "SRV-RS-01",
        "physical_group": "Rack 01",
        "hypervisor_host": "",
        "parent_name": "Server Fisik Utama",
        "notes": "Komputer 1 sebagai server monitoring. Jalankan node_exporter pada komputer ini.",
    },
    {
        "name": "Komputer 2",
        "kind": DeviceKind.OTHER.value,
        "model_name": "PC Workstation",
        "address": "192.168.1.20",
        "location": "Ruang Kerja",
        "prometheus_job": "icmp",
        "prometheus_target": "192.168.1.20",
        "network_role": NetworkRole.ENDPOINT.value,
        "asset_tag": "PC-RK-02",
        "uplink_type": "device",
        "uplink_parent_name": "Hub Utama",
        "uplink_port_number": 3,
        "notes": "Komputer client contoh yang diperiksa melalui ICMP dari server monitoring.",
    },
)

DEMO_LINKS = (
    ("Router Utama", "Hub Utama"),
    ("Hub Utama", "Server Monitoring"),
    ("Hub Utama", "Komputer 2"),
    ("Hub Utama", "Access Point"),
)


def demo_link_key(local_name: str, remote_name: str) -> str:
    return f"demo:{local_name.lower().replace(' ', '-')}-{remote_name.lower().replace(' ', '-')}"


def _ensure_demo_locations(db: Session) -> dict[str, Location]:
    if db.scalar(select(func.count()).select_from(Location)) > 0:
        return {
            loc.name: loc
            for loc in db.scalars(select(Location).where(Location.kind == LocationKind.ROOM.value))
        }

    site = Location(
        name="Kompleks Balai Teknik Pantai",
        kind=LocationKind.SITE.value,
        sort_order=1,
    )
    db.add(site)
    db.flush()

    building = Location(
        name="Gedung Utama",
        kind=LocationKind.BUILDING.value,
        parent_id=site.id,
        sort_order=1,
        map_x=44.0,
        map_y=48.0,
    )
    db.add(building)
    db.flush()

    floor = Location(
        name="Lantai 1",
        kind=LocationKind.FLOOR.value,
        parent_id=building.id,
        sort_order=1,
    )
    db.add(floor)
    db.flush()

    server_room = Location(
        name="Ruang Server",
        kind=LocationKind.ROOM.value,
        parent_id=floor.id,
        sort_order=1,
    )
    work_room = Location(
        name="Ruang Kerja",
        kind=LocationKind.ROOM.value,
        parent_id=floor.id,
        sort_order=2,
    )
    db.add_all([server_room, work_room])
    db.flush()

    db.add_all(
        [
            MapLayout(
                location_id=site.id,
                canvas_width=1600,
                canvas_height=1000,
                grid_size=2,
                elements=[
                    {
                        "id": "demo-road-1",
                        "kind": "road",
                        "label": "Jalan Akses Utama",
                        "category": "default",
                        "shape": "rect",
                        "location_id": None,
                        "x": 6,
                        "y": 76,
                        "width": 88,
                        "height": 12,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-gate-1",
                        "kind": "gate",
                        "label": "Gerbang Utama",
                        "category": "default",
                        "shape": "rect",
                        "location_id": None,
                        "x": 6,
                        "y": 74,
                        "width": 10,
                        "height": 16,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-park-1",
                        "kind": "parking",
                        "label": "Area Parkir",
                        "category": "default",
                        "shape": "rect",
                        "location_id": None,
                        "x": 64,
                        "y": 24,
                        "width": 26,
                        "height": 42,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-bld-1",
                        "kind": "building",
                        "label": building.name,
                        "category": "office",
                        "shape": "l_bottom_right",
                        "location_id": building.id,
                        "x": 20,
                        "y": 22,
                        "width": 38,
                        "height": 44,
                        "rotation": 0,
                    },
                ],
            ),
            MapLayout(
                location_id=floor.id,
                canvas_width=1600,
                canvas_height=1000,
                grid_size=2,
                elements=[
                    {
                        "id": "demo-corridor-1",
                        "kind": "corridor",
                        "label": "Koridor Utama",
                        "category": "default",
                        "shape": "rect",
                        "location_id": None,
                        "x": 6,
                        "y": 54,
                        "width": 88,
                        "height": 16,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-room-server",
                        "kind": "room",
                        "label": server_room.name,
                        "category": "server",
                        "shape": "rect",
                        "location_id": server_room.id,
                        "x": 6,
                        "y": 10,
                        "width": 36,
                        "height": 42,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-room-work",
                        "kind": "room",
                        "label": work_room.name,
                        "category": "office",
                        "shape": "rect",
                        "location_id": work_room.id,
                        "x": 44,
                        "y": 10,
                        "width": 50,
                        "height": 42,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-rack-01",
                        "kind": "rack",
                        "label": "Rack 01",
                        "category": "server",
                        "shape": "rect",
                        "location_id": None,
                        "x": 12,
                        "y": 24,
                        "width": 10,
                        "height": 14,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-stairs-1",
                        "kind": "stairs",
                        "label": "Tangga",
                        "category": "default",
                        "shape": "rect",
                        "location_id": None,
                        "x": 6,
                        "y": 72,
                        "width": 16,
                        "height": 18,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-toilet-1",
                        "kind": "toilet",
                        "label": "Toilet",
                        "category": "public",
                        "shape": "rect",
                        "location_id": None,
                        "x": 24,
                        "y": 72,
                        "width": 18,
                        "height": 18,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-door-1",
                        "kind": "door",
                        "label": "Pintu Server",
                        "category": "default",
                        "shape": "rect",
                        "location_id": None,
                        "x": 30,
                        "y": 50,
                        "width": 6,
                        "height": 6,
                        "rotation": 0,
                    },
                    {
                        "id": "demo-door-2",
                        "kind": "door",
                        "label": "Pintu Kerja",
                        "category": "default",
                        "shape": "rect",
                        "location_id": None,
                        "x": 54,
                        "y": 50,
                        "width": 6,
                        "height": 6,
                        "rotation": 0,
                    },
                ],
            ),
        ]
    )
    return {server_room.name: server_room, work_room.name: work_room}


def seed_demo_network(db: Session, *, upgrade_legacy_server: bool = False) -> None:
    rooms_by_name = _ensure_demo_locations(db)
    existing_devices = {device.name: device for device in db.scalars(select(Device))}
    devices: dict[str, Device] = {}
    for raw_spec in DEMO_DEVICE_SPECS:
        spec = {
            k: v
            for k, v in raw_spec.items()
            if k not in {"uplink_parent_name", "parent_name"}
        }
        device = existing_devices.get(spec["name"])
        target_room = rooms_by_name.get(spec["location"])
        if device is None:
            device = Device(
                **spec,
                room_id=target_room.id if target_room is not None else None,
            )
            db.add(device)
        elif (
            upgrade_legacy_server
            and device.name == "Server Monitoring"
            and device.address == "Host Linux"
        ):
            for key, value in spec.items():
                setattr(device, key, value)
            if device.room_id is None and target_room is not None:
                device.room_id = target_room.id
        elif device.room_id is None and target_room is not None:
            device.room_id = target_room.id
        devices[device.name] = device
    db.flush()

    for raw_spec in DEMO_DEVICE_SPECS:
        device = devices[raw_spec["name"]]
        if "uplink_parent_name" in raw_spec and device.uplink_device_id is None:
            parent_dev = devices.get(raw_spec["uplink_parent_name"])
            if parent_dev is not None:
                device.uplink_device_id = parent_dev.id
        if "parent_name" in raw_spec and device.parent_device_id is None:
            host_dev = devices.get(raw_spec["parent_name"])
            if host_dev is not None:
                device.parent_device_id = host_dev.id
    db.flush()

    now = utcnow()
    existing_link_keys = {link.source_key for link in db.scalars(select(NetworkLink))}
    db.add_all(
        NetworkLink(
            source_key=demo_link_key(local_name, remote_name),
            origin="manual",
            local_device_id=devices[local_name].id,
            remote_device_id=devices[remote_name].id,
            active=True,
            last_seen_at=now,
        )
        for local_name, remote_name in DEMO_LINKS
        if demo_link_key(local_name, remote_name) not in existing_link_keys
    )


def has_legacy_demo_server(db: Session) -> bool:
    devices = list(db.scalars(select(Device)))
    return (
        len(devices) == 1
        and devices[0].name == "Server Monitoring"
        and devices[0].address == "Host Linux"
        and db.scalar(select(func.count()).select_from(NetworkLink)) == 0
    )


def bootstrap() -> None:
    if settings.app_env == "production":
        if settings.app_secret_key == "development-secret-change-before-production":
            raise RuntimeError("APP_SECRET_KEY wajib diganti untuk production")
        if settings.admin_password == "admin12345":
            raise RuntimeError("ADMIN_PASSWORD wajib diganti untuk production")
        if settings.credential_encryption_key in {
            "",
            "development-credential-key-change-me",
        }:
            raise RuntimeError("CREDENTIAL_ENCRYPTION_KEY wajib diisi untuk production")
        if settings.credential_encryption_key == settings.app_secret_key:
            raise RuntimeError("CREDENTIAL_ENCRYPTION_KEY harus berbeda dari APP_SECRET_KEY")
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(User)) == 0:
            db.add(
                User(
                    username=settings.admin_username,
                    full_name=settings.admin_full_name,
                    password_hash=hash_password(settings.admin_password),
                    role=UserRole.ADMIN.value,
                )
            )

        if settings.seed_demo_data and db.scalar(select(func.count()).select_from(Device)) == 0:
            seed_demo_network(db)
        elif settings.seed_demo_data and has_legacy_demo_server(db):
            seed_demo_network(db, upgrade_legacy_server=True)
        ensure_default_playbooks(db)
        db.commit()


if __name__ == "__main__":
    bootstrap()
