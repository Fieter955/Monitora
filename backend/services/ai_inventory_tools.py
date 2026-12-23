"""Tool Read-Only inventori perangkat, lokasi, profil kredensial, dan pencarian SOP untuk Agent AI."""

import json
from typing import Any, Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from ai.vectorstore import embed_query, search_similar_chunks_sync
from core.config import settings
from models.credential import CredentialProfile
from models.device import Device, DeviceKind
from models.location import Location
from models.network import NetworkPort
from services.ai_telemetry_tools import AgentTurnCollector
from services.device import NETWORK_PORT_KINDS, PHYSICAL_KINDS, SERVICE_KINDS


def _build_location_path_map(db: Session) -> dict[int, str]:
    locations = list(db.scalars(select(Location).order_by(Location.sort_order, Location.name)))
    by_id = {loc.id: loc for loc in locations}
    cache: dict[int, str] = {}

    def resolve(loc_id: int) -> str:
        if loc_id in cache:
            return cache[loc_id]
        loc = by_id.get(loc_id)
        if loc is None:
            return ""
        parts = [loc.name]
        parent = by_id.get(loc.parent_id) if loc.parent_id else None
        while parent is not None:
            parts.append(parent.name)
            parent = by_id.get(parent.parent_id) if parent.parent_id else None
        path = " / ".join(reversed(parts))
        cache[loc_id] = path
        return path

    for loc in locations:
        resolve(loc.id)
    return cache


class ListInventoryInput(BaseModel):
    scope: Literal["all", "website", "network", "physical", "mapped", "stock"] = Field(
        default="all",
        description="Filter cakupan: all, website, network, physical, mapped, atau stock.",
    )
    kind: str = Field(
        default="",
        description="Filter jenis spesifik (misal: hypervisor, router, switch, access_point, cctv, linux_server, windows_server).",
    )
    search: str = Field(
        default="",
        description="Kata kunci pencarian nama, nama web, model, atau IP.",
    )
    is_active: bool | None = Field(
        default=None,
        description="Filter status aktif (True/False), kosongkan untuk semua.",
    )


class GetDeviceDetailInput(BaseModel):
    device_id: int | None = Field(default=None, description="ID perangkat/website.")
    name_or_ip: str = Field(default="", description="Nama perangkat, nama website, atau alamat IP.")


class SearchKnowledgeInput(BaseModel):
    query: str = Field(min_length=2, description="Kata kunci pencarian dokumen SOP/panduan Monitora.")


