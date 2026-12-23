"""Generator data laporan piket dan ringkasan eksekutif (WA/Telegram) untuk Asisten AI."""

from datetime import UTC, datetime, timedelta, timezone
import json
from typing import Any, Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device
from services.ai_rca import analyze_incident_clusters
from services.ai_telemetry_tools import AgentTurnCollector
from services.alert_validation import list_alert_validations
from services.device import PHYSICAL_KINDS
from services.monitoring import get_monitoring_summary
from services.telemetry import get_telemetry_dashboard

_WITA_TZ = timezone(timedelta(hours=8))


def _collect_stock_summary(db: Session) -> dict[str, Any]:
    stock_devices = list(
        db.scalars(
            select(Device)
            .where(
                Device.archived_at.is_(None),
                Device.room_id.is_(None),
                Device.kind.in_(PHYSICAL_KINDS),
            )
            .order_by(Device.kind, Device.name)
        )
    )
    by_kind: dict[str, dict[str, Any]] = {}
    for dev in stock_devices:
        bucket = by_kind.setdefault(dev.kind, {"count": 0, "names": []})
        bucket["count"] += 1
        if len(bucket["names"]) < 10:
            bucket["names"].append(dev.name)
    return {"total_stock_units": len(stock_devices), "by_kind": by_kind}


class OperationalReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    period: Literal["24h", "7d"] = Field(
        default="24h",
        description="Periode laporan operasional: '24h' (Harian/Piket) atau '7d' (Mingguan/Pimpinan).",
    )


def build_reporting_tools(db: Session, collector: AgentTurnCollector) -> list[BaseTool]:
    """Membangun tool penyusun data laporan operasional siap salin ke WhatsApp/Telegram."""

    def generate_operational_report(period: Literal["24h", "7d"] = "24h") -> str:
        generated_at = datetime.now(UTC).astimezone(_WITA_TZ).strftime("%d %b %Y %H:%M WITA")
        period_label = "24 Jam Terakhir (Laporan Piket Harian)" if period == "24h" else "7 Hari Terakhir (Ringkasan Mingguan)"

        summary_data: dict[str, Any] = {"available": False}
        try:
            summary = get_monitoring_summary(db, is_admin=True)
            summary_data = {
                "available": True,
                "total_devices": summary.total_devices,
                "online_devices": summary.online_devices,
                "offline_devices": summary.offline_devices,
                "unknown_devices": summary.unknown_devices,
                "firing_alerts": summary.firing_alerts,
                "internet_health": (
                    {
                        "status": summary.internet_health.status,
                        "summary": summary.internet_health.summary,
                    }
                    if summary.internet_health
                    else None
                ),
            }
        except Exception as exc:
            summary_data["error"] = str(exc)

        services_summary: list[dict[str, Any]] = []
        high_disk_partitions: list[dict[str, Any]] = []
        try:
            dash = get_telemetry_dashboard(
                db,
                category="services",
                range_key=period,
                is_admin=True,
            )
            if dash.available:
                for card in dash.services[:25]:
                    services_summary.append(
                        {
                            "service_name": card.service_name,
                            "load_level": card.load_level,
                            "web_online": card.web_online,
                            "web_latency_ms": card.web_latency_ms,
                            "cpu_percent": card.cpu_percent,
                            "memory_percent": card.memory_percent,
                            "storage_used_percent": card.storage_used_percent,
                        }
                    )
                    for part in card.partitions:
                        if part.used_percent >= 75:
                            high_disk_partitions.append(
                                {
                                    "device_name": card.service_name,
                                    "mount_or_volume": part.mount_or_volume,
                                    "used_percent": part.used_percent,
                                }
                            )
        except Exception:
            pass

        rca = analyze_incident_clusters(db)

        validations_summary: list[dict[str, str]] = []
        try:
            for val in list_alert_validations(db, active_only=True)[:15]:
                validations_summary.append(
                    {
                        "alert_code": val.alert_code,
                        "device_name": val.device_name or val.instance,
                        "action_taken": val.action_taken,
                        "reason": val.reason or "-",
                        "validated_by": val.validated_by_username,
                    }
                )
        except Exception:
            pass

        stock = _collect_stock_summary(db)

        collector.add_step(
            "generate_operational_report",
            f"Menyusun data {period_label}",
            status="completed",
            summary=(
                f"{len(rca['clusters'])} klaster insiden, {len(services_summary)} layanan web, "
                f"{stock['total_stock_units']} unit stok cadangan."
            ),
        )
        return json.dumps(
            {
                "ok": True,
                "generated_at_wita": generated_at,
                "period": period,
                "period_label": period_label,
                "system_summary": summary_data,
                "services_performance": services_summary,
                "high_disk_partitions_ge_75pct": high_disk_partitions,
                "incident_clusters_rca": rca,
                "validated_benign_alerts": validations_summary,
                "stock_inventory": stock,
                "format_guidance": (
                    "Susun jawaban dalam format *Laporan Piket / Ringkasan Eksekutif* berbahasa Indonesia "
                    "yang ringkas, faktual, dan langsung siap disalin ke WhatsApp/Telegram "
                    "(gunakan *tebal*, poin ringkas, waktu WITA, sorot Akar Masalah vs Dampak Hilir, "
                    "performa Website/Disk >= 75%, stok cadangan, dan prioritas tindak lanjut)."
                ),
            },
            ensure_ascii=False,
        )

    return [
        StructuredTool.from_function(
            func=generate_operational_report,
            name="generate_operational_report",
            description=(
                "Mengumpulkan data operasional terpadu (kesehatan ISP/perangkat, performa Website/VM, "
                "disk >= 75%, klaster akar masalah RCA, validasi alert wajar, dan stok cadangan) "
                "untuk menyusun Laporan Piket Harian (24h) atau Mingguan (7d) siap kirim WA/Telegram."
            ),
            args_schema=OperationalReportInput,
        )
    ]
