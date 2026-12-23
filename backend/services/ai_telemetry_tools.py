"""Tool pembaca & penganalisis grafik telemetri Website serta Perangkat Jaringan untuk Agent AI."""

import json
import math
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from models.ai_rag import AiPendingAction
from models.device import Device, DeviceKind
from schemas.ai_rag import (
    AiChartArtifactRead,
    AiToolStepRead,
    AiToolStepStatus,
    SourceChunk,
)
from schemas.telemetry import (
    HypervisorFilter,
    TelemetryPanelRead,
    TelemetryRangeKey,
    TelemetrySeriesRead,
)
from services.telemetry import (
    SERVICE_KINDS,
    get_device_telemetry,
    get_telemetry_dashboard,
)

_WITA_TZ = timezone(timedelta(hours=8))
_MAX_CHARTS_PER_TURN = 4


@dataclass
class AgentTurnCollector:
    """Mengumpulkan jejak langkah tool, grafik mini, proposal aksi, dan sumber RAG per turn."""

    tool_steps: list[AiToolStepRead] = field(default_factory=list)
    charts: list[AiChartArtifactRead] = field(default_factory=list)
    pending_actions: list[AiPendingAction] = field(default_factory=list)
    extra_sources: list[SourceChunk] = field(default_factory=list)

    def add_step(
        self,
        tool_name: str,
        label: str,
        status: AiToolStepStatus = "completed",
        summary: str = "",
    ) -> None:
        self.tool_steps.append(
            AiToolStepRead(
                tool_name=tool_name,
                label=label,
                status=status,
                summary=summary[:220],
            )
        )

    def add_chart(self, artifact: AiChartArtifactRead) -> None:
        if len(self.charts) >= _MAX_CHARTS_PER_TURN:
            return
        if any(item.id == artifact.id for item in self.charts):
            return
        self.charts.append(artifact)

    def add_source(self, chunk: SourceChunk) -> None:
        key = (chunk.document_id, chunk.heading_hierarchy)
        if any((c.document_id, c.heading_hierarchy) == key for c in self.extra_sources):
            return
        self.extra_sources.append(chunk)


def _format_local_ts(unix_seconds: int) -> str:
    return datetime.fromtimestamp(unix_seconds, tz=UTC).astimezone(_WITA_TZ).strftime(
        "%d %b %H:%M WITA"
    )


def _format_unit_value(value: float | None, unit: str) -> str:
    if value is None or not math.isfinite(value):
        return "-"
    if unit == "percent":
        return f"{value:.1f}%"
    if unit == "ms":
        return f"{value:.1f} ms"
    if unit == "bps":
        if value >= 1_000_000_000:
            return f"{value / 1_000_000_000:.2f} Gbps"
        if value >= 1_000_000:
            return f"{value / 1_000_000:.2f} Mbps"
        if value >= 1_000:
            return f"{value / 1_000:.1f} Kbps"
        return f"{value:.0f} bps"
    if unit == "Bps":
        if value >= 1_048_576:
            return f"{value / 1_048_576:.2f} MB/s"
        if value >= 1_024:
            return f"{value / 1_024:.1f} KB/s"
        return f"{value:.0f} B/s"
    if unit == "seconds":
        hours = value / 3600
        if hours >= 24:
            return f"{hours / 24:.1f} hari"
        return f"{hours:.1f} jam"
    if unit == "state":
        return "Online" if value >= 0.5 else "Offline"
    return f"{value:.2f}"


def downsample_panel(
    panel: TelemetryPanelRead,
    max_points: int = 120,
    max_series: int = 6,
) -> TelemetryPanelRead:
    """Merampingkan panel grafik untuk disimpan di riwayat chat tanpa mengubah statistik asli."""
    selected_series = list(panel.series)
    if len(selected_series) > max_series:
        selected_series.sort(
            key=lambda s: (s.mean or 0.0, s.max or 0.0),
            reverse=True,
        )
        selected_series = selected_series[:max_series]

    timestamps = panel.timestamps
    if len(timestamps) <= max_points:
        return TelemetryPanelRead(
            id=panel.id,
            title=panel.title,
            subtitle=panel.subtitle,
            unit=panel.unit,
            min_value=panel.min_value,
            max_value=panel.max_value,
            timestamps=list(timestamps),
            series=selected_series,
        )

    step = (len(timestamps) - 1) / (max_points - 1)
    indices = sorted({round(i * step) for i in range(max_points)})
    new_ts = [timestamps[i] for i in indices]
    new_series = [
        TelemetrySeriesRead(
            key=s.key,
            label=s.label,
            device_id=s.device_id,
            unit=s.unit,
            last=s.last,
            mean=s.mean,
            max=s.max,
            values=[s.values[i] if i < len(s.values) else None for i in indices],
        )
        for s in selected_series
    ]
    return TelemetryPanelRead(
        id=panel.id,
        title=panel.title,
        subtitle=panel.subtitle,
        unit=panel.unit,
        min_value=panel.min_value,
        max_value=panel.max_value,
        timestamps=new_ts,
        series=new_series,
    )


