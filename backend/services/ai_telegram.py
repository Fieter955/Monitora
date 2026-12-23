"""Pengirim notifikasi Telegram terkonsolidasi untuk Auto-Triage dan Laporan Piket Monitora."""

from datetime import UTC, datetime, timedelta, timezone
import html
import logging
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from core.config import settings
from core.exceptions import InvalidArgumentError
from models.incident import IncidentRecord
from schemas.ai_ops import (
    AutoTriageSnapshotResponse,
    TelegramDispatchResponse,
    TelegramNotifyRequest,
    TriageIncidentCardRead,
)
from services.ai_incident_memory import ROOT_CAUSE_LABELS, as_aware_utc, utcnow
from services.monitoring import get_monitoring_summary
from services.telemetry import get_telemetry_dashboard

logger = logging.getLogger(__name__)
_WITA_TZ = timezone(timedelta(hours=8))
_telegram_client = httpx.Client(timeout=10.0)


def resolve_telegram_token() -> str:
    """Membaca token bot Telegram dari env atau berkas Docker secret tanpa mengekspos isinya."""
    direct = settings.telegram_bot_token.strip()
    if direct:
        return direct
    token_path = Path(settings.telegram_bot_token_file)
    if token_path.is_file():
        try:
            return token_path.read_text(encoding="utf-8").strip()
        except OSError:
            return ""
    return ""


def is_telegram_configured() -> bool:
    return bool(resolve_telegram_token() and settings.telegram_chat_id.strip())


def format_duration_id(seconds: int | None) -> str:
    if seconds is None or seconds < 0:
        return "-"
    if seconds < 60:
        return f"{seconds} dtk"
    minutes, rem_s = divmod(seconds, 60)
    if minutes < 60:
        return f"{minutes} mnt {rem_s} dtk" if rem_s else f"{minutes} mnt"
    hours, rem_m = divmod(minutes, 60)
    if hours < 24:
        return f"{hours} jam {rem_m} mnt" if rem_m else f"{hours} jam"
    days, rem_h = divmod(hours, 24)
    return f"{days} hari {rem_h} jam" if rem_h else f"{days} hari"


def send_telegram_html(text: str) -> tuple[bool, str]:
    """Mengirim satu pesan HTML ke chat/grup Telegram Admin dengan proteksi redaksi token."""
    token = resolve_telegram_token()
    chat_id = settings.telegram_chat_id.strip()
    if not token or not chat_id:
        return False, "Bot token atau Chat ID Telegram belum dikonfigurasi."

    safe_text = text[:4000]
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    try:
        response = _telegram_client.post(
            url,
            json={
                "chat_id": chat_id,
                "text": safe_text,
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
            },
        )
        if response.is_error:
            logger.warning("Telegram API menolak pesan (HTTP %s)", response.status_code)
            return False, f"Telegram API menolak pengiriman (HTTP {response.status_code})."
        return True, "Pesan berhasil dikirim ke Telegram."
    except httpx.HTTPError as exc:
        logger.warning("Gagal menghubungi Telegram API: %s", type(exc).__name__)
        return False, f"Tidak dapat menghubungi server Telegram ({type(exc).__name__})."


def format_incident_firing_html(card: TriageIncidentCardRead) -> str:
    """Menyusun pesan Telegram ringkas satu akar masalah beserta hasil probe, memori, dan stok."""
    sev_icon = "🔴 CRITICAL" if card.severity == "critical" else "⚠️ WARNING"
    lines = [
        "<b>AUTO-TRIAGE MONITORA</b>",
        f"<b>Prioritas:</b> {sev_icon}",
        f"<b>Akar Masalah:</b> {html.escape(card.title)}",
    ]
    if card.location_path:
        lines.append(f"<b>Lokasi:</b> {html.escape(card.location_path)}")
    if card.uplink_summary:
        lines.append(f"<b>Uplink:</b> {html.escape(card.uplink_summary)}")
    if card.downstream_count > 0:
        preview = ", ".join(html.escape(n) for n in card.downstream_names[:5])
        extra = f" (+{card.downstream_count - 5} lainnya)" if card.downstream_count > 5 else ""
        lines.append(f"<b>Dampak Hilir ({card.downstream_count}):</b> {preview}{extra}")
    if card.triage_verdict:
        lines.append(f"<b>Uji Live Otomatis:</b> {html.escape(card.triage_verdict)}")
    if card.similar_past_incidents:
        top = card.similar_past_incidents[0]
        cat = ROOT_CAUSE_LABELS.get(top.root_cause_category, "")
        note = top.resolution_notes or (cat if cat else "Pernah terjadi sebelumnya")
        lines.append(
            f"<b>Riwayat Sebelumnya ({card.past_occurrences_30d}x/30h):</b> "
            f"{html.escape(note[:180])}"
        )
    if card.stock_hint and card.stock_hint.available_count > 0:
        lines.append(f"<b>Stok Cadangan:</b> {html.escape(card.stock_hint.note)}")
    started_wita = as_aware_utc(card.started_at).astimezone(_WITA_TZ).strftime("%d %b %H:%M WITA")
    lines.append(f"<i>Terdeteksi sejak {started_wita}</i>")
    return "\n".join(lines)


def format_incident_resolved_html(record: IncidentRecord) -> str:
    dur = format_duration_id(record.duration_seconds)
    loc = f"\n<b>Lokasi:</b> {html.escape(record.location_path)}" if record.location_path else ""
    return (
        f"✅ <b>INSIDEN PULIH — MONITORA</b>\n"
        f"<b>Insiden:</b> {html.escape(record.title)}{loc}\n"
        f"<b>Durasi Gangguan:</b> {dur}"
    )


