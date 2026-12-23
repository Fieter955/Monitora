"""Onboarding & SNMP/Exporter Doctor: audit 5 lapis dan generator snippet CLI tanpa secret."""

import json
from typing import Literal

import httpx
from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from core.config import settings
from models.credential import CredentialProfile
from models.device import Device, DeviceKind
from schemas.ai_ops import (
    SetupCheckItemRead,
    SetupCliSnippetRead,
    SetupDoctorReportResponse,
)
from services.ai_diagnostics import _resolve_registered_device
from services.ai_telemetry_tools import AgentTurnCollector
from services.device import NETWORK_PORT_KINDS, SERVICE_KINDS, get_device_or_404
from services.librenms import LibreNMSUnavailable, librenms_client
from services.network_sync import credentials_for
from services.probes import exporter_probe, http_blackbox_probe, icmp_probe, rtsp_probe, tcp_probe
from services.prometheus import prometheus_client

_snmp_http_client = httpx.Client(timeout=5.0)


def _probe_snmp_exporter(address: str, timeout: float = 5.0) -> tuple[bool, str, int | None]:
    """Menguji handshake SNMPv2c melalui container snmp-exporter tanpa membaca secret community."""
    url = f"{settings.snmp_exporter_url.rstrip('/')}/snmp"
    try:
        response = _snmp_http_client.get(
            url,
            params={"target": address, "auth": "office_v2", "module": "system"},
            timeout=timeout,
        )
    except httpx.HTTPError as exc:
        return (
            False,
            f"Endpoint snmp-exporter tidak dapat dijangkau dari backend ({type(exc).__name__}).",
            None,
        )

    if response.status_code == 200 and (
        "sysUpTime" in response.text or "sysDescr" in response.text
    ):
        return True, "SNMP Exporter (auth office_v2) berhasil membaca OID system.", 200

    if response.status_code == 200:
        return (
            False,
            "snmp-exporter merespons HTTP 200, tetapi metrik OID system kosong.",
            200,
        )

    return (
        False,
        (
            f"snmp-exporter mengembalikan HTTP {response.status_code}. Kemungkinan SNMP belum aktif, "
            "community string tidak cocok, UDP 161 terblokir, atau IP server terkena SRC-NAT."
        ),
        response.status_code,
    )


def _check_inventory_config(device: Device, cred: CredentialProfile | None) -> list[SetupCheckItemRead]:
    checks: list[SetupCheckItemRead] = []
    issues: list[str] = []
    recs: list[str] = []

    if device.room_id is None and device.kind not in SERVICE_KINDS:
        issues.append("masih berstatus Stok (belum ditempatkan di ruangan/peta)")
        recs.append("Tempatkan perangkat ke Ruangan/Lantai agar pemantauan aktif.")
    if not device.is_active:
        issues.append("status pemantauan sedang Nonaktif")
        recs.append("Aktifkan toggle Pemantauan Aktif pada form perangkat.")
    if device.kind != DeviceKind.WEBSITE.value and not device.address.strip():
        issues.append("alamat IP belum diisi")
        recs.append("Isi alamat IP perangkat agar ping/SNMP/exporter dapat berjalan.")
    if device.kind == DeviceKind.WEBSITE.value and not device.web_url.strip():
        issues.append("URL website belum diisi")
        recs.append("Isi URL http:// atau https:// pada layanan website.")

    if issues:
        checks.append(
            SetupCheckItemRead(
                layer="inventory_config",
                title="1. Konfigurasi Inventori & Target",
                status="fail" if not device.address.strip() and device.kind != DeviceKind.WEBSITE.value else "warn",
                detail="Perangkat " + ", ".join(issues) + ".",
                recommendation=" ".join(recs),
            )
        )
    else:
        checks.append(
            SetupCheckItemRead(
                layer="inventory_config",
                title="1. Konfigurasi Inventori & Target",
                status="pass",
                detail=f"Aktif sebagai {device.kind} dengan job '{device.prometheus_job}' ({device.address or device.web_url}).",
            )
        )

    if device.kind in NETWORK_PORT_KINDS and device.prometheus_job == "icmp":
        checks.append(
            SetupCheckItemRead(
                layer="job_alignment",
                title="1b. Kesesuaian Metode Pemantauan",
                status="warn",
                detail="Perangkat jaringan memakai job 'icmp' saja sehingga grafik bandwidth, port, CPU, dan RAM tidak terekam.",
                recommendation="Ubah prometheus_job ke 'snmp' bila perangkat mendukung SNMPv2c/v3.",
            )
        )
    elif device.kind == DeviceKind.CCTV.value and cred is None and device.stream_url:
        checks.append(
            SetupCheckItemRead(
                layer="job_alignment",
                title="1b. Profil Kredensial RTSP",
                status="warn",
                detail="URL stream RTSP sudah diisi, tetapi belum ada profil kredensial RTSP terpasang.",
                recommendation="Tautkan profil kredensial RTSP bila kamera meminta autentikasi.",
            )
        )
    elif device.prometheus_job == "snmp" and cred is None:
        checks.append(
            SetupCheckItemRead(
                layer="job_alignment",
                title="1b. Profil Kredensial SNMP",
                status="warn",
                detail="Job 'snmp' aktif, tetapi profil kredensial SNMP untuk LibreNMS belum dipilih.",
                recommendation="Pilih profil kredensial SNMPv2c/v3 agar inventaris port LibreNMS ikut tersinkron.",
            )
        )
    return checks


