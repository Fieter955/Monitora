"""Mesin Auto-Triage Proaktif: korelasi RCA otomatis, auto-probe hulu, stok gudang, & siklus insiden."""

from dataclasses import dataclass, field
from datetime import timedelta
import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from models.incident import IncidentRecord
from models.location import Location
from models.network import NetworkPort
from schemas.ai_ops import (
    AutoTriageSnapshotResponse,
    StockReplacementHintRead,
    TriageIncidentCardRead,
)
from services.ai_diagnostics import (
    _probe_cctv_device,
    _probe_network_or_physical_device,
    _probe_service_device,
)
from services.ai_incident_memory import (
    as_aware_utc,
    find_similar_past_incidents,
    parse_stock_hint,
    utcnow,
)
from services.ai_rca import analyze_incident_clusters
from services.ai_telegram import dispatch_incident_notifications, is_telegram_configured
from services.device import NETWORK_PORT_KINDS, SERVICE_KINDS
from services.monitoring import get_alerts

_MAX_AUTO_PROBES_PER_CYCLE = 5
_PROBE_TTL_SECONDS = 120


@dataclass
class _ActiveIncidentDraft:
    fingerprint: str
    severity: str
    title: str
    root_device_id: int | None
    root_device_name: str
    root_device_kind: str
    location_path: str
    uplink_summary: str
    alert_codes: list[str] = field(default_factory=list)
    downstream_count: int = 0
    affected_rooms: list[str] = field(default_factory=list)
    downstream_names: list[str] = field(default_factory=list)
    default_verdict: str = ""


def _find_compatible_stock(
    db: Session,
    target_kind: str,
    required_ports: int,
) -> StockReplacementHintRead | None:
    if not target_kind or target_kind in SERVICE_KINDS:
        return None
    stock_devices = list(
        db.scalars(
            select(Device)
            .where(
                Device.archived_at.is_(None),
                Device.room_id.is_(None),
                Device.kind == target_kind,
            )
            .order_by(Device.port_count.desc(), Device.name)
        )
    )
    if not stock_devices:
        return StockReplacementHintRead(
            available_count=0,
            sufficient_ports=False,
            candidate_names=[],
            note=f"Tidak ada stok cadangan '{target_kind}' di gudang.",
        )

    is_net = target_kind in NETWORK_PORT_KINDS
    matching = [
        d
        for d in stock_devices
        if not is_net or required_ports == 0 or (d.port_count or 0) >= required_ports
    ]
    chosen = matching if matching else stock_devices
    names = [d.name for d in chosen[:4]]
    sufficient = bool(matching) or not is_net or required_ports == 0
    note = (
        f"{len(chosen)} unit siap pakai ({', '.join(names)})"
        if sufficient
        else f"{len(stock_devices)} unit ada, namun jumlah port kurang dari {required_ports}."
    )
    return StockReplacementHintRead(
        available_count=len(chosen),
        sufficient_ports=sufficient,
        candidate_names=names,
        note=note,
    )


def _run_root_auto_probe(
    db: Session,
    device: Device,
    locations: dict[int, Location],
) -> tuple[dict[str, Any], str]:
    try:
        if device.kind in SERVICE_KINDS:
            checks, verdict = _probe_service_device(device, db, locations)
        elif device.kind == DeviceKind.CCTV.value:
            checks, verdict = _probe_cctv_device(device, db)
        else:
            checks, verdict = _probe_network_or_physical_device(device, db)
    except Exception as exc:
        return {"probe_error": str(exc)}, f"Auto-probe tidak dapat dijalankan: {exc}"

    if device.uplink_device_id and device.uplink_port_number:
        ports = list(
            db.scalars(select(NetworkPort).where(NetworkPort.device_id == device.uplink_device_id))
        )
        matched_port = next(
            (
                p
                for p in ports
                if p.if_index == device.uplink_port_number
                or str(device.uplink_port_number) in p.name
            ),
            None,
        )
        if matched_port is not None:
            checks["parent_uplink_port"] = {
                "name": matched_port.name,
                "oper_status": matched_port.oper_status,
                "admin_status": matched_port.admin_status,
            }
            if matched_port.oper_status != "up":
                verdict = (
                    f"Port uplink '{matched_port.name}' pada perangkat induk terdeteksi "
                    f"berstatus {matched_port.oper_status}. {verdict}"
                )
    return checks, verdict


