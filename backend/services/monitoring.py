from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from schemas.monitoring import AlertRead, MonitoringSummary
from services.prometheus import prometheus_client

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)


def get_monitoring_summary(db: Session, *, is_admin: bool = True) -> MonitoringSummary:
    query = (
        select(Device)
        .where(Device.is_active.is_(True), Device.archived_at.is_(None))
        .order_by(Device.name)
    )
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
    devices = list(db.scalars(query))
    summary = prometheus_client.summary(devices)
    if not is_admin:
        summary.internet_health = None
    return summary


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
    if is_admin or db is None:
        return filtered

    devices_by_id = {
        device.id: device
        for device in db.scalars(
            select(Device).where(Device.archived_at.is_(None))
        )
    }
    redacted: list[AlertRead] = []
    for item in filtered:
        device = devices_by_id.get(item.device_id) if item.device_id is not None else None
        if device is not None and device.kind not in SERVICE_KINDS:
            continue
        service_label = (
            (device.web_name or device.name) if device is not None else "Layanan internal"
        )
        redacted.append(
            AlertRead(
                name=item.name,
                severity=item.severity,
                state=item.state,
                instance=service_label,
                summary=item.summary,
                active_since=item.active_since,
                device_id=item.device_id,
            )
        )
    return redacted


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
    return get_discovery_targets(db, {DeviceKind.LINUX_SERVER.value}, "node")


def get_windows_discovery(db: Session) -> list[dict]:
    return get_discovery_targets(db, {DeviceKind.WINDOWS_SERVER.value}, "windows")


def get_blackbox_discovery(db: Session) -> list[dict]:
    results = get_discovery_targets(db, {DeviceKind.WEBSITE.value}, "blackbox")
    seen_targets = {item["targets"][0] for item in results if item.get("targets")}

    vm_services = list(
        db.scalars(
            select(Device)
            .where(
                Device.is_active.is_(True),
                Device.archived_at.is_(None),
                Device.kind.in_({DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}),
                Device.web_url != "",
            )
            .order_by(Device.name)
        )
    )
    for device in vm_services:
        if device.web_url in seen_targets:
            continue
        seen_targets.add(device.web_url)
        results.append(
            {
                "targets": [device.web_url],
                "labels": {
                    "device_id": str(device.id),
                    "device_name": device.web_name or device.name,
                    "location": device.location or "-",
                },
            }
        )
    return results


def get_icmp_discovery(db: Session) -> list[dict]:
    return get_discovery_targets(
        db,
        {
            DeviceKind.ROUTER.value,
            DeviceKind.SWITCH.value,
            DeviceKind.ACCESS_POINT.value,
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