def _check_librenms_layer(device: Device) -> SetupCheckItemRead:
    if not settings.enable_librenms or device.kind not in NETWORK_PORT_KINDS:
        return SetupCheckItemRead(
            layer="librenms_sync",
            title="4. Sinkronisasi Port LibreNMS",
            status="skip",
            detail="Pemeriksaan LibreNMS tidak berlaku untuk jenis perangkat atau profil deployment ini.",
        )
    if not librenms_client.configured:
        return SetupCheckItemRead(
            layer="librenms_sync",
            title="4. Sinkronisasi Port LibreNMS",
            status="warn",
            detail="LIBRENMS_API_TOKEN belum dikonfigurasi pada backend.",
            recommendation="Isi token API LibreNMS di .env bila membutuhkan pemantauan per-port.",
        )
    try:
        if not device.librenms_device_id:
            existing_id = librenms_client.find_device_by_hostname(device.address) if device.address else None
            if existing_id is not None:
                return SetupCheckItemRead(
                    layer="librenms_sync",
                    title="4. Sinkronisasi Port LibreNMS",
                    status="warn",
                    detail=f"Perangkat sudah terdaftar di LibreNMS (ID {existing_id}) tetapi belum tertaut di database Monitora.",
                    recommendation="Tautkan ulang atau jalankan sinkronisasi perangkat dari halaman Perangkat.",
                )
            return SetupCheckItemRead(
                layer="librenms_sync",
                title="4. Sinkronisasi Port LibreNMS",
                status="warn",
                detail="Perangkat belum terdaftar di LibreNMS.",
                recommendation="Tunggu siklus network-worker berikutnya atau klik temukan perangkat.",
            )

        remote = librenms_client.get_device(device.librenms_device_id)
        ports = librenms_client.get_ports(device.librenms_device_id)
        snmp_disabled = str(remote.get("snmp_disable", "0")) in {"1", "true", "True"}
        if snmp_disabled:
            return SetupCheckItemRead(
                layer="librenms_sync",
                title="4. Sinkronisasi Port LibreNMS",
                status="warn",
                detail=f"Perangkat terdaftar di LibreNMS (ID {device.librenms_device_id}) dalam mode ping-only (SNMP nonaktif).",
                recommendation="Pasang profil kredensial SNMP dan lakukan rediscover di LibreNMS.",
            )
        return SetupCheckItemRead(
            layer="librenms_sync",
            title="4. Sinkronisasi Port LibreNMS",
            status="pass",
            detail=f"Tertaut di LibreNMS (ID {device.librenms_device_id}) dengan {len(ports)} interface terdeteksi.",
        )
    except LibreNMSUnavailable as exc:
        return SetupCheckItemRead(
            layer="librenms_sync",
            title="4. Sinkronisasi Port LibreNMS",
            status="fail",
            detail=str(exc),
            recommendation="Periksa status container librenms dan kecocokan community SNMP.",
        )


