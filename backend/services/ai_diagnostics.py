"""Tool diagnostik live probe berlapis (ICMP, Exporter, HTTP, RTSP, SNMP) dengan proteksi anti-SSRF."""

import json
from typing import Any

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device, DeviceKind
from models.location import Location
from models.network import NetworkPort
from services.ai_telemetry_tools import AgentTurnCollector
from services.device import SERVICE_KINDS
from services.network_sync import credentials_for, device_health
from services.operations import location_path
from services.probes import (
    ProbeResult,
    exporter_probe,
    http_blackbox_probe,
    icmp_probe,
    rtsp_probe,
    tcp_probe,
)


def _probe_dict(result: ProbeResult) -> dict[str, Any]:
    data: dict[str, Any] = {
        "reachable": result.reachable,
        "status": result.status,
        "reason": result.reason,
        "latency_ms": result.latency_ms,
    }
    if result.http_status_code is not None:
        data["http_status_code"] = result.http_status_code
    if result.ssl_expiry_days is not None:
        data["ssl_expiry_days"] = result.ssl_expiry_days
    return data


def _resolve_registered_device(
    db: Session,
    device_id: int | None,
    name_or_ip: str,
) -> Device | None:
    """Hanya mengizinkan target Device aktif di database Monitora (proteksi anti-SSRF)."""
    devices = list(db.scalars(select(Device).where(Device.archived_at.is_(None))))
    if device_id is not None:
        return next((d for d in devices if d.id == device_id), None)
    needle = name_or_ip.strip().lower()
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


def _probe_service_device(
    device: Device,
    db: Session,
    locations: dict[int, Location],
) -> tuple[dict[str, Any], str]:
    checks: dict[str, Any] = {}
    icmp_res: ProbeResult | None = None
    exp_res: ProbeResult | None = None
    http_res: ProbeResult | None = None

    if device.address:
        icmp_res = icmp_probe(device.address)
        checks["icmp"] = _probe_dict(icmp_res)

    if device.prometheus_job in {"node", "windows"}:
        default_port = 9100 if device.prometheus_job == "node" else 9182
        target = (
            device.prometheus_target
            if device.prometheus_target and device.prometheus_target != "not-monitored"
            else device.address
        )
        if target:
            exp_res = exporter_probe(target, default_port)
            checks["exporter"] = _probe_dict(exp_res)

    if device.web_url:
        http_res = http_blackbox_probe(device.web_url)
        checks["http"] = _probe_dict(http_res)

    if device.parent_device_id:
        parent = db.get(Device, device.parent_device_id)
        if parent is not None and parent.archived_at is None:
            parent_health = device_health(parent, db)
            checks["parent_hypervisor"] = {
                "device_id": parent.id,
                "name": parent.name,
                "location_path": " / ".join(location_path(parent.room_id, locations)) or parent.location,
                "status": parent_health.status,
                "reason": parent_health.reason,
            }

    if icmp_res and not icmp_res.reachable and (exp_res is None or not exp_res.reachable):
        verdict = (
            "VM/Server tidak merespons ping maupun exporter. Periksa kondisi power/OS VM pada "
            "Server Fisik induk atau jalur switch/VLAN menuju IP ini."
        )
    elif exp_res and not exp_res.reachable and (icmp_res is None or icmp_res.reachable):
        verdict = (
            "Server merespons ping ICMP, tetapi agent exporter tidak dapat dijangkau. "
            "Periksa service node_exporter/windows_exporter dan aturan firewall port metrik."
        )
    elif http_res and not http_res.reachable:
        status_note = f" (HTTP {http_res.http_status_code})" if http_res.http_status_code else ""
        verdict = (
            f"Jaringan/VM terpantau hidup, tetapi layanan HTTP gagal{status_note}. "
            "Masalah mengarah ke web server (Nginx/Apache/IIS), proses aplikasi, atau database."
        )
    elif http_res and http_res.ssl_expiry_days is not None and http_res.ssl_expiry_days < 14:
        verdict = (
            f"Layanan web saat ini aktif, namun sertifikat SSL segera berakhir "
            f"({http_res.ssl_expiry_days:.1f} hari lagi)."
        )
    elif not checks:
        verdict = "Tidak ada alamat IP/URL/target monitoring terdaftar pada layanan ini untuk diuji."
    else:
        verdict = "Seluruh pemeriksaan live (ping/exporter/HTTP sesuai konfigurasi) merespons normal."

    return checks, verdict