def _build_drafts_from_rca(rca: dict[str, Any]) -> list[_ActiveIncidentDraft]:
    drafts: list[_ActiveIncidentDraft] = []
    if rca.get("isp_outage_active"):
        drafts.append(
            _ActiveIncidentDraft(
                fingerprint="isp_outage",
                severity="critical",
                title="Gangguan Jalur ISP / Internet Utama",
                root_device_id=None,
                root_device_name="Modem / Jalur WAN ISP",
                root_device_kind="isp",
                location_path="Uplink Eksternal / WAN",
                uplink_summary="Jalur keluar ke internet publik",
                alert_codes=["GangguanISP"],
                default_verdict=(
                    "Gateway lokal merespons ping, tetapi target internet publik gagal. "
                    "Periksa status modem ISP dan link WAN MikroTik."
                ),
            )
        )

    for item in rca.get("common_upstreams") or []:
        up = item["suspected_upstream"]
        siblings = item.get("impacted_siblings") or []
        drafts.append(
            _ActiveIncidentDraft(
                fingerprint=f"common_up:{up['device_id']}",
                severity="critical",
                title=f"Dugaan Titik Temu Hulu: {up['name']}",
                root_device_id=up["device_id"],
                root_device_name=up["name"],
                root_device_kind=up["kind"],
                location_path=up["location_path"],
                uplink_summary=up["uplink_summary"],
                alert_codes=["CommonUpstreamSuspected"],
                downstream_count=int(item.get("impacted_sibling_count") or len(siblings)),
                affected_rooms=sorted({s["location_path"] for s in siblings if s.get("location_path")}),
                downstream_names=[str(s["name"]) for s in siblings[:10]],
                default_verdict=str(item.get("reason") or ""),
            )
        )

    for cl in rca.get("clusters") or []:
        root = cl["root_device"]
        root_alerts = cl.get("root_alerts") or []
        severities = {str(a.get("severity", "warning")) for a in root_alerts}
        severity = "critical" if ("critical" in severities or cl.get("downstream_count", 0) > 0) else "warning"
        codes = sorted({str(a.get("alert_code") or "") for a in root_alerts if a.get("alert_code")})
        primary_name = root_alerts[0]["name"] if root_alerts else "Gangguan perangkat"
        drafts.append(
            _ActiveIncidentDraft(
                fingerprint=f"root:{root['device_id']}",
                severity=severity,
                title=f"{root['name']} — {primary_name}",
                root_device_id=root["device_id"],
                root_device_name=root["name"],
                root_device_kind=root["kind"],
                location_path=root["location_path"],
                uplink_summary=root["uplink_summary"],
                alert_codes=codes,
                downstream_count=int(cl.get("downstream_count") or 0),
                affected_rooms=[str(r) for r in (cl.get("affected_rooms") or [])],
                downstream_names=[str(d["name"]) for d in (cl.get("downstream_impacts") or [])[:10]],
                default_verdict=str(root_alerts[0].get("summary") or "") if root_alerts else "",
            )
        )

    seen_fp = {d.fingerprint for d in drafts}
    for alert in rca.get("independent_alerts") or []:
        code = str(alert.get("alert_code") or "Alert")
        if code == "GangguanISP":
            continue
        inst = str(alert.get("instance") or "")
        fp = f"alert:{code}:{inst}"[:200]
        if fp in seen_fp:
            continue
        seen_fp.add(fp)
        drafts.append(
            _ActiveIncidentDraft(
                fingerprint=fp,
                severity="critical" if alert.get("severity") == "critical" else "warning",
                title=f"{alert.get('name', code)} ({inst or 'Sistem'})",
                root_device_id=None,
                root_device_name=inst,
                root_device_kind="",
                location_path="",
                uplink_summary="",
                alert_codes=[code],
                default_verdict=str(alert.get("summary") or ""),
            )
        )
    return drafts


def _record_to_triage_card(db: Session, rec: IncidentRecord) -> TriageIncidentCardRead:
    try:
        alert_codes = json.loads(rec.alert_codes_json or "[]")
    except Exception:
        alert_codes = []
    try:
        ds_meta = json.loads(rec.downstream_summary_json or "{}")
    except Exception:
        ds_meta = {}
    try:
        probe_checks = json.loads(rec.auto_probe_json or "{}")
    except Exception:
        probe_checks = {}

    occ_30d, similar = find_similar_past_incidents(
        db,
        root_device_id=rec.root_device_id,
        location_path=rec.location_path,
        alert_codes=[str(c) for c in alert_codes],
        exclude_incident_id=rec.id,
        limit=3,
    )
    return TriageIncidentCardRead(
        incident_id=rec.id,
        fingerprint=rec.fingerprint,
        status="open" if rec.status == "open" else "resolved",
        severity="critical" if rec.severity == "critical" else "warning",
        title=rec.title,
        root_device_id=rec.root_device_id,
        root_device_name=rec.root_device_name,
        root_device_kind=rec.root_device_kind,
        location_path=rec.location_path,
        uplink_summary=rec.uplink_summary,
        alert_codes=[str(c) for c in alert_codes],
        downstream_count=rec.downstream_count,
        affected_rooms=[str(r) for r in (ds_meta.get("affected_rooms") or [])],
        downstream_names=[str(n) for n in (ds_meta.get("downstream_names") or [])],
        triage_verdict=rec.triage_verdict,
        probe_checks=probe_checks if isinstance(probe_checks, dict) else {},
        stock_hint=parse_stock_hint(rec.stock_hint_json),
        past_occurrences_30d=occ_30d,
        similar_past_incidents=similar,
        root_cause_category=rec.root_cause_category,
        resolution_notes=rec.resolution_notes,
        started_at=as_aware_utc(rec.started_at),
        last_seen_at=as_aware_utc(rec.last_seen_at),
    )


