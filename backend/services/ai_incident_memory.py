"""Layanan memori riwayat insiden, pencarian kasus serupa (Past-Case Recall), dan Post-Mortem HITL."""

from datetime import UTC, datetime, timedelta
import json
from typing import Any, Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from core.exceptions import ConflictError, NotFoundError
from models.ai_rag import AiPendingAction
from models.incident import IncidentRecord
from models.user import User
from schemas.ai_ops import (
    IncidentPostmortemUpdateRequest,
    IncidentRecordPageResponse,
    IncidentRecordRead,
    IncidentStatusFilter,
    PastIncidentMatchRead,
    RootCauseCategory,
    StockReplacementHintRead,
)
from schemas.ai_rag import AiActionDiffItem
from services.ai_telemetry_tools import AgentTurnCollector

_POSTMORTEM_PROPOSAL_TTL_MINUTES = 30

ROOT_CAUSE_LABELS: dict[str, str] = {
    "power": "Listrik / UPS / Daya",
    "cable_port": "Kabel / Port Fisik",
    "isp_wan": "Jalur ISP / WAN",
    "config_auth": "Konfigurasi / Kredensial",
    "hardware_fault": "Kerusakan Perangkat",
    "software_load": "Beban Layanan / OS",
    "planned_maintenance": "Pemeliharaan Terjadwal",
    "false_positive": "False Positive / Wajar",
}


def utcnow() -> datetime:
    return datetime.now(UTC)


def as_aware_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _parse_json_list(raw: str) -> list[str]:
    try:
        data = json.loads(raw or "[]")
        return [str(x) for x in data] if isinstance(data, list) else []
    except Exception:
        return []


def _parse_json_dict(raw: str) -> dict[str, Any]:
    try:
        data = json.loads(raw or "{}")
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def parse_stock_hint(raw: str) -> StockReplacementHintRead | None:
    data = _parse_json_dict(raw)
    if not data:
        return None
    try:
        return StockReplacementHintRead(**data)
    except Exception:
        return None


def incident_to_read(record: IncidentRecord, occurrences_30d: int = 0) -> IncidentRecordRead:
    ds_meta = _parse_json_dict(record.downstream_summary_json)
    affected_rooms = [str(r) for r in (ds_meta.get("affected_rooms") or [])]
    downstream_names = [str(n) for n in (ds_meta.get("downstream_names") or [])]
    return IncidentRecordRead(
        id=record.id,
        fingerprint=record.fingerprint,
        status="open" if record.status == "open" else "resolved",
        severity="critical" if record.severity == "critical" else "warning",
        title=record.title,
        root_device_id=record.root_device_id,
        root_device_name=record.root_device_name,
        root_device_kind=record.root_device_kind,
        location_path=record.location_path,
        uplink_summary=record.uplink_summary,
        alert_codes=_parse_json_list(record.alert_codes_json),
        downstream_count=record.downstream_count,
        affected_rooms=affected_rooms,
        downstream_names=downstream_names,
        triage_verdict=record.triage_verdict,
        probe_checks=_parse_json_dict(record.auto_probe_json),
        stock_hint=parse_stock_hint(record.stock_hint_json),
        root_cause_category=record.root_cause_category,
        resolution_notes=record.resolution_notes,
        resolved_by_username=record.resolved_by_username,
        started_at=as_aware_utc(record.started_at),
        last_seen_at=as_aware_utc(record.last_seen_at),
        resolved_at=as_aware_utc(record.resolved_at) if record.resolved_at else None,
        duration_seconds=record.duration_seconds,
        past_occurrences_30d=occurrences_30d,
    )


def count_device_incidents_30d(db: Session, root_device_ids: set[int]) -> dict[int, int]:
    """Menghitung jumlah kejadian per perangkat akar masalah dalam 30 hari terakhir (tanpa N+1)."""
    if not root_device_ids:
        return {}
    cutoff = utcnow() - timedelta(days=30)
    rows = db.execute(
        select(IncidentRecord.root_device_id, func.count(IncidentRecord.id))
        .where(
            IncidentRecord.root_device_id.in_(root_device_ids),
            IncidentRecord.started_at >= cutoff,
        )
        .group_by(IncidentRecord.root_device_id)
    ).all()
    return {int(dev_id): int(cnt) for dev_id, cnt in rows if dev_id is not None}


