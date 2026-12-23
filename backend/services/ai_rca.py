"""Mesin Root-Cause Analysis (RCA) dan korelasi jalur topologi untuk Asisten AI Monitora."""

from collections import deque
import json
from typing import Any

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device
from models.location import Location
from schemas.monitoring import AlertRead
from services.ai_telemetry_tools import AgentTurnCollector
from services.monitoring import get_alerts
from services.operations import list_problems, location_path

REACHABILITY_ALERT_CODES = frozenset(
    {
        "TargetTidakTerjangkau",
        "PerangkatJaringanTidakTerjangkau",
        "PerangkatLANOffline",
        "WebsiteTidakTersedia",
        "StreamCCTVTerputus",
        "PortWajibTerputus",
        "LinkWANPutus",
        "GangguanISP",
        "PerangkatTidakTerhubung",
    }
)


def _format_loc(device: Device, locations: dict[int, Location]) -> str:
    path = location_path(device.room_id, locations)
    if path:
        return " / ".join(path)
    return device.location or "Stok / Lokasi belum dicatat"


def _uplink_summary(device: Device, devices_by_id: dict[int, Device]) -> str:
    if device.parent_device_id and device.parent_device_id in devices_by_id:
        parent = devices_by_id[device.parent_device_id]
        return f"VM di atas Server Fisik {parent.name}"
    if device.uplink_type == "isp":
        label = f"ISP ({device.isp_name})" if device.isp_name else "ISP Utama"
        return f"Terhubung langsung ke {label}"
    if device.uplink_type == "device" and device.uplink_device_id in devices_by_id:
        up = devices_by_id[device.uplink_device_id]
        port_part = f" Port {device.uplink_port_number}" if device.uplink_port_number else ""
        media = "Fiber" if device.uplink_media == "fiber" else "LAN"
        return f"{up.name}{port_part} ({media})"
    return "Belum terhubung ke perangkat induk"


def _upstream_parent_id(device: Device, devices_by_id: dict[int, Device]) -> tuple[int | None, str]:
    """Mengembalikan ID induk langsung (hypervisor untuk VM atau uplink fisik) beserta jenis relasinya."""
    if device.parent_device_id and device.parent_device_id in devices_by_id:
        return device.parent_device_id, "virtualization"
    if device.uplink_device_id and device.uplink_device_id in devices_by_id:
        return device.uplink_device_id, "uplink"
    return None, ""


def _alert_brief(alert: AlertRead) -> dict[str, str]:
    return {
        "alert_code": alert.alert_code or "",
        "name": alert.name,
        "severity": alert.severity,
        "state": alert.state,
        "summary": alert.summary or "",
        "instance": alert.instance,
    }


def _device_brief(
    device: Device,
    devices_by_id: dict[int, Device],
    locations: dict[int, Location],
) -> dict[str, Any]:
    return {
        "device_id": device.id,
        "name": device.web_name or device.name,
        "kind": device.kind,
        "address": device.address or "",
        "location_path": _format_loc(device, locations),
        "physical_group": device.physical_group or "",
        "physical_position": device.physical_position or "",
        "uplink_summary": _uplink_summary(device, devices_by_id),
    }


