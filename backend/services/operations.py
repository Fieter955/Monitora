from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from models.location import Location
from schemas.operations import ProblemLocatorRead
from services.device import is_in_maintenance
from services.network import combine_reachability
from services.network_sync import device_health
from services.prometheus import prometheus_client

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)


def location_path(room_id: int | None, locations: dict[int, Location]) -> list[str]:
    result: list[str] = []
    current_id = room_id
    visited: set[int] = set()
    while current_id is not None and current_id not in visited:
        visited.add(current_id)
        location = locations.get(current_id)
        if location is None:
            break
        result.append(location.name)
        current_id = location.parent_id
    result.reverse()
    return result


def list_problems(db: Session, *, is_admin: bool = True) -> list[ProblemLocatorRead]:
    query = select(Device).where(Device.archived_at.is_(None), Device.is_active.is_(True))
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
    devices = list(db.scalars(query))
    locations = {item.id: item for item in db.scalars(select(Location))}
    summary = prometheus_client.summary(devices)
    metric_status = {item.device_id: item.status for item in summary.devices}
    problems: list[ProblemLocatorRead] = []
    for device in devices:
        if is_in_maintenance(device):
            continue
        health = combine_reachability(device_health(device, db), metric_status.get(device.id))
        if health.status not in {"critical", "warning"}:
            continue
        problems.append(
            ProblemLocatorRead(
                device_id=device.id,
                name=device.name if is_admin else (device.web_name or device.name),
                kind=device.kind if is_admin else DeviceKind.WEBSITE.value,
                address=device.address if is_admin else "",
                status=health.status,
                issues=health.issues,
                room_id=device.room_id,
                location_path=location_path(device.room_id, locations),
                asset_tag=device.asset_tag,
                physical_group=device.physical_group,
                physical_position=device.physical_position,
                floorplan_x=device.floorplan_x,
                floorplan_y=device.floorplan_y,
                last_seen_at=health.last_seen_at,
            )
        )
    priority = {"critical": 0, "warning": 1}
    return sorted(
        problems,
        key=lambda item: (
            priority[item.status],
            "/".join(item.location_path).casefold(),
            item.name.casefold(),
        ),
    )
