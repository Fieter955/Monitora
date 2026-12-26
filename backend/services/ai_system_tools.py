"""Tool Agentic AI untuk menjelaskan, merekomendasikan, mengubah (HITL), & memvalidasi pengaturan sistem."""

import json
from typing import Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from models.ai_rag import AiPendingAction
from models.user import User
from schemas.ai_rag import AiActionDiffItem
from schemas.system import (
    IpTrackingPortsUpdateRequest,
    IpTrackingPortToggle,
    RetentionPreviewRequest,
    SystemSettingsUpdate,
)
from services.ai_telemetry_tools import AgentTurnCollector
from services.system_runtime import format_duration_label, verify_runtime_values
from services.system_settings import (
    apply_system_settings,
    get_or_create_system_setting,
    list_ip_tracking_ports,
    preview_retention_impact,
    update_ip_tracking_ports,
)

from datetime import UTC, datetime, timedelta


class InspectStorageInput(BaseModel):
    proposed_scrape_interval_seconds: Literal[15, 30, 60, 120, 300] | None = Field(
        default=None,
        description="Simulasi interval rekam baru (detik).",
    )
    proposed_retention_raw: str | None = Field(
        default=None,
        description="Simulasi retensi RAW baru (contoh '30d', '90d', '0d').",
    )
    proposed_retention_5m: str | None = Field(
        default=None,
        description="Simulasi retensi 5 menit baru (contoh '180d', '1y', '0d').",
    )
    proposed_retention_1h: str | None = Field(
        default=None,
        description="Simulasi retensi 1 jam baru (contoh '3y', '5y', '0d' untuk selamanya).",
    )
    proposed_db_event_retention_days: int | None = Field(
        default=None,
        ge=0,
        le=36500,
        description="Simulasi retensi log PostgreSQL dalam hari (0 = selamanya).",
    )


class ProposeRetentionInput(BaseModel):
    scrape_interval_seconds: Literal[15, 30, 60, 120, 300] | None = None
    retention_raw: str | None = Field(default=None, description="Format Nd/Nw/Ny atau 0d.")
    retention_5m: str | None = Field(default=None, description="Format Nd/Nw/Ny atau 0d.")
    retention_1h: str | None = Field(default=None, description="Format Nd/Nw/Ny atau 0d.")
    db_event_retention_days: int | None = Field(default=None, ge=0, le=36500)
    reason: str = Field(default="", max_length=250)


class PortToggleItemInput(BaseModel):
    port_id: int = Field(ge=1)
    track_ip_changes: bool


class ProposeIpTrackingPortsInput(BaseModel):
    ports: list[PortToggleItemInput] = Field(min_length=1, max_length=64)
    reason: str = Field(default="", max_length=250)


def _queue_system_action(
    db: Session,
    user: User,
    session_id: int,
    collector: AgentTurnCollector,
    *,
    title: str,
    summary_items: list[AiActionDiffItem],
    impact_warnings: list[str],
    payload: dict,
    tool_name: str,
) -> str:
    action = AiPendingAction(
        session_id=session_id,
        user_id=user.id,
        action_kind="update",
        target_category="system_settings",
        target_device_id=None,
        target_name="Pengaturan Sistem",
        title=title[:200],
        summary_json=json.dumps(
            {
                "items": [item.model_dump() for item in summary_items],
                "impact_warnings": impact_warnings,
            },
            ensure_ascii=False,
        ),
        payload_json=json.dumps(payload, ensure_ascii=False),
        status="pending",
        expires_at=datetime.now(UTC) + timedelta(minutes=30),
    )
    db.add(action)
    db.flush()
    collector.pending_actions.append(action)
    collector.add_step(
        tool_name,
        title,
        status="proposed",
        summary="Menunggu konfirmasi Admin melalui kartu Setujui & Simpan.",
    )
    return json.dumps(
        {
            "ok": True,
            "status": "pending_confirmation",
            "action_id": action.id,
            "title": title,
            "impact_warnings": impact_warnings,
            "note": (
                "Perubahan BELUM diterapkan. Jelaskan konsekuensi serta langkah validasi manual "
                "setelah Admin menekan tombol Setujui & Simpan."
            ),
        },
        ensure_ascii=False,
    )