def analyze_panel_for_llm(panel: TelemetryPanelRead) -> dict[str, Any]:
    """Menghitung ringkasan statistik, arah tren, waktu puncak, dan indikasi lonjakan per seri."""
    series_summaries: list[dict[str, Any]] = []
    timestamps = panel.timestamps

    for s in panel.series[:8]:
        pairs: list[tuple[int, float]] = []
        for idx, val in enumerate(s.values):
            if val is None or not math.isfinite(val):
                continue
            ts = timestamps[idx] if idx < len(timestamps) else 0
            pairs.append((ts, val))
        if not pairs:
            continue

        vals = [p[1] for p in pairs]
        mean_val = sum(vals) / len(vals)
        min_val = min(vals)
        max_ts, max_val = max(pairs, key=lambda item: item[1])
        last_val = vals[-1]

        variance = sum((v - mean_val) ** 2 for v in vals) / len(vals)
        std_val = math.sqrt(variance)
        spike_detected = (
            len(vals) >= 5
            and std_val > 0
            and panel.unit != "state"
            and panel.unit != "seconds"
            and max_val > mean_val + 2.0 * std_val
        )

        trend = "stabil"
        if len(vals) >= 6 and panel.unit not in {"state", "seconds"}:
            mid = len(vals) // 2
            first_avg = sum(vals[:mid]) / mid
            second_avg = sum(vals[mid:]) / (len(vals) - mid)
            baseline = max(abs(first_avg), 1.0)
            delta_ratio = (second_avg - first_avg) / baseline
            if delta_ratio >= 0.15:
                trend = "naik"
            elif delta_ratio <= -0.15:
                trend = "turun"

        item: dict[str, Any] = {
            "label": s.label,
            "samples": len(vals),
            "last": _format_unit_value(last_val, panel.unit),
            "mean": _format_unit_value(mean_val, panel.unit),
            "min": _format_unit_value(min_val, panel.unit),
            "max": _format_unit_value(max_val, panel.unit),
            "peak_time": _format_local_ts(max_ts) if max_ts > 0 else "-",
            "trend": trend,
            "spike_detected": spike_detected,
        }
        if panel.unit == "state":
            online_count = sum(1 for v in vals if v >= 0.5)
            item["availability_pct"] = round(100.0 * online_count / len(vals), 2)
        if panel.unit == "percent" and max_val >= 85.0:
            item["warning"] = "Utilisasi tinggi (>= 85%)"
        series_summaries.append(item)

    return {
        "panel_id": panel.id,
        "title": panel.title,
        "unit": panel.unit,
        "series_count": len(panel.series),
        "series": series_summaries,
    }


def _match_device(
    db: Session,
    device_id: int | None,
    query: str,
    *,
    service_only: bool = False,
) -> Device | None:
    if device_id is not None:
        dev = db.get(Device, device_id)
        if dev is not None and dev.archived_at is None:
            return dev
        return None
    cleaned = query.strip().lower()
    if not cleaned:
        return None
    stmt = select(Device).where(Device.archived_at.is_(None)).order_by(Device.name)
    if service_only:
        stmt = stmt.where(Device.kind.in_(SERVICE_KINDS))
    devices = list(db.scalars(stmt))
    exact = next(
        (
            d
            for d in devices
            if cleaned in {d.name.lower(), (d.web_name or "").lower(), (d.address or "").lower()}
        ),
        None,
    )
    if exact is not None:
        return exact
    return next(
        (
            d
            for d in devices
            if cleaned in d.name.lower()
            or cleaned in (d.web_name or "").lower()
            or cleaned in (d.address or "").lower()
        ),
        None,
    )