def _probe_cctv_device(device: Device, db: Session) -> tuple[dict[str, Any], str]:
    checks: dict[str, Any] = {}
    icmp_res: ProbeResult | None = None
    rtsp_res: ProbeResult | None = None

    if device.address:
        icmp_res = icmp_probe(device.address)
        checks["icmp"] = _probe_dict(icmp_res)

    if device.stream_url:
        creds = credentials_for(device, db)
        # Jangan pernah menyalin dict creds (username/password) ke hasil JSON tool.
        rtsp_res = rtsp_probe(device.stream_url, creds)
        checks["rtsp"] = _probe_dict(rtsp_res)
    elif device.address:
        rtsp_res = tcp_probe(device.address, 554)
        checks["rtsp_tcp_554"] = _probe_dict(rtsp_res)

    if icmp_res and not icmp_res.reachable:
        verdict = (
            "Kamera CCTV tidak merespons ping ICMP. Periksa daya (adaptor/PoE switch) "
            "dan fisik kabel LAN menuju kamera."
        )
    elif rtsp_res and rtsp_res.status == "auth_failed":
        verdict = (
            "Kamera aktif di jaringan, tetapi autentikasi RTSP ditolak (HTTP/RTSP 401). "
            "Perbarui profil kredensial RTSP kamera di Monitora (password tidak ditampilkan demi keamanan)."
        )
    elif rtsp_res and rtsp_res.status != "streaming" and not (
        "rtsp_tcp_554" in checks and rtsp_res.reachable
    ):
        verdict = (
            "Kamera merespons ping ICMP, tetapi handshake stream RTSP/port 554 gagal. "
            "Lakukan restart daemon RTSP atau reboot kamera."
        )
    else:
        verdict = "Kamera CCTV terjangkau dan layanan RTSP merespons normal."

    return checks, verdict


def _probe_network_or_physical_device(
    device: Device,
    db: Session,
) -> tuple[dict[str, Any], str]:
    checks: dict[str, Any] = {}
    icmp_res: ProbeResult | None = None
    exp_res: ProbeResult | None = None

    if device.address:
        icmp_res = icmp_probe(device.address)
        checks["icmp"] = _probe_dict(icmp_res)

    if device.prometheus_job in {"node", "windows"} and device.address:
        default_port = 9100 if device.prometheus_job == "node" else 9182
        target = (
            device.prometheus_target
            if device.prometheus_target and device.prometheus_target != "not-monitored"
            else device.address
        )
        exp_res = exporter_probe(target, default_port)
        checks["exporter"] = _probe_dict(exp_res)

    health = device_health(device, db)
    raw_ports = {
        p.id: p
        for p in db.scalars(select(NetworkPort).where(NetworkPort.device_id == device.id))
    }
    disconnected_ports: list[str] = []
    unexpected_ports: list[str] = []
    error_ports: list[dict[str, Any]] = []
    saturated_ports: list[dict[str, Any]] = []

    for port_read in health.ports:
        if port_read.condition == "disconnected":
            disconnected_ports.append(port_read.name)
        elif port_read.condition == "unexpected_active":
            unexpected_ports.append(port_read.name)
        if port_read.utilization_percent is not None and port_read.utilization_percent >= 80:
            saturated_ports.append(
                {"name": port_read.name, "utilization_percent": port_read.utilization_percent}
            )
        raw = raw_ports.get(port_read.id)
        if raw and ((raw.errors_in or 0) > 0 or (raw.errors_out or 0) > 0):
            error_ports.append(
                {
                    "name": raw.name,
                    "errors_in": raw.errors_in or 0,
                    "errors_out": raw.errors_out or 0,
                }
            )

    checks["device_health"] = {
        "status": health.status,
        "reason": health.reason,
        "issues": [{"code": i.code, "severity": i.severity, "title": i.title} for i in health.issues],
    }
    if health.ports:
        checks["snmp_ports_summary"] = {
            "total_ports": len(health.ports),
            "required_down": disconnected_ports,
            "unexpected_active": unexpected_ports,
            "ports_with_errors": error_ports[:12],
            "high_utilization_ports": saturated_ports[:12],
        }

    stale_codes = {"monitoring_data_stale", "monitoring_unavailable"}
    has_stale = any(i.code in stale_codes for i in health.issues)

    if icmp_res and not icmp_res.reachable:
        verdict = (
            "Perangkat tidak merespons ping ICMP. Periksa daya listrik, UPS, dan kabel uplink "
            "pada perangkat ini."
        )
    elif disconnected_ports:
        verdict = (
            f"Perangkat terjangkau, tetapi {len(disconnected_ports)} port wajib terputus "
            f"({', '.join(disconnected_ports[:4])}). Periksa kabel patch cord dan perangkat ujung seberang."
        )
    elif has_stale:
        verdict = (
            "Perangkat merespons ping, namun data sinkronisasi SNMP/LibreNMS terlambat atau tidak tersedia. "
            "Periksa network-worker dan community/kredensial SNMP."
        )
    elif exp_res and not exp_res.reachable:
        verdict = (
            "Host merespons ping, tetapi exporter metrik belum dapat dijangkau. "
            "Periksa service exporter dan firewall."
        )
    elif error_ports:
        verdict = (
            f"Perangkat aktif, tetapi terdeteksi error paket pada {len(error_ports)} port SNMP "
            "(periksa kualitas kabel/SFP atau duplex mismatch)."
        )
    elif unexpected_ports:
        verdict = (
            f"Perangkat aktif, namun {len(unexpected_ports)} port cadangan tiba-tiba aktif "
            f"({', '.join(unexpected_ports[:4])}). Konfirmasikan apakah perangkat baru resmi."
        )
    else:
        verdict = "Perangkat terjangkau dan pemeriksaan kesehatan aktif tidak menemukan gangguan."

    return checks, verdict


class LiveProbeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_id: int | None = Field(
        default=None,
        ge=1,
        description="ID perangkat atau website yang terdaftar di Monitora.",
    )
    name_or_ip: str = Field(
        default="",
        max_length=160,
        description="Nama perangkat, nama website, atau IP terdaftar di Monitora.",
    )


def build_diagnostic_tools(db: Session, collector: AgentTurnCollector) -> list[BaseTool]:
    """Membangun tool live diagnostic probe read-only yang aman dari SSRF."""

    def run_live_device_probe(
        device_id: int | None = None,
        name_or_ip: str = "",
    ) -> str:
        device = _resolve_registered_device(db, device_id, name_or_ip)
        if device is None:
            collector.add_step(
                "run_live_device_probe",
                f"Uji koneksi live '{name_or_ip or device_id}'",
                status="failed",
                summary="Target tidak terdaftar di inventori Monitora (dibatasi demi keamanan).",
            )
            return json.dumps(
                {
                    "ok": False,
                    "error": (
                        "Target tidak ditemukan di inventori perangkat Monitora. "
                        "Live probe hanya diizinkan ke perangkat/website resmi yang terdaftar."
                    ),
                },
                ensure_ascii=False,
            )

        locations = {loc.id: loc for loc in db.scalars(select(Location))}
        loc_label = " / ".join(location_path(device.room_id, locations)) or device.location or "Stok"
        label = f"Uji live probe {device.web_name or device.name}"

        if device.kind in SERVICE_KINDS:
            checks, verdict = _probe_service_device(device, db, locations)
        elif device.kind == DeviceKind.CCTV.value:
            checks, verdict = _probe_cctv_device(device, db)
        else:
            checks, verdict = _probe_network_or_physical_device(device, db)

        collector.add_step(
            "run_live_device_probe",
            label,
            status="completed",
            summary=verdict,
        )
        return json.dumps(
            {
                "ok": True,
                "device_id": device.id,
                "name": device.web_name or device.name,
                "kind": device.kind,
                "address": device.address or "",
                "location_path": loc_label,
                "checks": checks,
                "diagnosis_verdict": verdict,
            },
            ensure_ascii=False,
        )

    return [
        StructuredTool.from_function(
            func=run_live_device_probe,
            name="run_live_device_probe",
            description=(
                "Menjalankan uji koneksi aktif real-time (ICMP ping, Exporter 9100/9182, HTTP/SSL Blackbox, "
                "RTSP CCTV, dan error/status port SNMP) khusus ke perangkat/website terdaftar di Monitora."
            ),
            args_schema=LiveProbeInput,
        )
    ]
