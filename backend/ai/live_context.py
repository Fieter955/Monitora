"""Pengumpul konteks live Monitora (Alert Aktif, Panduan & Opsi Penyelesaian, dan Ringkasan Sistem)."""

from sqlalchemy.orm import Session

from services.alert_playbook import list_playbooks
from services.alert_validation import list_alert_validations
from services.monitoring import get_alerts, get_monitoring_summary


def build_live_monitora_context(db: Session) -> str:
    """Menyusun ringkasan kondisi live Monitora untuk disuntikkan ke prompt Agent."""
    sections: list[str] = []

    # 1. Ringkasan Dashboard / Sistem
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
        sections.append(f"### Ringkasan Status Sistem Saat Ini\n- Gagal mengambil ringkasan live: {exc}")

    # 2. Playbook Panduan & Opsi Penyelesaian
    playbooks = list_playbooks(db, include_inactive=False)
    playbook_by_code = {item.alert_code.lower(): item for item in playbooks}
    playbook_by_title = {item.title.lower(): item for item in playbooks}

    # 3. Alert Aktif + Pemetaan Panduan & Opsi Penyelesaian
    try:
        active_alerts = get_alerts(db, state=None, is_admin=True)
    except Exception as exc:
        active_alerts = []
        sections.append(f"### Alert Aktif Saat Ini\n- Gagal mengambil data alert live: {exc}")
    else:
        if not active_alerts:
            sections.append("### Alert Aktif Saat Ini\n- Tidak ada alert aktif yang sedang firing/pending.")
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
                    alert_lines.append(f"   Panduan Masalah (/alert): {matched.description or matched.title}")
                    if active_opts:
                        alert_lines.append("   Opsi Penyelesaian:")
                        for opt_idx, opt in enumerate(active_opts, start=1):
                            alert_lines.append(f"     {opt_idx}) {opt.title} — {opt.steps}")
                    else:
                        alert_lines.append("   Opsi Penyelesaian: Belum ada opsi aktif di katalog playbook.")
                else:
                    alert_lines.append(
                        "   Panduan & Opsi Penyelesaian (/alert): Belum tersedia playbook khusus untuk alert ini."
                    )
            sections.append("\n".join(alert_lines))

    # 4. Validasi Alert Aktif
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
    except Exception:
        pass

    return "\n\n".join(sections)