class ReadWebTelemetryInput(BaseModel):
    service_query: str = Field(
        default="",
        description="Nama website/VM atau alamat IP layanan (kosongkan untuk melihat semua layanan).",
    )
    device_id: int | None = Field(
        default=None,
        description="ID perangkat layanan Website/VM spesifik bila sudah diketahui.",
    )
    range_key: TelemetryRangeKey = Field(
        default="1h",
        description="Rentang waktu grafik: 15m, 1h, 6h, 24h, 7d, atau 30d.",
    )
    hypervisor: HypervisorFilter = Field(
        default="all",
        description="Filter platform hypervisor: all, esxi, proxmox, atau other.",
    )
    parent_device_id: int | None = Field(
        default=None,
        description="Filter berdasarkan ID Server Fisik induk (opsional).",
    )


class ReadNetworkTelemetryInput(BaseModel):
    device_query: str = Field(
        default="",
        description="Nama atau IP perangkat jaringan/server (kosongkan untuk semua perangkat).",
    )
    device_id: int | None = Field(
        default=None,
        description="ID perangkat spesifik bila sudah diketahui.",
    )
    category: Literal["network", "overview", "linux", "windows"] = Field(
        default="network",
        description="Kategori grafik: network (Router/Switch/AP), overview, linux, atau windows.",
    )
    range_key: TelemetryRangeKey = Field(
        default="6h",
        description="Rentang waktu grafik: 15m, 1h, 6h, 24h, 7d, atau 30d.",
    )
    interface: str = Field(
        default="",
        description="Nama interface SNMP spesifik (opsional), atau '__top6__' untuk 6 port teraktif.",
    )