def analyze_incident_clusters(
    db: Session,
    *,
    active_alerts: list[AlertRead] | None = None,
) -> dict[str, Any]:
    """Mengelompokkan alert dan gangguan aktif menjadi klaster Akar Masalah vs Dampak Hilir."""
    devices = list(db.scalars(select(Device).where(Device.archived_at.is_(None))))
    devices_by_id = {dev.id: dev for dev in devices}
    locations = {loc.id: loc for loc in db.scalars(select(Location))}

    alerts = active_alerts
    if alerts is None:
        try:
            alerts = get_alerts(db, state=None, is_admin=True)
        except Exception:
            alerts = []

    try:
        problems = list_problems(db, is_admin=True)
    except Exception:
        problems = []

    alerts_by_device: dict[int, list[AlertRead]] = {}
    independent_alerts: list[dict[str, str]] = []
    isp_outage_active = False
    impacted_ids: set[int] = set()

    for alert in alerts:
        code = alert.alert_code or ""
        if code == "GangguanISP":
            isp_outage_active = True
            independent_alerts.append(_alert_brief(alert))
            continue
        if alert.device_id is not None and alert.device_id in devices_by_id:
            if code in REACHABILITY_ALERT_CODES:
                alerts_by_device.setdefault(alert.device_id, []).append(alert)
                impacted_ids.add(alert.device_id)
            else:
                independent_alerts.append(_alert_brief(alert))
        else:
            independent_alerts.append(_alert_brief(alert))

    problem_by_device = {p.device_id: p for p in problems}
    for prob in problems:
        if prob.status == "critical" and prob.device_id in devices_by_id:
            impacted_ids.add(prob.device_id)

    root_by_impacted: dict[int, int] = {}
    for dev_id in impacted_ids:
        highest_impacted = dev_id
        visited: set[int] = {dev_id}
        cursor = devices_by_id.get(dev_id)
        while cursor is not None:
            parent_id, _ = _upstream_parent_id(cursor, devices_by_id)
            if parent_id is None or parent_id in visited:
                break
            visited.add(parent_id)
            if parent_id in impacted_ids:
                highest_impacted = parent_id
            cursor = devices_by_id.get(parent_id)
        root_by_impacted[dev_id] = highest_impacted

    cluster_members: dict[int, list[int]] = {}
    for dev_id, root_id in root_by_impacted.items():
        if dev_id == root_id:
            cluster_members.setdefault(root_id, [])
        else:
            cluster_members.setdefault(root_id, []).append(dev_id)

    clusters: list[dict[str, Any]] = []
    for root_id, child_ids in sorted(
        cluster_members.items(), key=lambda item: len(item[1]), reverse=True
    ):
        root_dev = devices_by_id[root_id]
        root_prob = problem_by_device.get(root_id)
        root_alert_list = [_alert_brief(a) for a in alerts_by_device.get(root_id, [])]
        if not root_alert_list and root_prob:
            root_alert_list = [
                {
                    "alert_code": issue.code,
                    "name": issue.title,
                    "severity": issue.severity,
                    "state": "firing",
                    "summary": issue.detail,
                    "instance": root_dev.address or root_dev.name,
                }
                for issue in root_prob.issues
            ]
        affected_rooms: list[str] = []
        downstream_items: list[dict[str, Any]] = []
        for cid in sorted(child_ids, key=lambda idx: (devices_by_id[idx].name or "").casefold()):
            cdev = devices_by_id[cid]
            loc_str = _format_loc(cdev, locations)
            if loc_str not in affected_rooms:
                affected_rooms.append(loc_str)
            downstream_items.append(
                {
                    **_device_brief(cdev, devices_by_id, locations),
                    "alerts": [_alert_brief(a) for a in alerts_by_device.get(cid, [])],
                }
            )
        root_loc = _format_loc(root_dev, locations)
        if root_loc not in affected_rooms:
            affected_rooms.insert(0, root_loc)
        root_codes = {str(a.get("alert_code") or "") for a in root_alert_list}
        web_vm_diagnosis = ""
        if root_dev.kind in {"linux_server", "windows_server"} and (root_dev.web_url or "").strip():
            vm_down_alert = bool(root_codes & {"TargetTidakTerjangkau", "PerangkatLANOffline"})
            web_down_alert = "WebsiteTidakTersedia" in root_codes
            if vm_down_alert and web_down_alert:
                web_vm_diagnosis = (
                    "VM dan website sama-sama tidak merespons — kemungkinan besar "
                    "VM mati menyebabkan website ikut tidak tersedia."
                )
            elif web_down_alert and not vm_down_alert:
                web_vm_diagnosis = (
                    "VM masih hidup normal — gangguan terisolasi pada web server, "
                    "aplikasi web, atau database di dalam VM."
                )
            elif vm_down_alert and not web_down_alert:
                web_vm_diagnosis = (
                    "Agent exporter/VM bermasalah — periksa status OS VM atau service exporter."
                )
        clusters.append(
            {
                "root_device": _device_brief(root_dev, devices_by_id, locations),
                "root_alerts": root_alert_list,
                "web_vm_diagnosis": web_vm_diagnosis,
                "downstream_count": len(downstream_items),
                "downstream_impacts": downstream_items,
                "affected_rooms": affected_rooms,
            }
        )

    # Deteksi titik temu hulu bersama (common upstream) saat >= 2 perangkat hilir bermasalah
    # sementara induk langsungnya belum terdeteksi down.
    children_under_parent: dict[int, list[int]] = {}
    for root_id in cluster_members:
        parent_id, _ = _upstream_parent_id(devices_by_id[root_id], devices_by_id)
        if parent_id is not None and parent_id not in impacted_ids:
            children_under_parent.setdefault(parent_id, []).append(root_id)

    common_upstreams: list[dict[str, Any]] = []
    for parent_id, sibling_ids in sorted(
        children_under_parent.items(), key=lambda item: len(item[1]), reverse=True
    ):
        if len(sibling_ids) < 2:
            continue
        parent_dev = devices_by_id[parent_id]
        common_upstreams.append(
            {
                "suspected_upstream": _device_brief(parent_dev, devices_by_id, locations),
                "impacted_sibling_count": len(sibling_ids),
                "impacted_siblings": [
                    {
                        "device_id": sid,
                        "name": devices_by_id[sid].web_name or devices_by_id[sid].name,
                        "uplink_port_number": devices_by_id[sid].uplink_port_number,
                        "location_path": _format_loc(devices_by_id[sid], locations),
                    }
                    for sid in sibling_ids
                ],
                "reason": (
                    f"{len(sibling_ids)} perangkat di bawah {parent_dev.name} bermasalah bersamaan; "
                    "periksa uplink/daya/port pada perangkat induk ini terlebih dahulu."
                ),
            }
        )

    return {
        "isp_outage_active": isp_outage_active,
        "total_active_alerts": len(alerts),
        "clusters": clusters,
        "common_upstreams": common_upstreams,
        "independent_alerts": independent_alerts,
    }