def sync_active_incidents_and_triage(
    db: Session,
    *,
    run_probes: bool = True,
    notify_telegram: bool = True,
) -> AutoTriageSnapshotResponse:
    """Mensinkronkan klaster alert aktif ke IncidentRecord, menjalankan probe hulu, dan mengirim Telegram."""
    now = utcnow()
    try:
        active_alerts = get_alerts(db, state=None, is_admin=True)
    except Exception:
        active_alerts = []

    rca = analyze_incident_clusters(db, active_alerts=active_alerts)
    drafts = _build_drafts_from_rca(rca)
    active_fps = {d.fingerprint for d in drafts}

    open_records = list(db.scalars(select(IncidentRecord).where(IncidentRecord.status == "open")))
    open_by_fp = {rec.fingerprint: rec for rec in open_records}
    devices_by_id = {d.id: d for d in db.scalars(select(Device).where(Device.archived_at.is_(None)))}
    locations = {loc.id: loc for loc in db.scalars(select(Location))}

    probes_executed = 0
    active_records: list[IncidentRecord] = []

    for draft in drafts:
        rec = open_by_fp.get(draft.fingerprint)
        is_new = rec is None
        if rec is None:
            rec = IncidentRecord(
                fingerprint=draft.fingerprint,
                status="open",
                severity=draft.severity,
                title=draft.title[:240],
                root_device_id=draft.root_device_id,
                root_device_name=draft.root_device_name[:160],
                root_device_kind=draft.root_device_kind[:40],
                location_path=draft.location_path[:255],
                uplink_summary=draft.uplink_summary[:255],
                started_at=now,
                last_seen_at=now,
            )
            db.add(rec)
            db.flush()

        rec.severity = draft.severity
        rec.title = draft.title[:240]
        rec.root_device_id = draft.root_device_id
        rec.root_device_name = draft.root_device_name[:160]
        rec.root_device_kind = draft.root_device_kind[:40]
        rec.location_path = draft.location_path[:255]
        rec.uplink_summary = draft.uplink_summary[:255]
        rec.alert_codes_json = json.dumps(draft.alert_codes, ensure_ascii=False)
        rec.downstream_count = draft.downstream_count
        rec.downstream_summary_json = json.dumps(
            {
                "affected_rooms": draft.affected_rooms,
                "downstream_names": draft.downstream_names,
            },
            ensure_ascii=False,
        )
        rec.last_seen_at = now

        stock_hint = _find_compatible_stock(db, draft.root_device_kind, draft.downstream_count)
        rec.stock_hint_json = (
            json.dumps(stock_hint.model_dump(), ensure_ascii=False) if stock_hint else "{}"
        )

        probe_stale = rec.last_probed_at is None or (
            now - as_aware_utc(rec.last_probed_at)
        ) >= timedelta(seconds=_PROBE_TTL_SECONDS)
        root_dev = devices_by_id.get(draft.root_device_id) if draft.root_device_id else None
        if (
            run_probes
            and root_dev is not None
            and probes_executed < _MAX_AUTO_PROBES_PER_CYCLE
            and (is_new or probe_stale)
        ):
            checks, verdict = _run_root_auto_probe(db, root_dev, locations)
            rec.auto_probe_json = json.dumps(checks, ensure_ascii=False)
            rec.triage_verdict = verdict
            rec.last_probed_at = now
            probes_executed += 1
        elif not rec.triage_verdict and draft.default_verdict:
            rec.triage_verdict = draft.default_verdict

        active_records.append(rec)

    newly_resolved: list[IncidentRecord] = []
    for rec in open_records:
        if rec.fingerprint in active_fps:
            continue
        rec.status = "resolved"
        rec.resolved_at = now
        rec.duration_seconds = max(0, int((now - as_aware_utc(rec.started_at)).total_seconds()))
        newly_resolved.append(rec)

    db.commit()

    cards = [_record_to_triage_card(db, rec) for rec in active_records]
    cards.sort(
        key=lambda c: (0 if c.severity == "critical" else 1, -c.downstream_count, c.title)
    )
    compressed = sum(c.downstream_count for c in cards)
    snapshot = AutoTriageSnapshotResponse(
        generated_at=now,
        raw_active_alerts=len(active_alerts),
        active_incident_count=len(cards),
        compressed_downstream_alerts=compressed,
        isp_outage_active=bool(rca.get("isp_outage_active")),
        telegram_configured=is_telegram_configured(),
        incidents=cards,
    )

    if notify_telegram:
        try:
            dispatch_incident_notifications(db, cards, newly_resolved)
        except Exception:
            pass

    return snapshot


def get_active_triage_snapshot(db: Session, *, refresh: bool = False) -> AutoTriageSnapshotResponse:
    """Mengambil snapshot Auto-Triage aktif untuk UI tanpa memicu notifikasi Telegram berulang."""
    return sync_active_incidents_and_triage(db, run_probes=refresh, notify_telegram=False)
