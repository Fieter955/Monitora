"""Pengumpul konteks live Monitora (Konteks Layar, Klaster RCA, Alert Aktif, dan Ringkasan Sistem)."""

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.device import Device
from models.location import Location
from schemas.ai_rag import AiPageContextInput
from services.ai_incident_memory import ROOT_CAUSE_LABELS, find_similar_past_incidents
from services.ai_rca import analyze_incident_clusters, format_rca_context_summary
from services.alert_playbook import list_playbooks
from services.alert_validation import list_alert_validations
from services.monitoring import get_alerts, get_monitoring_summary
from services.operations import location_path
from services.system_runtime import format_duration_label, get_disk_usage_info
from services.system_settings import get_or_create_system_setting, list_ip_tracking_ports

logger = logging.getLogger(__name__)

PAGE_CONTEXT_DESCRIPTIONS: dict[str, str] = {
    "/": "Ringkasan Dashboard Utama (Status Perangkat, Kesehatan Internet/ISP, & Peringatan Aktif)",
    "/website": "Pemantauan Website & Server VM (Ketersediaan HTTP, Latensi, CPU, RAM, & Disk)",
    "/telemetri": "Telemetri Perangkat Jaringan (Grafik CPU, Memori, Latensi ICMP, & Trafik SNMP per Port)",
    "/peta": "Denah Lokasi & Pencari Gangguan Interaktif",
    "/perangkat": "Inventaris Perangkat, Port MikroTik/Switch, & Server",
    "/alert": "Daftar Alert Aktif & Katalog Panduan Penyelesaian",
    "/laporan": "Pusat Laporan Operasional (Tab 1: SLA/Bandwidth/Putus Koneksi, Tab 2: Pemetaan Kabel, Tab 3: Deteksi IP Baru/Hilang di Balik Hub)",
    "/pengguna": "Manajemen Akun Pengguna & Hak Akses",
    "/pengaturan": "Pengaturan Sistem Monitora (Tab 1: Penyimpanan Riwayat & Paket Retensi Data Thanos/Prometheus, Tab 2: Notifikasi Telegram, Tab 3: Pantauan IP per Port MikroTik)",
    "/asisten": "Ruang Percakapan Penuh Asisten AI Monitora",
}


def _format_page_context(db: Session, page_context: AiPageContextInput | None) -> str:
    if page_context is None:
        return ""
    lines: list[str] = []
    if page_context.page.strip():
        raw_page = page_context.page.strip()
        base_path = raw_page.split("?")[0].rstrip("/") or "/"
        page_desc = PAGE_CONTEXT_DESCRIPTIONS.get(base_path) if raw_page.startswith("/") else None
        if page_desc:
            lines.append(f"- Halaman aktif yang sedang dibuka Admin: `{raw_page}` — {page_desc}")
        else:
            lines.append(f"- Halaman aktif: `{raw_page}`")
    if page_context.device_id is not None:
        dev = db.get(Device, page_context.device_id)
        if dev is not None and dev.archived_at is None:
            locations = {loc.id: loc for loc in db.scalars(select(Location))}
            loc_str = " / ".join(location_path(dev.room_id, locations)) or dev.location or "Stok"
            lines.append(
                f"- Perangkat fokus: **{dev.web_name or dev.name}** "
                f"(ID: `{dev.id}`, jenis: `{dev.kind}`, IP: `{dev.address or '-'}`, lokasi: {loc_str})"
            )
        elif page_context.device_name.strip():
            lines.append(
                f"- Perangkat fokus: **{page_context.device_name.strip()}** "
                f"(ID: `{page_context.device_id}`)"
            )
    elif page_context.device_name.strip():
        lines.append(f"- Perangkat fokus: **{page_context.device_name.strip()}**")

    if page_context.location_name.strip():
        lines.append(f"- Lokasi fokus: {page_context.location_name.strip()}")
    if page_context.alert_code.strip() or page_context.alert_name.strip():
        lines.append(
            f"- Alert fokus: **{page_context.alert_name.strip() or page_context.alert_code.strip()}** "
            f"(kode: `{page_context.alert_code.strip() or '-'}`)"
        )
    if page_context.alert_summary.strip():
        lines.append(f"- Ringkasan alert fokus: {page_context.alert_summary.strip()}")

    if not lines:
        return ""
    return "### Konteks Layar Admin Saat Ini\n" + "\n".join(lines)