def _check_prometheus_layer(device: Device) -> SetupCheckItemRead:
    if device.prometheus_job == "none" or device.prometheus_target == "not-monitored":
        return SetupCheckItemRead(
            layer="prometheus_tsdb",
            title="5. Indeks Metrik Prometheus / Thanos",
            status="skip",
            detail="Perangkat diset 'none' (tidak discrape Prometheus).",
        )
    metric_name = "probe_success" if device.prometheus_job in {"icmp", "blackbox"} else "up"
    target = device.prometheus_target or device.address
    escaped_target = target.replace("\\", "\\\\").replace('"', '\\"')
    try:
        rows = prometheus_client.query(f'{metric_name}{{instance="{escaped_target}"}}')
        if not rows:
            rows = prometheus_client.query(f'{metric_name}{{device_id="{device.id}"}}')
        if not rows:
            return SetupCheckItemRead(
                layer="prometheus_tsdb",
                title="5. Indeks Metrik Prometheus / Thanos",
                status="warn",
                detail=f"Belum ada seri '{metric_name}' untuk target '{target}' di TSDB.",
                recommendation="Tunggu 30-60 detik untuk refresh HTTP SD atau cek target di Prometheus.",
            )
        val = rows[0].get("value", [None, None])[1]
        if str(val) == "1":
            return SetupCheckItemRead(
                layer="prometheus_tsdb",
                title="5. Indeks Metrik Prometheus / Thanos",
                status="pass",
                detail=f"Target aktif di TSDB ({metric_name}=1).",
            )
        return SetupCheckItemRead(
            layer="prometheus_tsdb",
            title="5. Indeks Metrik Prometheus / Thanos",
            status="fail",
            detail=f"Target tercatat di TSDB tetapi bernilai {val} (gagal scrape).",
            recommendation="Perbaiki lapisan collector/jaringan di atas agar scrape kembali 1.",
        )
    except Exception as exc:
        return SetupCheckItemRead(
            layer="prometheus_tsdb",
            title="5. Indeks Metrik Prometheus / Thanos",
            status="warn",
            detail=f"Tidak dapat menghubungi Prometheus/Thanos: {exc}",
        )