def find_similar_past_incidents(
    db: Session,
    *,
    root_device_id: int | None,
    location_path: str,
    alert_codes: list[str],
    exclude_incident_id: int | None = None,
    limit: int = 3,
) -> tuple[int, list[PastIncidentMatchRead]]:
    """Mencari insiden resolved serupa untuk mengingatkan solusi nyata terdahulu."""
    cutoff = utcnow() - timedelta(days=30)
    if root_device_id is not None:
        occurrences = int(
            db.scalar(
                select(func.count(IncidentRecord.id)).where(
                    IncidentRecord.root_device_id == root_device_id,
                    IncidentRecord.started_at >= cutoff,
                )
            )
            or 0
        )
    elif location_path.strip():
        occurrences = int(
            db.scalar(
                select(func.count(IncidentRecord.id)).where(
                    IncidentRecord.location_path == location_path.strip(),
                    IncidentRecord.started_at >= cutoff,
                )
            )
            or 0
        )
    else:
        occurrences = 0

    stmt = (
        select(IncidentRecord)
        .where(IncidentRecord.status == "resolved")
        .order_by(IncidentRecord.started_at.desc())
        .limit(80)
    )
    if exclude_incident_id is not None:
        stmt = stmt.where(IncidentRecord.id != exclude_incident_id)
    candidates = list(db.scalars(stmt))

    target_codes = {c.casefold() for c in alert_codes if c.strip()}
    clean_loc = location_path.strip().casefold()
    scored: list[tuple[int, float, IncidentRecord, str]] = []

    for rec in candidates:
        rec_codes = {c.casefold() for c in _parse_json_list(rec.alert_codes_json)}
        has_notes = bool(rec.resolution_notes.strip())
        overlap = bool(target_codes and rec_codes and (target_codes & rec_codes))
        same_device = root_device_id is not None and rec.root_device_id == root_device_id
        same_loc = bool(clean_loc and rec.location_path.strip().casefold() == clean_loc)

        priority = 0
        reason = ""
        if same_device:
            priority = 30 + (10 if has_notes else 0) + (4 if overlap else 0)
            reason = "Perangkat yang sama"
        elif same_loc and overlap:
            priority = 20 + (8 if has_notes else 0)
            reason = "Lokasi ruangan & jenis alert sama"
        elif overlap and has_notes:
            priority = 12
            reason = "Jenis alert serupa (dengan catatan solusi)"

        if priority > 0:
            ts = as_aware_utc(rec.started_at).timestamp()
            scored.append((priority, ts, rec, reason))

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    matches = [
        PastIncidentMatchRead(
            incident_id=rec.id,
            title=rec.title,
            started_at=as_aware_utc(rec.started_at),
            resolved_at=as_aware_utc(rec.resolved_at) if rec.resolved_at else None,
            duration_seconds=rec.duration_seconds,
            root_cause_category=rec.root_cause_category,
            resolution_notes=rec.resolution_notes,
            resolved_by_username=rec.resolved_by_username,
            match_reason=reason,
        )
        for _, _, rec, reason in scored[:limit]
    ]
    return occurrences, matches


def list_incident_records(
    db: Session,
    *,
    status_filter: IncidentStatusFilter = "all",
    device_id: int | None = None,
    search: str = "",
    limit: int = 50,
    offset: int = 0,
) -> IncidentRecordPageResponse:
    """Mengambil daftar riwayat insiden terpaginasi dengan hitungan kejadian 30 hari."""
    stmt = select(IncidentRecord)
    count_stmt = select(func.count(IncidentRecord.id))

    if status_filter in {"open", "resolved"}:
        stmt = stmt.where(IncidentRecord.status == status_filter)
        count_stmt = count_stmt.where(IncidentRecord.status == status_filter)
    if device_id is not None:
        stmt = stmt.where(IncidentRecord.root_device_id == device_id)
        count_stmt = count_stmt.where(IncidentRecord.root_device_id == device_id)
    cleaned = search.strip()
    if cleaned:
        pattern = f"%{cleaned}%"
        search_expr = (
            IncidentRecord.title.ilike(pattern)
            | IncidentRecord.root_device_name.ilike(pattern)
            | IncidentRecord.location_path.ilike(pattern)
            | IncidentRecord.resolution_notes.ilike(pattern)
        )
        stmt = stmt.where(search_expr)
        count_stmt = count_stmt.where(search_expr)

    total = int(db.scalar(count_stmt) or 0)
    status_order = case((IncidentRecord.status == "open", 0), else_=1)
    records = list(
        db.scalars(
            stmt.order_by(status_order.asc(), IncidentRecord.started_at.desc())
            .offset(offset)
            .limit(limit)
        )
    )
    dev_ids = {r.root_device_id for r in records if r.root_device_id is not None}
    occ_map = count_device_incidents_30d(db, dev_ids)
    items = [
        incident_to_read(rec, occ_map.get(rec.root_device_id or -1, 0)) for rec in records
    ]
    return IncidentRecordPageResponse(items=items, total=total, limit=limit, offset=offset)