def execute_system_settings_pending_action(
    db: Session,
    user: User,
    payload: dict,
) -> str:
    """Mengeksekusi proposal pengaturan retensi atau filter port IP setelah disetujui Admin."""
    subtype = payload.get("subtype")
    if subtype == "ip_tracking_ports":
        req = IpTrackingPortsUpdateRequest(
            ports=[IpTrackingPortToggle(**item) for item in payload.get("ports", [])]
        )
        updated_items = update_ip_tracking_ports(db, req)
        enabled_names = [p.port_name for p in updated_items if p.track_ip_changes]
        return (
            f"Pengaturan filter port IP diperbarui. Port yang aktif dipantau saat ini: "
            f"{', '.join(enabled_names) if enabled_names else 'tidak ada'}."
        )

    update_payload = dict(payload.get("settings") or {})
    update_payload["confirm_destructive_shorten"] = True
    result = apply_system_settings(db, SystemSettingsUpdate(**update_payload), user)
    status_text = (
        "Tervalidasi cocok dengan proses Prometheus & Thanos."
        if result.verification and result.verification.verified
        else "Perubahan tersimpan; silakan klik 'Uji Validasi Ulang' di /pengaturan ±15 detik lagi."
    )
    return f"{result.reload_message} Status validasi: {status_text}"