def format_rca_context_summary(rca: dict[str, Any]) -> str:
    """Memformat ringkasan klaster RCA menjadi markdown singkat untuk konteks prompt live."""
    clusters = rca.get("clusters") or []
    common_upstreams = rca.get("common_upstreams") or []
    isp_outage = bool(rca.get("isp_outage_active"))
    if not clusters and not common_upstreams and not isp_outage:
        return ""

    lines: list[str] = ["### Analisis Korelasi & Akar Masalah (RCA Topologi)"]
    if isp_outage:
        lines.append(
            "- **Gangguan ISP Aktif:** Gateway lokal terdeteksi aktif tetapi target internet publik gagal. "
            "Prioritaskan pengecekan jalur WAN/modem ISP sebelum menindak alert layanan eksternal."
        )
    for item in common_upstreams[:5]:
        up = item["suspected_upstream"]
        lines.append(
            f"- **Dugaan Titik Temu Hulu:** `{up['name']}` ({up['location_path']}) — "
            f"{item['impacted_sibling_count']} perangkat di bawahnya bermasalah bersamaan."
        )
    for idx, cl in enumerate(clusters[:8], start=1):
        root = cl["root_device"]
        ds_names = [d["name"] for d in cl["downstream_impacts"][:6]]
        ds_suffix = ""
        if ds_names:
            extra = len(cl["downstream_impacts"]) - len(ds_names)
            ds_suffix = f" | Dampak hilir ({cl['downstream_count']}): {', '.join(ds_names)}" + (
                f" (+{extra} lainnya)" if extra > 0 else ""
            )
        lines.append(
            f"{idx}. **Akar Masalah:** `{root['name']}` ({root['kind']}) — Lokasi: {root['location_path']} "
            f"| Uplink: {root['uplink_summary']}{ds_suffix}"
        )
    return "\n".join(lines)


def _match_target_device(
    devices: list[Device], device_id: int | None, device_query: str
) -> Device | None:
    if device_id is not None:
        return next((d for d in devices if d.id == device_id), None)
    needle = device_query.strip().lower()
    if not needle:
        return None
    exact = next(
        (
            d
            for d in devices
            if needle in {d.name.lower(), (d.web_name or "").lower(), (d.address or "").lower()}
        ),
        None,
    )
    if exact is not None:
        return exact
    return next(
        (
            d
            for d in devices
            if needle in d.name.lower()
            or needle in (d.web_name or "").lower()
            or needle in (d.address or "").lower()
        ),
        None,
    )


