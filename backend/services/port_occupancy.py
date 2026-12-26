"""Layanan sinkronisasi keterisian port fisik antara tabel NetworkPort (SNMP) dan relasi kabel Peta."""

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device
from models.network import NetworkPort
from schemas.device import PortOccupancySlot

PHYSICAL_PORT_RE = re.compile(
    r"^(?:ether|sfp|qsfp|combo|gi|fa|te|eth)(?:[0-9/\-]|$)",
    re.IGNORECASE,
)
_PORT_NUM_RE = re.compile(
    r"^(?:ether|sfp|qsfp|combo|gi|fa|te|eth)(\d+)(?:[^0-9]|$)",
    re.IGNORECASE,
)


def _extract_port_slot_number(port: NetworkPort) -> int | None:
    candidate = (port.name or port.description or "").strip()
    if not candidate or "." in candidate:
        return None
    match = _PORT_NUM_RE.match(candidate)
    return int(match.group(1)) if match else None


def _is_physical_port(port: NetworkPort) -> bool:
    candidate = (port.name or port.description or "").strip()
    if not candidate or "." in candidate:
        return False
    return bool(PHYSICAL_PORT_RE.match(candidate))


def _map_snmp_ports_to_slots(
    ports: list[NetworkPort],
    total_slots: int,
) -> dict[int, NetworkPort]:
    physical = sorted(
        [p for p in ports if _is_physical_port(p)],
        key=lambda item: (item.if_index if item.if_index is not None else 999999, item.name),
    )
    mapped: dict[int, NetworkPort] = {}
    unassigned: list[NetworkPort] = []
    for port in physical:
        slot = _extract_port_slot_number(port)
        if slot is not None and 1 <= slot <= total_slots and slot not in mapped:
            mapped[slot] = port
        else:
            unassigned.append(port)

    next_slot = 1
    for port in unassigned:
        while next_slot in mapped and next_slot <= total_slots:
            next_slot += 1
        if next_slot <= total_slots:
            mapped[next_slot] = port
            next_slot += 1
    return mapped


def _is_explicit_wan_port(device: Device, port: NetworkPort | None) -> bool:
    if port is None:
        return False
    if device.wan_if_index is not None and port.if_index == device.wan_if_index:
        return True
    return bool(
        device.wan_if_name and port.name.strip().lower() == device.wan_if_name.strip().lower()
    )


def _is_wan_port(device: Device, slot_num: int, port: NetworkPort | None) -> bool:
    if _is_explicit_wan_port(device, port):
        return True
    if device.uplink_type == "isp" and slot_num == 1:
        if port is None:
            return True
        lower = f"{port.name} {port.alias}".lower()
        return any(token in lower for token in ("isp", "wan", "ether1", "uplink"))
    return False


def build_port_occupancy_map(
    db: Session,
    devices: list[Device],
) -> dict[int, list[PortOccupancySlot]]:
    """Menyusun slot port 1..N per perangkat secara batch (bebas N+1 query)."""
    target_ids = [d.id for d in devices if d.port_count or d.prometheus_job == "snmp"]
    if not target_ids:
        return {}

    all_ports = list(
        db.scalars(
            select(NetworkPort)
            .where(NetworkPort.device_id.in_(target_ids))
            .order_by(NetworkPort.device_id, NetworkPort.if_index, NetworkPort.name)
        )
    )
    ports_by_device: dict[int, list[NetworkPort]] = {}
    for port in all_ports:
        ports_by_device.setdefault(port.device_id, []).append(port)

    children = list(
        db.scalars(
            select(Device).where(
                Device.archived_at.is_(None),
                Device.uplink_type == "device",
                Device.uplink_device_id.in_(target_ids),
            )
        )
    )
    child_by_slot: dict[tuple[int, int], Device] = {}
    for child in children:
        if child.uplink_device_id is not None and child.uplink_port_number is not None:
            child_by_slot[(child.uplink_device_id, child.uplink_port_number)] = child

    result: dict[int, list[PortOccupancySlot]] = {}
    for device in devices:
        snmp_ports = ports_by_device.get(device.id, [])
        physical_count = len([p for p in snmp_ports if _is_physical_port(p)])
        total_slots = max(device.port_count or 0, physical_count)
        if total_slots <= 0:
            result[device.id] = []
            continue

        slot_to_snmp = _map_snmp_ports_to_slots(snmp_ports, total_slots)
        slots: list[PortOccupancySlot] = []
        for slot_num in range(1, total_slots + 1):
            snmp_port = slot_to_snmp.get(slot_num)
            occupant = child_by_slot.get((device.id, slot_num))
            explicit_wan = _is_explicit_wan_port(device, snmp_port)
            is_wan = _is_wan_port(device, slot_num, snmp_port)
            oper = snmp_port.oper_status if snmp_port else "unknown"
            if explicit_wan:
                state = "isp"
            elif occupant is not None:
                state = "mapped"
            elif is_wan:
                state = "isp"
            elif snmp_port is not None and snmp_port.oper_status == "up":
                state = "snmp_active"
            else:
                state = "empty"
            slots.append(
                PortOccupancySlot(
                    port_number=slot_num,
                    snmp_port_id=snmp_port.id if snmp_port else None,
                    if_index=snmp_port.if_index if snmp_port else None,
                    if_name=snmp_port.name if snmp_port else f"Port {slot_num}",
                    if_alias=snmp_port.alias if snmp_port else "",
                    oper_status=oper,
                    state=state,
                    occupant_device_id=occupant.id if occupant else None,
                    occupant_device_name=occupant.name if occupant else "",
                    track_ip_changes=bool(snmp_port.track_ip_changes) if snmp_port else False,
                )
            )
        result[device.id] = slots
    return result


def count_active_slots(slots: list[PortOccupancySlot]) -> int:
    return sum(1 for slot in slots if slot.state in {"isp", "mapped", "snmp_active"})