def build_system_settings_tools(
    db: Session,
    user: User,
    session_id: int,
    collector: AgentTurnCollector,
) -> list[BaseTool]:
    """Menyusun daftar tool Co-Pilot pengaturan penyimpanan, retensi, & filter port IP."""

    def inspect_storage_and_retention_settings(
        proposed_scrape_interval_seconds: Literal[15, 30, 60, 120, 300] | None = None,
        proposed_retention_raw: str | None = None,
        proposed_retention_5m: str | None = None,
        proposed_retention_1h: str | None = None,
        proposed_db_event_retention_days: int | None = None,
    ) -> str:
        cur = get_or_create_system_setting(db)
        req = RetentionPreviewRequest(
            scrape_interval_seconds=proposed_scrape_interval_seconds or cur.scrape_interval_seconds,  # type: ignore[arg-type]
            retention_raw=proposed_retention_raw or cur.retention_raw,
            retention_5m=proposed_retention_5m or cur.retention_5m,
            retention_1h=proposed_retention_1h or cur.retention_1h,
            db_event_retention_days=(
                proposed_db_event_retention_days
                if proposed_db_event_retention_days is not None
                else cur.db_event_retention_days
            ),
        )
        preview = preview_retention_impact(db, req)
        verification = verify_runtime_values(
            scrape_interval_seconds=cur.scrape_interval_seconds,
            retention_raw=cur.retention_raw,
            retention_5m=cur.retention_5m,
            retention_1h=cur.retention_1h,
        )
        collector.add_step(
            "inspect_storage_and_retention_settings",
            "Periksa retensi, disk & validasi live",
            summary=f"Disk bebas {preview.disk.free_gb:.1f} GB; arah perubahan: {preview.direction}.",
        )
        return json.dumps(
            {
                "current": {
                    "scrape_interval_seconds": cur.scrape_interval_seconds,
                    "retention_raw": cur.retention_raw,
                    "retention_5m": cur.retention_5m,
                    "retention_1h": cur.retention_1h,
                    "db_event_retention_days": cur.db_event_retention_days,
                },
                "preview": preview.model_dump(mode="json"),
                "live_verification": verification.model_dump(mode="json"),
            },
            ensure_ascii=False,
        )

    def propose_update_retention_settings(
        scrape_interval_seconds: Literal[15, 30, 60, 120, 300] | None = None,
        retention_raw: str | None = None,
        retention_5m: str | None = None,
        retention_1h: str | None = None,
        db_event_retention_days: int | None = None,
        reason: str = "",
    ) -> str:
        cur = get_or_create_system_setting(db)
        try:
            req = RetentionPreviewRequest(
                scrape_interval_seconds=scrape_interval_seconds or cur.scrape_interval_seconds,  # type: ignore[arg-type]
                retention_raw=retention_raw or cur.retention_raw,
                retention_5m=retention_5m or cur.retention_5m,
                retention_1h=retention_1h or cur.retention_1h,
                db_event_retention_days=(
                    db_event_retention_days
                    if db_event_retention_days is not None
                    else cur.db_event_retention_days
                ),
            )
        except Exception as exc:
            collector.add_step(
                "propose_update_retention_settings",
                "Validasi proposal retensi gagal",
                status="failed",
                summary=str(exc),
            )
            return json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False)

        preview = preview_retention_impact(db, req)
        items: list[AiActionDiffItem] = []
        if scrape_interval_seconds is not None and scrape_interval_seconds != cur.scrape_interval_seconds:
            items.append(
                AiActionDiffItem(
                    field="scrape_interval_seconds",
                    label="Interval Rekam",
                    before=f"{cur.scrape_interval_seconds} detik",
                    after=f"{scrape_interval_seconds} detik",
                )
            )
        for field_name, label, old_val, new_val in (
            ("retention_raw", "Retensi RAW", cur.retention_raw, req.retention_raw),
            ("retention_5m", "Retensi 5 Menit", cur.retention_5m, req.retention_5m),
            ("retention_1h", "Retensi 1 Jam", cur.retention_1h, req.retention_1h),
        ):
            if old_val != new_val:
                items.append(
                    AiActionDiffItem(
                        field=field_name,
                        label=label,
                        before=format_duration_label(old_val),
                        after=format_duration_label(new_val),
                    )
                )
        if req.db_event_retention_days != cur.db_event_retention_days:
            items.append(
                AiActionDiffItem(
                    field="db_event_retention_days",
                    label="Log PostgreSQL",
                    before="Selamanya" if cur.db_event_retention_days == 0 else f"{cur.db_event_retention_days} hari",
                    after="Selamanya" if req.db_event_retention_days == 0 else f"{req.db_event_retention_days} hari",
                )
            )
        if not items:
            return json.dumps(
                {"ok": False, "error": "Tidak ada nilai yang berubah dari pengaturan saat ini."},
                ensure_ascii=False,
            )
        if reason.strip():
            items.append(AiActionDiffItem(field="reason", label="Alasan", after=reason.strip()))

        warnings = [f"[{n.level.upper()}] {n.title}: {n.detail}" for n in preview.notices]
        settings_dict = {
            k: v
            for k, v in {
                "scrape_interval_seconds": scrape_interval_seconds,
                "retention_raw": req.retention_raw if retention_raw is not None else None,
                "retention_5m": req.retention_5m if retention_5m is not None else None,
                "retention_1h": req.retention_1h if retention_1h is not None else None,
                "db_event_retention_days": db_event_retention_days,
            }.items()
            if v is not None
        }
        return _queue_system_action(
            db,
            user,
            session_id,
            collector,
            title="Ubah Pengaturan Retensi & Interval Rekam",
            summary_items=items,
            impact_warnings=warnings,
            payload={"subtype": "retention", "settings": settings_dict},
            tool_name="propose_update_retention_settings",
        )

    def verify_retention_execution() -> str:
        cur = get_or_create_system_setting(db)
        verification = verify_runtime_values(
            scrape_interval_seconds=cur.scrape_interval_seconds,
            retention_raw=cur.retention_raw,
            retention_5m=cur.retention_5m,
            retention_1h=cur.retention_1h,
        )
        collector.add_step(
            "verify_retention_execution",
            "Verifikasi live Prometheus & Thanos Compact",
            summary=verification.summary,
        )
        return json.dumps(verification.model_dump(mode="json"), ensure_ascii=False)

    def inspect_ip_tracking_ports() -> str:
        ports = list_ip_tracking_ports(db)
        collector.add_step(
            "inspect_ip_tracking_ports",
            "Inspeksi port pelacakan IP MikroTik/Switch",
            summary=f"{len(ports)} port SNMP ditemukan.",
        )
        return json.dumps(
            {
                "ports": [p.model_dump(mode="json") for p in ports],
                "explanation": (
                    "Centang port berarti Monitora membaca tabel ARP SNMP pada port MikroTik/Switch "
                    "tersebut untuk mencatat IP baru muncul dan IP lama hilang/dicabut (termasuk perangkat "
                    "di balik Hub unmanaged). Port WAN/ISP tidak perlu dicentang, dan port Wi-Fi tamu "
                    "bisa dimatikan agar laporan tidak kebanjiran keluar-masuk HP tamu."
                ),
            },
            ensure_ascii=False,
        )

    def propose_update_ip_tracking_ports(
        ports: list[PortToggleItemInput],
        reason: str = "",
    ) -> str:
        existing = {p.port_id: p for p in list_ip_tracking_ports(db)}
        items: list[AiActionDiffItem] = []
        valid_toggles: list[dict] = []
        for entry in ports:
            meta = existing.get(entry.port_id)
            if meta is None:
                continue
            items.append(
                AiActionDiffItem(
                    field=f"port_{meta.port_id}",
                    label=f"{meta.device_name} · {meta.port_name}",
                    before="Dipantau" if meta.track_ip_changes else "Tidak dipantau",
                    after="Dipantau" if entry.track_ip_changes else "Tidak dipantau",
                )
            )
            valid_toggles.append(
                {"port_id": meta.port_id, "track_ip_changes": entry.track_ip_changes}
            )
        if not valid_toggles:
            return json.dumps({"ok": False, "error": "Tidak ada port valid yang ditemukan."})
        if reason.strip():
            items.append(AiActionDiffItem(field="reason", label="Alasan", after=reason.strip()))
        return _queue_system_action(
            db,
            user,
            session_id,
            collector,
            title="Ubah Filter Port Pelacakan IP Baru/Hilang",
            summary_items=items,
            impact_warnings=[
                "Mengaktifkan port Wi-Fi tamu dapat menambah jumlah log keluar-masuk IP HP.",
                "Menonaktifkan port Hub menghentikan pencatatan IP baru/hilang di balik Hub tersebut.",
            ],
            payload={"subtype": "ip_tracking_ports", "ports": valid_toggles},
            tool_name="propose_update_ip_tracking_ports",
        )

    return [
        StructuredTool.from_function(
            func=inspect_storage_and_retention_settings,
            name="inspect_storage_and_retention_settings",
            description="Membaca pengaturan retensi Thanos/DB, interval rekam, sisa disk server, estimasi pemakaian, dan simulasi konsekuensi perubahan.",
            args_schema=InspectStorageInput,
        ),
        StructuredTool.from_function(
            func=propose_update_retention_settings,
            name="propose_update_retention_settings",
            description="Membuat kartu konfirmasi HITL untuk mengubah interval rekam Prometheus dan masa simpan Thanos/PostgreSQL lengkap dengan peringatan konsekuensi.",
            args_schema=ProposeRetentionInput,
        ),
        StructuredTool.from_function(
            func=verify_retention_execution,
            name="verify_retention_execution",
            description="Memvalidasi secara independen apakah pengaturan retensi dan scrape_interval benar-benar sudah aktif pada proses Prometheus & Thanos Compact, beserta langkah cek manual untuk Admin.",
        ),
        StructuredTool.from_function(
            func=inspect_ip_tracking_ports,
            name="inspect_ip_tracking_ports",
            description="Membaca daftar port MikroTik/Switch yang dapat dicentang untuk pelacakan IP baru/hilang di balik Hub beserta rekomendasi per port dan penjelasan maksud fiturnya.",
        ),
        StructuredTool.from_function(
            func=propose_update_ip_tracking_ports,
            name="propose_update_ip_tracking_ports",
            description="Membuat kartu konfirmasi HITL untuk mengaktifkan atau menonaktifkan pelacakan IP baru/hilang pada port MikroTik/Switch tertentu.",
            args_schema=ProposeIpTrackingPortsInput,
        ),
    ]