def update_incident_postmortem(
    db: Session,
    incident_id: int,
    payload: IncidentPostmortemUpdateRequest,
    user: User,
) -> IncidentRecordRead:
    """Menyimpan kategori akar masalah nyata dan catatan solusi pada rekaman insiden."""
    record = db.get(IncidentRecord, incident_id)
    if record is None:
        raise NotFoundError("Rekaman insiden tidak ditemukan.")
    record.root_cause_category = payload.root_cause_category
    record.resolution_notes = payload.resolution_notes.strip()
    record.resolved_by_id = user.id
    record.resolved_by_username = user.username
    db.commit()
    db.refresh(record)
    occ_map = (
        count_device_incidents_30d(db, {record.root_device_id})
        if record.root_device_id is not None
        else {}
    )
    return incident_to_read(record, occ_map.get(record.root_device_id or -1, 0))


def execute_incident_postmortem_pending_action(
    db: Session,
    user: User,
    payload: dict[str, Any],
) -> str:
    """Mengeksekusi proposal simpan Post-Mortem insiden setelah disetujui Admin."""
    incident_id = payload.get("incident_id")
    if not isinstance(incident_id, int):
        raise ConflictError("ID insiden target tidak valid.")
    record = db.get(IncidentRecord, incident_id)
    if record is None:
        raise NotFoundError("Rekaman insiden target sudah tidak ditemukan.")
    record.root_cause_category = str(payload.get("root_cause_category") or "")
    record.resolution_notes = str(payload.get("resolution_notes") or "").strip()
    record.resolved_by_id = user.id
    record.resolved_by_username = user.username
    db.flush()
    return f"Catatan Post-Mortem untuk insiden '{record.title}' berhasil disimpan."


class SearchIncidentHistoryInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_query: str = Field(
        default="",
        max_length=160,
        description="Kata kunci nama perangkat, lokasi ruangan, atau judul insiden (opsional).",
    )
    status: Literal["all", "open", "resolved"] = Field(
        default="all",
        description="Filter status insiden: all, open, atau resolved.",
    )
    days: int = Field(
        default=30,
        ge=1,
        le=365,
        description="Rentang hari riwayat insiden yang ditelusuri.",
    )


class ProposePostmortemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incident_id: int = Field(ge=1, description="ID rekaman insiden yang akan dicatat solusinya.")
    root_cause_category: RootCauseCategory = Field(
        default="",
        description="Kategori penyebab nyata insiden.",
    )
    resolution_notes: str = Field(
        min_length=3,
        max_length=2000,
        description="Ringkasan penyebab nyata dan langkah perbaikan yang berhasil.",
    )