def build_telemetry_tools(db: Session, collector: AgentTurnCollector) -> list[BaseTool]:
    """Membangun tool pembaca grafik telemetri Website dan Perangkat Jaringan."""

    def read_web_telemetry_chart(
        service_query: str = "",
        device_id: int | None = None,
        range_key: TelemetryRangeKey = "1h",
        hypervisor: HypervisorFilter = "all",
        parent_device_id: int | None = None,
    ) -> str:
        target = _match_device(db, device_id, service_query, service_only=True)
        if (device_id is not None or service_query.strip()) and target is None:
            collector.add_step(
                "read_web_telemetry_chart",
                f"Mencari grafik Website '{service_query or device_id}'",
                status="failed",
                summary="Layanan Website/VM tidak ditemukan.",
            )
            return json.dumps(
                {
                    "ok": False,
                    "error": f"Layanan Website/VM '{service_query or device_id}' tidak ditemukan.",
                },
                ensure_ascii=False,
            )

        if target is not None:
            dash = get_device_telemetry(db, target.id, range_key=range_key, is_admin=True)
            link_href = f"/website?device={target.id}"
            label = f"Membaca grafik Website {target.web_name or target.name} ({range_key})"
        else:
            dash = get_telemetry_dashboard(
                db,
                category="services",
                range_key=range_key,
                hypervisor=hypervisor,
                parent_device_id=parent_device_id,
                is_admin=True,
            )
            link_href = "/website"
            label = f"Membaca grafik semua Website/VM ({range_key})"

        if not dash.available:
            collector.add_step(
                "read_web_telemetry_chart",
                label,
                status="failed",
                summary=dash.message or "Prometheus belum dapat dihubungi.",
            )
            return json.dumps(
                {"ok": False, "error": dash.message or "Prometheus tidak tersedia."},
                ensure_ascii=False,
            )

        panel_analyses: list[dict[str, Any]] = []
        attached = 0
        for panel in dash.panels:
            panel_analyses.append(analyze_panel_for_llm(panel))
            if panel.timestamps and panel.series and attached < 2:
                compact_panel = downsample_panel(panel)
                collector.add_chart(
                    AiChartArtifactRead(
                        id=f"web:{target.id if target else 'all'}:{range_key}:{panel.id}",
                        title=panel.title,
                        subtitle=target.web_name or target.name if target else panel.subtitle,
                        category=dash.category,
                        range_key=range_key,
                        device_id=target.id if target else None,
                        device_name=(target.web_name or target.name) if target else None,
                        link_href=link_href,
                        panel=compact_panel,
                    )
                )
                attached += 1

        service_cards_summary = [
            {
                "device_id": card.device_id,
                "service_name": card.service_name,
                "load_level": card.load_level,
                "status_summary": card.status_summary,
                "cpu_percent": card.cpu_percent,
                "memory_percent": card.memory_percent,
                "storage_used_percent": card.storage_used_percent,
                "web_online": card.web_online,
                "web_latency_ms": card.web_latency_ms,
            }
            for card in dash.services[:15]
        ]
        collector.add_step(
            "read_web_telemetry_chart",
            label,
            status="completed",
            summary=f"{len(dash.panels)} panel dibaca ({attached} mini-grafik ditampilkan).",
        )
        return json.dumps(
            {
                "ok": True,
                "scope": target.web_name or target.name if target else "semua layanan website/VM",
                "range_key": range_key,
                "panels": panel_analyses,
                "service_cards": service_cards_summary,
                "charts_attached": attached,
            },
            ensure_ascii=False,
        )

    def read_network_telemetry_chart(
        device_query: str = "",
        device_id: int | None = None,
        category: Literal["network", "overview", "linux", "windows"] = "network",
        range_key: TelemetryRangeKey = "6h",
        interface: str = "",
    ) -> str:
        target = _match_device(db, device_id, device_query, service_only=False)
        if (device_id is not None or device_query.strip()) and target is None:
            collector.add_step(
                "read_network_telemetry_chart",
                f"Mencari grafik perangkat '{device_query or device_id}'",
                status="failed",
                summary="Perangkat tidak ditemukan.",
            )
            return json.dumps(
                {
                    "ok": False,
                    "error": f"Perangkat '{device_query or device_id}' tidak ditemukan.",
                },
                ensure_ascii=False,
            )

        effective_cat = category
        if target is not None and category == "network":
            if target.kind == DeviceKind.LINUX_SERVER.value:
                effective_cat = "linux"
            elif target.kind == DeviceKind.WINDOWS_SERVER.value:
                effective_cat = "windows"

        dash = get_telemetry_dashboard(
            db,
            category=effective_cat,
            range_key=range_key,
            device_id=target.id if target else None,
            interface=interface.strip() or None,
            is_admin=True,
        )
        if target is not None:
            link_href = f"/telemetri?device={target.id}&range={range_key}"
            label = f"Membaca grafik {target.name} ({range_key})"
        else:
            link_href = f"/telemetri?range={range_key}"
            label = f"Membaca grafik kategori {effective_cat} ({range_key})"

        if not dash.available:
            collector.add_step(
                "read_network_telemetry_chart",
                label,
                status="failed",
                summary=dash.message or "Prometheus belum dapat dihubungi.",
            )
            return json.dumps(
                {"ok": False, "error": dash.message or "Prometheus tidak tersedia."},
                ensure_ascii=False,
            )

        panel_analyses: list[dict[str, Any]] = []
        attached = 0
        for panel in dash.panels:
            panel_analyses.append(analyze_panel_for_llm(panel))
            if panel.timestamps and panel.series and attached < 2:
                compact_panel = downsample_panel(panel)
                collector.add_chart(
                    AiChartArtifactRead(
                        id=(
                            f"net:{effective_cat}:{target.id if target else 'all'}:"
                            f"{range_key}:{interface or 'all'}:{panel.id}"
                        ),
                        title=panel.title,
                        subtitle=target.name if target else panel.subtitle,
                        category=dash.category,
                        range_key=range_key,
                        device_id=target.id if target else None,
                        device_name=target.name if target else None,
                        link_href=link_href,
                        panel=compact_panel,
                    )
                )
                attached += 1

        collector.add_step(
            "read_network_telemetry_chart",
            label,
            status="completed",
            summary=f"{len(dash.panels)} panel dibaca ({attached} mini-grafik ditampilkan).",
        )
        return json.dumps(
            {
                "ok": True,
                "scope": target.name if target else f"semua perangkat ({effective_cat})",
                "category": effective_cat,
                "range_key": range_key,
                "interface_filter": interface or "all",
                "available_interfaces": dash.available_interfaces[:20],
                "panels": panel_analyses,
                "charts_attached": attached,
            },
            ensure_ascii=False,
        )

    return [
        StructuredTool.from_function(
            func=read_web_telemetry_chart,
            name="read_web_telemetry_chart",
            description=(
                "Membaca dan menganalisis grafik time-series Prometheus untuk Website/VM "
                "(CPU, RAM, Disk, latensi HTTP, trafik NIC) sekaligus menampilkan mini-grafik di chat."
            ),
            args_schema=ReadWebTelemetryInput,
        ),
        StructuredTool.from_function(
            func=read_network_telemetry_chart,
            name="read_network_telemetry_chart",
            description=(
                "Membaca dan menganalisis grafik time-series perangkat jaringan (Router, Switch, AP) "
                "atau server (trafik SNMP per interface, latensi ICMP, ketersediaan, RAM/Disk) "
                "sekaligus menampilkan mini-grafik di chat."
            ),
            args_schema=ReadNetworkTelemetryInput,
        ),
    ]