def dispatch_incident_notifications(
    db: Session,
    cards: list[TriageIncidentCardRead],
    newly_resolved: list[IncidentRecord],
) -> int:
    """Mengirim notifikasi Telegram otomatis dengan cooldown anti-spam per insiden."""
    if not settings.ai_telegram_enabled or not is_telegram_configured():
        return 0

    now = utcnow()
    cooldown = timedelta(minutes=max(1, settings.ai_telegram_cooldown_minutes))
    sent_count = 0

    for card in cards:
        record = db.get(IncidentRecord, card.incident_id)
        if record is None:
            continue
        if (
            record.telegram_notified_at is not None
            and (now - as_aware_utc(record.telegram_notified_at)) < cooldown
        ):
            continue
        ok, _ = send_telegram_html(format_incident_firing_html(card))
        if ok:
            record.telegram_notified_at = now
            sent_count += 1

    for record in newly_resolved:
        if record.telegram_notified_at is None or record.telegram_resolved_notified_at is not None:
            continue
        ok, _ = send_telegram_html(format_incident_resolved_html(record))
        if ok:
            record.telegram_resolved_notified_at = now
            sent_count += 1

    if sent_count > 0:
        db.commit()
    return sent_count


def _build_shift_report_html(db: Session, snapshot: AutoTriageSnapshotResponse) -> str:
    now_wita = datetime.now(UTC).astimezone(_WITA_TZ).strftime("%d %b %Y %H:%M WITA")
    lines = [
        f"<b>📋 LAPORAN PIKET MONITORA (24 JAM)</b>",
        f"<i>{now_wita}</i>",
        "",
    ]
    try:
        summary = get_monitoring_summary(db, is_admin=True)
        inet = summary.internet_health.summary if summary.internet_health else "tidak tersedia"
        lines.append(
            f"<b>Perangkat:</b> {summary.online_devices}/{summary.total_devices} online "
            f"({summary.offline_devices} offline)"
        )
        lines.append(f"<b>Internet/WAN:</b> {html.escape(inet)}")
    except Exception:
        lines.append("<b>Ringkasan Sistem:</b> data sementara belum tersedia")

    if snapshot.incidents:
        lines.append(
            f"\n<b>Insiden Aktif ({snapshot.active_incident_count} akar masalah dari "
            f"{snapshot.raw_active_alerts} alert):</b>"
        )
        for card in snapshot.incidents[:5]:
            loc = f" ({card.location_path})" if card.location_path else ""
            lines.append(f"• <b>{html.escape(card.title)}</b>{html.escape(loc)}")
    else:
        lines.append("\n<b>Insiden Aktif:</b> Tidak ada gangguan aktif ✅")

    try:
        dash = get_telemetry_dashboard(db, category="services", range_key="24h", is_admin=True)
        high_disks = [
            f"{c.service_name} {p.mount_or_volume} ({p.used_percent:.0f}%)"
            for c in dash.services
            for p in c.partitions
            if p.used_percent >= 75
        ]
        if high_disks:
            lines.append("\n<b>Disk >= 75%:</b>")
            for item in high_disks[:6]:
                lines.append(f"• {html.escape(item)}")
    except Exception:
        pass

    return "\n".join(lines)


def send_manual_telegram_brief(
    db: Session,
    payload: TelegramNotifyRequest,
    snapshot: AutoTriageSnapshotResponse,
) -> TelegramDispatchResponse:
    """Mengirim ringkasan Auto-Triage atau Laporan Piket 24 jam atas permintaan manual Admin."""
    if not is_telegram_configured():
        raise InvalidArgumentError(
            "Telegram belum dikonfigurasi. Isi TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di .env terlebih dahulu."
        )

    if payload.mode == "shift_24h":
        text = _build_shift_report_html(db, snapshot)
        ok, detail = send_telegram_html(text)
        return TelegramDispatchResponse(sent=ok, detail=detail, mode="shift_24h")

    if payload.incident_id is not None:
        card = next((c for c in snapshot.incidents if c.incident_id == payload.incident_id), None)
        if card is None:
            raise InvalidArgumentError("Insiden aktif dengan ID tersebut tidak ditemukan.")
        ok, detail = send_telegram_html(format_incident_firing_html(card))
        return TelegramDispatchResponse(sent=ok, detail=detail, mode="triage")

    if not snapshot.incidents:
        ok, detail = send_telegram_html(
            "✅ <b>MONITORA AUTO-TRIAGE</b>\nSaat ini tidak ada insiden atau alert aktif."
        )
        return TelegramDispatchResponse(sent=ok, detail=detail, mode="triage")

    if len(snapshot.incidents) == 1:
        text = format_incident_firing_html(snapshot.incidents[0])
    else:
        header = (
            f"<b>AUTO-TRIAGE MONITORA</b>\n"
            f"<i>{snapshot.raw_active_alerts} alert aktif dikelompokkan menjadi "
            f"{snapshot.active_incident_count} akar masalah</i>\n\n"
        )
        body = "\n\n---\n\n".join(format_incident_firing_html(c) for c in snapshot.incidents[:3])
        text = header + body

    ok, detail = send_telegram_html(text)
    return TelegramDispatchResponse(sent=ok, detail=detail, mode="triage")