def _build_cli_snippets(
    device: Device,
    *,
    snmp_failed: bool,
    icmp_ok: bool,
    exporter_failed: bool,
) -> list[SetupCliSnippetRead]:
    server_ip = settings.monitora_server_ip.strip() or "<IP_SERVER_MONITORA>"
    snippets: list[SetupCliSnippetRead] = []
    label_hint = f"{device.model_name} {device.name}".casefold()

    if device.kind in NETWORK_PORT_KINDS:
        is_mikrotik = any(k in label_hint for k in ("mikrotik", "routeros", "rb", "ccr", "crs")) or (
            device.kind == DeviceKind.ROUTER.value
        )
        if is_mikrotik:
            snippets.append(
                SetupCliSnippetRead(
                    title="Aktifkan SNMPv2c Read-Only di MikroTik (RouterOS)",
                    platform="MikroTik RouterOS",
                    language="routeros",
                    command=(
                        '/snmp set enabled=yes contact="Admin BTP" location="Balai Teknik Pantai"\n'
                        f"/snmp community add name=<SNMP_COMMUNITY> addresses={server_ip}/32 read-access=yes\n"
                        "/snmp community disable [find name=public]\n"
                        "/snmp community print"
                    ),
                    notes="Ganti <SNMP_COMMUNITY> sesuai nilai SNMP_COMMUNITY di .env (jangan gunakan 'public').",
                )
            )
            if snmp_failed and icmp_ok:
                snippets.append(
                    SetupCliSnippetRead(
                        title="Cek IP Asal Paket SNMP (Deteksi SRC-NAT Router Antara)",
                        platform="MikroTik RouterOS",
                        language="routeros",
                        command=(
                            "/tool sniffer quick ip-protocol=udp port=161\n"
                            "# Jika paket tiba sebagai IP router perantara (mis. 12.12.12.1):\n"
                            f"/snmp community set [find name=<SNMP_COMMUNITY>] addresses={server_ip}/32,<IP_SUMBER_NAT>/32"
                        ),
                        notes="Sering terjadi saat server Monitora berada di balik NAT MikroTik perantara.",
                    )
                )
        else:
            snippets.append(
                SetupCliSnippetRead(
                    title="Checklist SNMPv2c Read-Only (Switch / AP)",
                    platform="Perangkat Jaringan",
                    language="text",
                    command=(
                        "1. Aktifkan layanan SNMP v2c (UDP port 161).\n"
                        "2. Buat community read-only sesuai <SNMP_COMMUNITY> di .env.\n"
                        f"3. Izinkan source IP server Monitora ({server_ip}).\n"
                        "4. Nonaktifkan community default 'public'/'private'."
                    ),
                )
            )

    if device.kind == DeviceKind.LINUX_SERVER.value or device.prometheus_job == "node":
        snippets.append(
            SetupCliSnippetRead(
                title="Verifikasi node_exporter & Firewall (Linux)",
                platform="Linux",
                language="bash",
                command=(
                    "sudo systemctl status prometheus-node-exporter\n"
                    "curl -s http://127.0.0.1:9100/metrics | head -n 5\n"
                    f"sudo ufw allow from {server_ip} to any port 9100 proto tcp"
                ),
                notes="Gunakan port sesuai konfigurasi target jika berbeda dari 9100.",
            )
        )

    if device.kind == DeviceKind.WINDOWS_SERVER.value or device.prometheus_job == "windows":
        snippets.append(
            SetupCliSnippetRead(
                title="Verifikasi windows_exporter & Firewall (Windows PowerShell)",
                platform="Windows PowerShell",
                language="powershell",
                command=(
                    "Get-Service windows_exporter\n"
                    "Invoke-WebRequest -UseBasicParsing http://127.0.0.1:9182/metrics | Select-Object -ExpandProperty StatusCode\n"
                    f'New-NetFirewallRule -DisplayName "Monitora Windows Exporter" -Direction Inbound -Protocol TCP -LocalPort 9182 -RemoteAddress {server_ip} -Action Allow'
                ),
                notes="Jalankan PowerShell sebagai Administrator bila service belum aktif atau port diblokir.",
            )
        )

    if device.kind == DeviceKind.CCTV.value and (exporter_failed or not device.stream_url):
        snippets.append(
            SetupCliSnippetRead(
                title="Checklist URL Stream RTSP Kamera CCTV",
                platform="CCTV / RTSP",
                language="text",
                command=(
                    f"Format URL di Monitora: rtsp://{device.address or '<IP_KAMERA>'}:554/Streaming/Channels/101\n"
                    "Aturan keamanan: JANGAN taruh username:password di dalam URL stream;\n"
                    "simpan akun kamera pada Profil Kredensial RTSP di Monitora."
                ),
            )
        )
    return snippets


