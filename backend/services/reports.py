import csv
import io
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from services.prometheus import prometheus_client

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)


def _sanitize_csv_cell(value: object) -> object:
    if isinstance(value, str) and value:
        if value[0] in ("=", "+", "-", "@", "\t", "\r"):
            return f"'{value}"
    return value


def generate_status_csv(db: Session, *, is_admin: bool = True) -> tuple[str, str]:
    query = select(Device).where(Device.archived_at.is_(None)).order_by(Device.name)
    if not is_admin:
        query = query.where(Device.kind.in_(SERVICE_KINDS))
    devices = list(db.scalars(query))
    summary = prometheus_client.summary([device for device in devices if device.is_active])
    metric_by_id = {metric.device_id: metric for metric in summary.devices}

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Nama",
            "Jenis",
            "Alamat",
            "Lokasi",
            "Status",
            "CPU (%)",
            "Memori (%)",
            "Disk (%)",
            "Aktif",
        ]
    )
    for device in devices:
        metric = metric_by_id.get(device.id)
        raw_kind = device.kind.value if hasattr(device.kind, "value") else device.kind
        display_name = device.name if is_admin else (device.web_name or device.name)
        display_kind = raw_kind if is_admin else DeviceKind.WEBSITE.value
        display_addr = device.address if is_admin else "-"
        writer.writerow(
            [
                _sanitize_csv_cell(display_name),
                _sanitize_csv_cell(display_kind),
                _sanitize_csv_cell(display_addr),
                _sanitize_csv_cell(device.location),
                metric.status if metric else "inactive",
                metric.cpu_percent if metric else "",
                metric.memory_percent if metric else "",
                metric.disk_percent if metric else "",
                "Ya" if device.is_active else "Tidak",
            ]
        )

    filename = f"status-infrastruktur-{datetime.now(UTC):%Y-%m-%d}.csv"
    return "\ufeff" + output.getvalue(), filename