def build_live_monitora_context(
    db: Session,
    page_context: AiPageContextInput | None = None,
) -> str:
    """Menyusun ringkasan kondisi live Monitora untuk disuntikkan ke prompt Agent."""
    sections: list[str] = []

    page_block = _format_page_context(db, page_context)
    if page_block:
        sections.append(page_block)

    try:
        summary = get_monitoring_summary(db, is_admin=True)
        internet_info = (
            f"{summary.internet_health.status} ({summary.internet_health.summary})"
            if summary.internet_health
            else "tidak tersedia"
        )
        sections.append(
            "### Ringkasan Status Sistem Saat Ini\n"
            f"- Total Perangkat: {summary.total_devices} "
            f"(Online: {summary.online_devices}, Offline: {summary.offline_devices}, "
            f"Unknown: {summary.unknown_devices})\n"
            f"- Alert Firing: {summary.firing_alerts}\n"
            f"- Kesehatan Internet/WAN: {internet_info}"
        )
    except Exception as exc:
        sections.append(
            f"### Ringkasan Status Sistem Saat Ini\n- Gagal mengambil ringkasan live: {exc}"
        )

    try:
        sys_row = get_or_create_system_setting(db)
        disk = get_disk_usage_info()
        ports = list_ip_tracking_ports(db)
        tracked_count = sum(1 for p in ports if p.track_ip_changes)
        db_retention_label = (
            "Selamanya"
            if sys_row.db_event_retention_days == 0
            else f"{sys_row.db_event_retention_days} hari"
        )
        sections.append(
            "### Ringkasan Pengaturan Sistem (/pengaturan) Saat Ini\n"
            f"- Ruang Disk Server: tersedia {disk.free_gb:.1f} GB dari {disk.total_gb:.1f} GB "
            f"(terpakai {disk.used_percent:.1f}%)\n"
            f"- Penyimpanan Riwayat (Prometheus & Thanos): rekam tiap {sys_row.scrape_interval_seconds} detik | "
            f"Data Detail Penuh (RAW): {format_duration_label(sys_row.retention_raw)} ({sys_row.retention_raw}) | "
            f"Ringkasan 5 Menit: {format_duration_label(sys_row.retention_5m)} ({sys_row.retention_5m}) | "
            f"Arsip 1 Jam: {format_duration_label(sys_row.retention_1h)} ({sys_row.retention_1h}) | "
            f"Riwayat Waktu Putus & IP (PostgreSQL): {db_retention_label}\n"
            f"- Notifikasi Telegram: {'Aktif' if sys_row.telegram_enabled else 'Nonaktif'} "
            f"(Chat ID: {sys_row.telegram_chat_id or 'belum diisi'}, "
            f"jeda anti-spam: {sys_row.telegram_cooldown_minutes} menit)\n"
            f"- Pantauan IP di Balik Hub (SNMP ARP MikroTik): {tracked_count} dari {len(ports)} port dipantau"
        )
    except Exception as exc:
        logger.warning("Gagal memuat ringkasan pengaturan sistem untuk konteks AI: %s", exc)

    playbooks = list_playbooks(db, include_inactive=False)
    playbook_by_code = {item.alert_code.lower(): item for item in playbooks}
    playbook_by_title = {item.title.lower(): item for item in playbooks}

    try:
        active_alerts = get_alerts(db, state=None, is_admin=True)
    except Exception as exc:
        active_alerts = []
        sections.append(f"### Alert Aktif Saat Ini\n- Gagal mengambil data alert live: {exc}")
    else:
        try:
            rca = analyze_incident_clusters(db, active_alerts=active_alerts)
            rca_block = format_rca_context_summary(rca)
            if rca_block:
                sections.append(rca_block)
        except Exception:
            pass

        if not active_alerts:
            sections.append(
                "### Alert Aktif Saat Ini\n- Tidak ada alert aktif yang sedang firing/pending."
            )
        else:
            alert_lines: list[str] = [f"### Alert Aktif Saat Ini ({len(active_alerts)} alert)"]
            for idx, alert in enumerate(active_alerts[:25], start=1):
                matched = (
                    playbook_by_code.get((alert.alert_code or "").lower())
                    or playbook_by_code.get((alert.name or "").lower())
                    or playbook_by_title.get((alert.name or "").lower())
                )
                target_label = alert.device_name or alert.web_name or alert.instance
                alert_lines.append(
                    f"\n{idx}. **{alert.name}** (kode: `{alert.alert_code or '-'}`, "
                    f"severity: `{alert.severity}`, state: `{alert.state}`, "
                    f"target: `{target_label}`, instance: `{alert.instance}`)\n"
                    f"   Ringkasan: {alert.summary or '-'}"
                )
                if matched:
                    active_opts = [opt for opt in matched.options if opt.is_active]
                    alert_lines.append(
                        f"   Panduan Masalah (/alert): {matched.description or matched.title}"
                    )
                    if active_opts:
                        alert_lines.append("   Opsi Penyelesaian:")
                        for opt_idx, opt in enumerate(active_opts, start=1):
                            alert_lines.append(f"     {opt_idx}) {opt.title} — {opt.steps}")
                    else:
                        alert_lines.append(
                            "   Opsi Penyelesaian: Belum ada opsi aktif di katalog playbook."
                        )
                else:
                    alert_lines.append(
                        "   Panduan & Opsi Penyelesaian (/alert): "
                        "Belum tersedia playbook khusus untuk alert ini."
                    )
            sections.append("\n".join(alert_lines))

    try:
        validations = list_alert_validations(db, active_only=True)
        if validations:
            val_lines = [f"### Catatan Validasi Alert Aktif ({len(validations)})"]
            for val in validations[:15]:
                val_lines.append(
                    f"- `{val.alert_code}` pada `{val.instance}` ({val.device_name or '-'}): "
                    f"tindakan=`{val.action_taken}`, alasan={val.reason or '-'} "
                    f"(oleh {val.validated_by_username})"
                )
            sections.append("\n".join(val_lines))
    except Exception as exc:
        logger.warning("Gagal memuat ringkasan pengaturan sistem untuk konteks AI: %s", exc)

    try:
        focus_device_id = page_context.device_id if page_context else None
        alert_codes = [a.alert_code for a in active_alerts if a.alert_code]
        if focus_device_id is not None or alert_codes:
            occ_30d, past_matches = find_similar_past_incidents(
                db,
                root_device_id=focus_device_id,
                location_path=(page_context.location_name if page_context else ""),
                alert_codes=alert_codes,
                limit=4,
            )
            if past_matches:
                mem_lines = [
                    f"### Riwayat Insiden Serupa (Memori Post-Mortem, {occ_30d}x dalam 30 hari)"
                ]
                for match in past_matches:
                    cat = ROOT_CAUSE_LABELS.get(match.root_cause_category, match.root_cause_category or "-")
                    note = match.resolution_notes or "Belum ada catatan solusi."
                    mem_lines.append(
                        f"- **#{match.incident_id} {match.title}** ({match.match_reason}, "
                        f"penyebab: `{cat}`): {note}"
                    )
                sections.append("\n".join(mem_lines))
    except Exception as exc:
        logger.warning("Gagal memuat ringkasan pengaturan sistem untuk konteks AI: %s", exc)

    return "\n\n".join(sections)