def build_incident_memory_tools(
    db: Session,
    user: User,
    session_id: int,
    collector: AgentTurnCollector,
) -> list[BaseTool]:
    """Membangun tool baca histori insiden dan proposal HITL pencatatan Post-Mortem."""

    def search_incident_history(
        device_query: str = "",
        status: Literal["all", "open", "resolved"] = "all",
        days: int = 30,
    ) -> str:
        cutoff = utcnow() - timedelta(days=days)
        stmt = (
            select(IncidentRecord)
            .where(IncidentRecord.started_at >= cutoff)
            .order_by(IncidentRecord.started_at.desc())
            .limit(120)
        )
        if status in {"open", "resolved"}:
            stmt = stmt.where(IncidentRecord.status == status)
        records = list(db.scalars(stmt))

        needle = device_query.strip().casefold()
        if needle:
            records = [
                r
                for r in records
                if needle in r.title.casefold()
                or needle in r.root_device_name.casefold()
                or needle in r.location_path.casefold()
                or needle in r.resolution_notes.casefold()
            ]

        recurring: dict[str, int] = {}
        durations: list[int] = []
        for rec in records:
            key = rec.root_device_name or rec.title
            recurring[key] = recurring.get(key, 0) + 1
            if rec.duration_seconds is not None and rec.duration_seconds > 0:
                durations.append(rec.duration_seconds)

        top_recurring = [
            {"target": name, "count": count}
            for name, count in sorted(recurring.items(), key=lambda x: x[1], reverse=True)[:5]
        ]
        mttr_minutes = round((sum(durations) / len(durations)) / 60.0, 1) if durations else None

        collector.add_step(
            "search_incident_history",
            f"Menelusuri memori insiden ({days} hari)",
            status="completed",
            summary=f"Ditemukan {len(records)} insiden relevan.",
        )
        return json.dumps(
            {
                "ok": True,
                "days": days,
                "total_matched": len(records),
                "mttr_minutes": mttr_minutes,
                "top_recurring_targets": top_recurring,
                "incidents": [
                    {
                        "id": r.id,
                        "status": r.status,
                        "severity": r.severity,
                        "title": r.title,
                        "root_device_name": r.root_device_name,
                        "location_path": r.location_path,
                        "started_at": as_aware_utc(r.started_at).isoformat(),
                        "duration_seconds": r.duration_seconds,
                        "root_cause_category": r.root_cause_category,
                        "root_cause_label": ROOT_CAUSE_LABELS.get(r.root_cause_category, ""),
                        "resolution_notes": r.resolution_notes,
                    }
                    for r in records[:20]
                ],
            },
            ensure_ascii=False,
        )

    def propose_record_incident_postmortem(
        incident_id: int,
        root_cause_category: RootCauseCategory = "",
        resolution_notes: str = "",
    ) -> str:
        tool_name = "propose_record_incident_postmortem"
        record = db.get(IncidentRecord, incident_id)
        if record is None:
            collector.add_step(
                tool_name,
                f"Catat Post-Mortem insiden #{incident_id}",
                status="failed",
                summary="Rekaman insiden tidak ditemukan.",
            )
            return json.dumps(
                {"ok": False, "error": f"Insiden ID #{incident_id} tidak ditemukan."},
                ensure_ascii=False,
            )

        cleaned_notes = resolution_notes.strip()
        if len(cleaned_notes) < 3:
            collector.add_step(
                tool_name,
                f"Catat Post-Mortem #{incident_id}",
                status="failed",
                summary="Catatan solusi terlalu singkat.",
            )
            return json.dumps(
                {"ok": False, "error": "Catatan penyelesaian (resolution_notes) minimal 3 karakter."},
                ensure_ascii=False,
            )

        cat_label = ROOT_CAUSE_LABELS.get(root_cause_category, root_cause_category or "-")
        prev_cat = ROOT_CAUSE_LABELS.get(record.root_cause_category, record.root_cause_category or "-")
        items = [
            AiActionDiffItem(field="title", label="Insiden", before=record.title, after=record.title),
            AiActionDiffItem(
                field="root_cause_category",
                label="Kategori Penyebab",
                before=prev_cat,
                after=cat_label,
            ),
            AiActionDiffItem(
                field="resolution_notes",
                label="Catatan Solusi",
                before=record.resolution_notes or "-",
                after=cleaned_notes,
            ),
        ]
        action = AiPendingAction(
            session_id=session_id,
            user_id=user.id,
            action_kind="update",
            target_category="incident",
            target_device_id=record.root_device_id,
            target_name=record.root_device_name or record.title[:160],
            title=f"Catat Post-Mortem: {record.title[:160]}",
            summary_json=json.dumps(
                {"items": [i.model_dump() for i in items], "impact_warnings": []},
                ensure_ascii=False,
            ),
            payload_json=json.dumps(
                {
                    "incident_id": record.id,
                    "root_cause_category": root_cause_category,
                    "resolution_notes": cleaned_notes,
                },
                ensure_ascii=False,
            ),
            status="pending",
            expires_at=utcnow() + timedelta(minutes=_POSTMORTEM_PROPOSAL_TTL_MINUTES),
        )
        db.add(action)
        db.flush()
        collector.pending_actions.append(action)
        collector.add_step(
            tool_name,
            action.title,
            status="proposed",
            summary="Menunggu persetujuan Admin melalui kartu konfirmasi.",
        )
        return json.dumps(
            {
                "ok": True,
                "status": "pending_confirmation",
                "action_id": action.id,
                "note": (
                    "Kartu konfirmasi Post-Mortem sudah disiapkan. Catatan BELUM tersimpan sampai "
                    "Admin menekan Setujui & Simpan."
                ),
            },
            ensure_ascii=False,
        )

    return [
        StructuredTool.from_function(
            func=search_incident_history,
            name="search_incident_history",
            description=(
                "Mencari histori insiden (open/resolved), perangkat paling sering gangguan (recurring), "
                "rata-rata waktu pemulihan (MTTR), dan solusi nyata terdahulu dari memori Post-Mortem."
            ),
            args_schema=SearchIncidentHistoryInput,
        ),
        StructuredTool.from_function(
            func=propose_record_incident_postmortem,
            name="propose_record_incident_postmortem",
            description=(
                "Menyiapkan kartu konfirmasi HITL untuk menyimpan kategori penyebab nyata dan catatan "
                "solusi (Post-Mortem) ke memori insiden Monitora."
            ),
            args_schema=ProposePostmortemInput,
        ),
    ]