def run_device_setup_doctor(db: Session, device_id: int) -> SetupDoctorReportResponse:
    """Menjalankan audit 5 lapis onboarding & SNMP/Exporter Doctor pada perangkat terdaftar."""
    device = get_device_or_404(device_id, db)
    cred = (
        db.get(CredentialProfile, device.credential_profile_id)
        if device.credential_profile_id
        else None
    )
    checks: list[SetupCheckItemRead] = _check_inventory_config(device, cred)

    icmp_ok = False
    snmp_failed = False
    exporter_failed = False

    if device.address.strip():
        icmp_res = icmp_probe(device.address)
        icmp_ok = icmp_res.reachable
        checks.append(
            SetupCheckItemRead(
                layer="reachability",
                title="2. Keterjangkauan Jaringan Dasar (ICMP)",
                status="pass" if icmp_res.reachable else "fail",
                detail=f"{icmp_res.reason}"
                + (f" ({icmp_res.latency_ms} ms)" if icmp_res.latency_ms is not None else ""),
                recommendation=""
                if icmp_res.reachable
                else "Pastikan perangkat menyala, kabel LAN/uplink terhubung, dan ICMP tidak diblokir firewall.",
            )
        )
    else:
        checks.append(
            SetupCheckItemRead(
                layer="reachability",
                title="2. Keterjangkauan Jaringan Dasar (ICMP)",
                status="skip",
                detail="Alamat IP kosong, pengujian ICMP dilewati.",
            )
        )

    if device.prometheus_job == "snmp" or (
        device.kind in NETWORK_PORT_KINDS and device.address.strip()
    ):
        if device.address.strip():
            ok, detail, _ = _probe_snmp_exporter(device.address)
            snmp_failed = not ok
            checks.append(
                SetupCheckItemRead(
                    layer="collector_probe",
                    title="3. Handshake SNMP Exporter (office_v2)",
                    status="pass" if ok else "fail",
                    detail=detail,
                    recommendation=""
                    if ok
                    else "Jalankan perintah RouterOS/SNMP di bawah dan pastikan IP server (termasuk IP NAT) diizinkan.",
                )
            )
    elif device.prometheus_job in {"node", "windows"}:
        default_port = 9100 if device.prometheus_job == "node" else 9182
        target = (
            device.prometheus_target
            if device.prometheus_target and device.prometheus_target != "not-monitored"
            else device.address
        )
        if target.strip():
            exp_res = exporter_probe(target, default_port)
            exporter_failed = not exp_res.reachable
            checks.append(
                SetupCheckItemRead(
                    layer="collector_probe",
                    title=f"3. Uji Agent Exporter (port {default_port})",
                    status="pass" if exp_res.reachable else "fail",
                    detail=exp_res.reason,
                    recommendation=""
                    if exp_res.reachable
                    else "Pastikan service exporter aktif dan firewall host mengizinkan koneksi dari server Monitora.",
                )
            )
    elif device.prometheus_job == "blackbox" or device.web_url.strip():
        http_res = http_blackbox_probe(device.web_url or f"http://{device.address}")
        exporter_failed = not http_res.reachable
        checks.append(
            SetupCheckItemRead(
                layer="collector_probe",
                title="3. Uji HTTP/SSL Blackbox",
                status="pass" if http_res.reachable else "fail",
                detail=http_res.reason,
                recommendation=""
                if http_res.reachable
                else "Periksa web server, reverse proxy, sertifikat SSL, dan firewall port 80/443.",
            )
        )
    elif device.kind == DeviceKind.CCTV.value:
        if device.stream_url.strip():
            creds = credentials_for(device, db)
            rtsp_res = rtsp_probe(device.stream_url, creds)
            exporter_failed = rtsp_res.status not in {"streaming", "auth_failed"}
            status_val: Literal["pass", "warn", "fail"] = (
                "pass"
                if rtsp_res.status == "streaming"
                else "warn"
                if rtsp_res.status == "auth_failed"
                else "fail"
            )
            checks.append(
                SetupCheckItemRead(
                    layer="collector_probe",
                    title="3. Uji Handshake RTSP CCTV",
                    status=status_val,
                    detail=rtsp_res.reason,
                    recommendation=""
                    if status_val == "pass"
                    else "Periksa profil kredensial RTSP dan pastikan port 554 terbuka.",
                )
            )
        elif device.address.strip():
            tcp_res = tcp_probe(device.address, 554)
            exporter_failed = not tcp_res.reachable
            checks.append(
                SetupCheckItemRead(
                    layer="collector_probe",
                    title="3. Uji Port RTSP 554",
                    status="warn" if tcp_res.reachable else "fail",
                    detail=f"{tcp_res.reason} · URL stream belum diisi di Monitora.",
                    recommendation="Lengkapi URL stream RTSP di pengaturan perangkat CCTV.",
                )
            )
    else:
        checks.append(
            SetupCheckItemRead(
                layer="collector_probe",
                title="3. Uji Collector Spesifik",
                status="skip",
                detail="Perangkat tidak menggunakan SNMP, Exporter, HTTP, maupun RTSP.",
            )
        )

    checks.append(_check_librenms_layer(device))
    checks.append(_check_prometheus_layer(device))

    has_fail = any(c.status == "fail" for c in checks)
    has_warn = any(c.status == "warn" for c in checks)
    overall: Literal["healthy", "warning", "broken"] = (
        "broken" if has_fail else "warning" if has_warn else "healthy"
    )
    fail_titles = [c.title for c in checks if c.status == "fail"]
    warn_titles = [c.title for c in checks if c.status == "warn"]
    if overall == "healthy":
        summary = "Seluruh lapisan konfigurasi, collector, dan indeks metrik berjalan sehat."
    elif overall == "broken":
        summary = f"Ditemukan {len(fail_titles)} kendala utama: {', '.join(fail_titles[:2])}."
    else:
        summary = f"Pemantauan berjalan sebagian dengan {len(warn_titles)} peringatan: {', '.join(warn_titles[:2])}."

    snippets = _build_cli_snippets(
        device,
        snmp_failed=snmp_failed,
        icmp_ok=icmp_ok,
        exporter_failed=exporter_failed,
    )
    suggested_prompt = (
        f"Jalankan diagnose_monitoring_setup untuk perangkat '{device.web_name or device.name}' "
        f"(ID #{device.id}), jelaskan lapisan mana yang bermasalah beserta langkah perbaikannya. "
        "Jika ada salah set prometheus_job di Monitora, siapkan kartu konfirmasi perbaikannya."
    )

    return SetupDoctorReportResponse(
        device_id=device.id,
        device_name=device.web_name or device.name,
        device_kind=device.kind,
        address=device.address,
        prometheus_job=device.prometheus_job,
        overall_status=overall,
        summary=summary,
        checks=checks,
        cli_snippets=snippets,
        suggested_ai_prompt=suggested_prompt,
    )


class SetupDoctorInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_id: int | None = Field(
        default=None,
        ge=1,
        description="ID perangkat atau website terdaftar di Monitora.",
    )
    name_or_ip: str = Field(
        default="",
        max_length=160,
        description="Nama perangkat, nama website, atau alamat IP terdaftar.",
    )


def build_setup_doctor_tools(db: Session, collector: AgentTurnCollector) -> list[BaseTool]:
    """Membangun tool Onboarding & SNMP/Exporter Doctor untuk loop Agent AI."""

    def diagnose_monitoring_setup(
        device_id: int | None = None,
        name_or_ip: str = "",
    ) -> str:
        target = _resolve_registered_device(db, device_id, name_or_ip)
        if target is None:
            collector.add_step(
                "diagnose_monitoring_setup",
                f"Audit setup '{name_or_ip or device_id}'",
                status="failed",
                summary="Perangkat tidak ditemukan di inventori Monitora.",
            )
            return json.dumps(
                {
                    "ok": False,
                    "error": "Target tidak ditemukan di inventori Monitora (audit hanya untuk perangkat terdaftar).",
                },
                ensure_ascii=False,
            )

        report = run_device_setup_doctor(db, target.id)
        collector.add_step(
            "diagnose_monitoring_setup",
            f"Audit 5-lapis setup {report.device_name}",
            status="completed",
            summary=report.summary,
        )
        return json.dumps({"ok": True, **report.model_dump()}, ensure_ascii=False)

    return [
        StructuredTool.from_function(
            func=diagnose_monitoring_setup,
            name="diagnose_monitoring_setup",
            description=(
                "Mengaudit 5 lapisan setup monitoring (Konfigurasi DB/job, ICMP, SNMP Exporter/Node/Windows Exporter/HTTP/RTSP, "
                "LibreNMS, dan Prometheus TSDB) untuk perangkat Unknown/No Data/Data Terlambat beserta snippet CLI perbaikan tanpa secret."
            ),
            args_schema=SetupDoctorInput,
        )
    ]