def _build_device_trace(
    target: Device,
    devices: list[Device],
    devices_by_id: dict[int, Device],
    locations: dict[int, Location],
    impacted_ids: set[int],
) -> dict[str, Any]:
    # Telusuri jalur hulu dari target -> gateway/ISP (dibalik agar berurutan dari ISP -> Target)
    chain: list[dict[str, Any]] = []
    visited: set[int] = set()
    cursor: Device | None = target
    while cursor is not None and cursor.id not in visited:
        visited.add(cursor.id)
        parent_id, rel_kind = _upstream_parent_id(cursor, devices_by_id)
        chain.append(
            {
                "device_id": cursor.id,
                "name": cursor.web_name or cursor.name,
                "kind": cursor.kind,
                "address": cursor.address or "",
                "location_path": _format_loc(cursor, locations),
                "uplink_relation": rel_kind or ("isp" if cursor.uplink_type == "isp" else "none"),
                "uplink_port_number": cursor.uplink_port_number,
                "uplink_media": cursor.uplink_media or "lan",
                "currently_impacted": cursor.id in impacted_ids,
            }
        )
        cursor = devices_by_id.get(parent_id) if parent_id is not None else None
    chain.reverse()

    # Telusuri radius dampak hilir (fisik via uplink_device_id & VM via parent_device_id)
    children_map: dict[int, list[Device]] = {}
    for dev in devices:
        if dev.uplink_device_id is not None:
            children_map.setdefault(dev.uplink_device_id, []).append(dev)
        if dev.parent_device_id is not None:
            children_map.setdefault(dev.parent_device_id, []).append(dev)

    queue: deque[int] = deque([target.id])
    seen: set[int] = {target.id}
    blast_physical: list[dict[str, Any]] = []
    blast_services: list[dict[str, Any]] = []
    affected_rooms: set[str] = {_format_loc(target, locations)}
    while queue:
        cur_id = queue.popleft()
        for child in children_map.get(cur_id, []):
            if child.id in seen:
                continue
            seen.add(child.id)
            queue.append(child.id)
            loc_str = _format_loc(child, locations)
            affected_rooms.add(loc_str)
            entry = {
                "device_id": child.id,
                "name": child.web_name or child.name,
                "kind": child.kind,
                "location_path": loc_str,
                "currently_impacted": child.id in impacted_ids,
            }
            if child.kind in {"linux_server", "windows_server", "website"}:
                blast_services.append(entry)
            else:
                blast_physical.append(entry)

    return {
        "target": _device_brief(target, devices_by_id, locations),
        "upstream_path": chain,
        "downstream_blast_radius": {
            "physical_devices": blast_physical,
            "services_and_vms": blast_services,
            "total_downstream": len(blast_physical) + len(blast_services),
            "affected_rooms": sorted(affected_rooms),
        },
    }


class DiagnoseRcaInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_id: int | None = Field(
        default=None,
        ge=1,
        description="ID perangkat fokus untuk melacak jalur hulu & dampak hilir (opsional).",
    )
    device_query: str = Field(
        default="",
        max_length=160,
        description="Nama perangkat/website atau IP fokus bila ID belum diketahui (opsional).",
    )


def build_rca_tools(db: Session, collector: AgentTurnCollector) -> list[BaseTool]:
    """Membangun tool Root-Cause Analysis (RCA) & pelacakan topologi hulu-hilir."""

    def diagnose_incident_root_cause(
        device_id: int | None = None,
        device_query: str = "",
    ) -> str:
        rca = analyze_incident_clusters(db)
        result: dict[str, Any] = {"ok": True, "incident_clusters": rca}

        if device_id is not None or device_query.strip():
            devices = list(db.scalars(select(Device).where(Device.archived_at.is_(None))))
            devices_by_id = {d.id: d for d in devices}
            locations = {loc.id: loc for loc in db.scalars(select(Location))}
            target = _match_target_device(devices, device_id, device_query)
            if target is None:
                collector.add_step(
                    "diagnose_incident_root_cause",
                    f"Melacak akar masalah '{device_query or device_id}'",
                    status="failed",
                    summary="Perangkat/website tidak ditemukan di inventori.",
                )
                return json.dumps(
                    {
                        "ok": False,
                        "error": f"Perangkat atau website '{device_query or device_id}' tidak ditemukan.",
                        "incident_clusters": rca,
                    },
                    ensure_ascii=False,
                )
            impacted_ids = {
                cl["root_device"]["device_id"] for cl in rca["clusters"]
            } | {
                ds["device_id"]
                for cl in rca["clusters"]
                for ds in cl["downstream_impacts"]
            }
            result["device_trace"] = _build_device_trace(
                target, devices, devices_by_id, locations, impacted_ids
            )
            label = f"Melacak RCA & jalur topologi {target.web_name or target.name}"
            ds_total = result["device_trace"]["downstream_blast_radius"]["total_downstream"]
            summary = f"{len(rca['clusters'])} klaster aktif, {ds_total} aset hilir terpetakan."
        else:
            label = "Menganalisis klaster akar masalah (RCA) global"
            summary = (
                f"{len(rca['clusters'])} klaster akar masalah, "
                f"{len(rca['common_upstreams'])} dugaan titik temu hulu."
            )

        collector.add_step("diagnose_incident_root_cause", label, status="completed", summary=summary)
        return json.dumps(result, ensure_ascii=False)

    return [
        StructuredTool.from_function(
            func=diagnose_incident_root_cause,
            name="diagnose_incident_root_cause",
            description=(
                "Melakukan Root-Cause Analysis (RCA) otomatis dengan mengkorelasikan alert aktif "
                "terhadap pohon topologi (Hypervisor->VM & Router->Switch->AP/CCTV) beserta lokasi ruangan."
            ),
            args_schema=DiagnoseRcaInput,
        )
    ]