def build_inventory_tools(db: Session, collector: AgentTurnCollector) -> list[BaseTool]:
    """Membangun tool read-only inventori Monitora dan pencarian RAG tambahan."""

    def list_inventory_devices(
        scope: Literal["all", "website", "network", "physical", "mapped", "stock"] = "all",
        kind: str = "",
        search: str = "",
        is_active: bool | None = None,
    ) -> str:
        devices = list(
            db.scalars(select(Device).where(Device.archived_at.is_(None)).order_by(Device.name))
        )
        loc_map = _build_location_path_map(db)
        device_by_id = {d.id: d for d in devices}

        used_ports_count: dict[int, int] = {}
        for d in devices:
            if d.uplink_device_id is not None:
                used_ports_count[d.uplink_device_id] = used_ports_count.get(d.uplink_device_id, 0) + 1

        needle = search.strip().lower()
        kind_filter = kind.strip().lower()
        items: list[dict[str, Any]] = []

        for d in devices:
            if scope == "website" and d.kind not in SERVICE_KINDS:
                continue
            if scope == "network" and d.kind not in NETWORK_PORT_KINDS:
                continue
            if scope == "physical" and d.kind not in PHYSICAL_KINDS:
                continue
            if scope == "mapped" and d.room_id is None:
                continue
            if scope == "stock" and d.room_id is not None:
                continue
            if kind_filter and d.kind != kind_filter:
                continue
            if is_active is not None and d.is_active != is_active:
                continue
            if needle:
                haystack = " ".join(
                    [d.name, d.web_name or "", d.model_name or "", d.address or "", d.asset_tag or ""]
                ).lower()
                if needle not in haystack:
                    continue

            parent = device_by_id.get(d.parent_device_id) if d.parent_device_id else None
            uplink = device_by_id.get(d.uplink_device_id) if d.uplink_device_id else None
            loc_label = loc_map.get(d.room_id, "") if d.room_id else "Stok"
            items.append(
                {
                    "id": d.id,
                    "name": d.name,
                    "web_name": d.web_name or "",
                    "kind": d.kind,
                    "model_name": d.model_name or "",
                    "address": d.address or "",
                    "location": loc_label,
                    "room_id": d.room_id,
                    "parent_device_id": d.parent_device_id,
                    "parent_name": parent.name if parent else "",
                    "uplink_type": d.uplink_type or "",
                    "uplink_device_id": d.uplink_device_id,
                    "uplink_device_name": uplink.name if uplink else "",
                    "uplink_port_number": d.uplink_port_number,
                    "uplink_media": d.uplink_media or "lan",
                    "port_count": d.port_count,
                    "used_ports": used_ports_count.get(d.id, 0),
                    "prometheus_job": d.prometheus_job,
                    "is_active": d.is_active,
                }
            )

        collector.add_step(
            "list_inventory_devices",
            f"Memeriksa daftar inventori ({scope})",
            status="completed",
            summary=f"Ditemukan {len(items)} perangkat/layanan.",
        )
        return json.dumps(
            {"total": len(items), "items": items[:60], "truncated": len(items) > 60},
            ensure_ascii=False,
        )

    def get_device_detail(device_id: int | None = None, name_or_ip: str = "") -> str:
        devices = list(
            db.scalars(select(Device).where(Device.archived_at.is_(None)).order_by(Device.name))
        )
        target: Device | None = None
        if device_id is not None:
            target = next((d for d in devices if d.id == device_id), None)
        elif name_or_ip.strip():
            needle = name_or_ip.strip().lower()
            target = next(
                (
                    d
                    for d in devices
                    if needle in {d.name.lower(), (d.web_name or "").lower(), (d.address or "").lower()}
                ),
                None,
            ) or next(
                (
                    d
                    for d in devices
                    if needle in d.name.lower()
                    or needle in (d.web_name or "").lower()
                    or needle in (d.address or "").lower()
                ),
                None,
            )

        if target is None:
            collector.add_step(
                "get_device_detail",
                f"Mencari detail '{name_or_ip or device_id}'",
                status="failed",
                summary="Perangkat/Website tidak ditemukan.",
            )
            return json.dumps({"ok": False, "error": "Perangkat atau Website tidak ditemukan."})

        loc_map = _build_location_path_map(db)
        cred = db.get(CredentialProfile, target.credential_profile_id) if target.credential_profile_id else None
        children = [d for d in devices if d.uplink_device_id == target.id]
        vms = [d for d in devices if d.parent_device_id == target.id]
        occupied_ports = sorted(
            d.uplink_port_number for d in children if d.uplink_port_number is not None
        )
        free_ports: list[int] = []
        if target.port_count:
            occupied_set = set(occupied_ports)
            free_ports = [p for p in range(1, target.port_count + 1) if p not in occupied_set][:32]

        snmp_ports = list(
            db.scalars(
                select(NetworkPort)
                .where(NetworkPort.device_id == target.id)
                .order_by(NetworkPort.if_index, NetworkPort.name)
            )
        )
        collector.add_step(
            "get_device_detail",
            f"Membaca detail {target.web_name or target.name}",
            status="completed",
            summary=f"Jenis {target.kind}, {len(children)} hilir, {len(vms)} VM.",
        )
        return json.dumps(
            {
                "ok": True,
                "id": target.id,
                "name": target.name,
                "kind": target.kind,
                "model_name": target.model_name or "",
                "address": target.address or "",
                "web_name": target.web_name or "",
                "web_url": target.web_url or "",
                "asset_tag": target.asset_tag,
                "notes": target.notes or "",
                "is_active": target.is_active,
                "room_id": target.room_id,
                "location": loc_map.get(target.room_id, "") if target.room_id else "Stok",
                "parent_device_id": target.parent_device_id,
                "hypervisor_host": target.hypervisor_host or "",
                "network_role": target.network_role,
                "port_count": target.port_count,
                "occupied_ports": occupied_ports,
                "free_ports": free_ports,
                "uplink_type": target.uplink_type or "",
                "uplink_media": target.uplink_media or "lan",
                "uplink_device_id": target.uplink_device_id,
                "uplink_port_number": target.uplink_port_number,
                "isp_name": target.isp_name or "",
                "wan_if_name": target.wan_if_name or "",
                "prometheus_job": target.prometheus_job,
                "prometheus_target": target.prometheus_target,
                "stream_url": target.stream_url or "",
                "credential_profile": (
                    {"id": cred.id, "name": cred.name, "kind": cred.kind} if cred else None
                ),
                "downstream_devices": [
                    {
                        "id": c.id,
                        "name": c.name,
                        "kind": c.kind,
                        "port_number": c.uplink_port_number,
                    }
                    for c in children
                ],
                "hosted_vms": [
                    {
                        "id": vm.id,
                        "name": vm.web_name or vm.name,
                        "kind": vm.kind,
                        "address": vm.address,
                    }
                    for vm in vms
                ],
                "observed_snmp_ports": [
                    {
                        "name": p.name,
                        "oper_status": p.oper_status,
                        "admin_status": p.admin_status,
                        "speed_bps": p.speed_bps,
                    }
                    for p in snmp_ports[:24]
                ],
            },
            ensure_ascii=False,
        )

    def list_locations_and_credentials() -> str:
        loc_map = _build_location_path_map(db)
        locations = list(db.scalars(select(Location).order_by(Location.sort_order, Location.name)))
        hypervisors = list(
            db.scalars(
                select(Device)
                .where(
                    Device.kind == DeviceKind.HYPERVISOR.value,
                    Device.archived_at.is_(None),
                )
                .order_by(Device.name)
            )
        )
        credentials = list(
            db.scalars(select(CredentialProfile).order_by(CredentialProfile.name))
        )
        collector.add_step(
            "list_locations_and_credentials",
            "Membaca lokasi, server fisik induk, & profil kredensial",
            status="completed",
            summary=(
                f"{len(locations)} lokasi, {len(hypervisors)} server fisik, "
                f"{len(credentials)} profil kredensial."
            ),
        )
        return json.dumps(
            {
                "locations": [
                    {
                        "id": loc.id,
                        "name": loc.name,
                        "kind": loc.kind,
                        "path": loc_map.get(loc.id, loc.name),
                        "assignable_for_device": loc.kind in {"room", "floor"},
                    }
                    for loc in locations
                ],
                "hypervisors": [
                    {
                        "id": h.id,
                        "name": h.name,
                        "address": h.address or "",
                        "room_id": h.room_id,
                        "location": loc_map.get(h.room_id, "") if h.room_id else "Stok",
                    }
                    for h in hypervisors
                ],
                "credential_profiles": [
                    {"id": c.id, "name": c.name, "kind": c.kind}
                    for c in credentials
                ],
            },
            ensure_ascii=False,
        )

    async def search_knowledge_docs(query: str) -> str:
        query_vector = await embed_query(query)
        chunks = await run_in_threadpool(
            search_similar_chunks_sync, db, query_vector, settings.rag_top_k
        )
        for chunk in chunks:
            collector.add_source(chunk)
        collector.add_step(
            "search_knowledge_docs",
            f"Mencari SOP/panduan: '{query[:40]}'",
            status="completed",
            summary=f"{len(chunks)} referensi ditemukan.",
        )
        return json.dumps(
            [
                {
                    "filename": c.filename,
                    "heading_hierarchy": c.heading_hierarchy,
                    "content": c.content[:800],
                }
                for c in chunks
            ],
            ensure_ascii=False,
        )

    return [
        StructuredTool.from_function(
            func=list_inventory_devices,
            name="list_inventory_devices",
            description="Mencari dan memfilter daftar Website/VM serta Perangkat fisik/jaringan di Monitora.",
            args_schema=ListInventoryInput,
        ),
        StructuredTool.from_function(
            func=get_device_detail,
            name="get_device_detail",
            description=(
                "Membaca detail lengkap satu Website/VM atau Perangkat termasuk nomor port terpakai vs kosong, "
                "VM aktif, perangkat hilir, profil kredensial, dan port SNMP."
            ),
            args_schema=GetDeviceDetailInput,
        ),
        StructuredTool.from_function(
            func=list_locations_and_credentials,
            name="list_locations_and_credentials",
            description=(
                "Mengambil daftar lokasi (Gedung/Lantai/Ruangan dengan room_id), "
                "daftar Server Fisik induk (hypervisor), dan daftar profil kredensial SNMP/RTSP (tanpa secret)."
            ),
        ),
        StructuredTool.from_function(
            coroutine=search_knowledge_docs,
            name="search_knowledge_docs",
            description="Mencari dokumen panduan fitur Monitora dan SOP internal tambahan di pgvector.",
            args_schema=SearchKnowledgeInput,
        ),
    ]
