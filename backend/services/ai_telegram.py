"""Pengirim notifikasi Telegram terkonsolidasi untuk Auto-Triage dan Laporan Piket Monitora."""

from datetime import UTC, datetime, timedelta, timezone
import html
import logging
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from core.config import settings
from core.exceptions import InvalidArgumentError
from core.security import decrypt_credentials
from models.incident import IncidentRecord
from models.system_setting import SystemSetting
from schemas.ai_ops import (
    AutoTriageSnapshotResponse,
    TelegramDispatchResponse,
    TelegramNotifyRequest,
    TriageIncidentCardRead,
)
from schemas.system import TelegramTestRequest
from services.ai_incident_memory import ROOT_CAUSE_LABELS, as_aware_utc, utcnow
from services.monitoring import get_monitoring_summary
from services.telemetry import get_telemetry_dashboard

logger = logging.getLogger(__name__)
_WITA_TZ = timezone(timedelta(hours=8))
_telegram_client = httpx.Client(timeout=10.0)


def _get_db_setting(db: Session | None) -> SystemSetting | None:
    if db is None:
        return None
    return db.get(SystemSetting, 1)


def resolve_telegram_config(db: Session | None = None) -> tuple[str, str, bool, int]:
    """Membaca (token, chat_id, enabled, cooldown_minutes) dari DB lalu fallback ke .env."""
    row = _get_db_setting(db)
    token = ""
    if row is not None and row.telegram_bot_token_encrypted:
        try:
            token = str(decrypt_credentials(row.telegram_bot_token_encrypted).get("token", "")).strip()
        except Exception:
            token = ""
    if not token:
        token = resolve_telegram_token()

    chat_id = (row.telegram_chat_id.strip() if row is not None and row.telegram_chat_id.strip() else "") or settings.telegram_chat_id.strip()
    enabled = bool(row.telegram_enabled) if row is not None else settings.ai_telegram_enabled
    cooldown = (
        max(1, row.telegram_cooldown_minutes)
        if row is not None
        else max(1, settings.ai_telegram_cooldown_minutes)
    )
    return token, chat_id, enabled, cooldown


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


def is_telegram_configured(db: Session | None = None) -> bool:
    token, chat_id, _enabled, _cooldown = resolve_telegram_config(db)
    return bool(token and chat_id)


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


def send_telegram_html(
    text: str,
    *,
    db: Session | None = None,
    override_token: str | None = None,
    override_chat_id: str | None = None,
) -> tuple[bool, str]:
    """Mengirim satu pesan HTML ke chat/grup Telegram Admin dengan proteksi redaksi token."""
    db_token, db_chat_id, _enabled, _cooldown = resolve_telegram_config(db)
    token = (override_token or "").strip() or db_token
    chat_id = (override_chat_id or "").strip() or db_chat_id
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
    row = _get_db_setting(db)
    token, chat_id, enabled, cooldown_mins = resolve_telegram_config(db)
    if not enabled or not token or not chat_id:
        return 0
    if row is not None and not row.telegram_notify_incidents:
        return 0

    now = utcnow()
    cooldown = timedelta(minutes=cooldown_mins)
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
        ok, _ = send_telegram_html(format_incident_firing_html(card), db=db)
        if ok:
            record.telegram_notified_at = now
            sent_count += 1

    for record in newly_resolved:
        if record.telegram_notified_at is None or record.telegram_resolved_notified_at is not None:
            continue
        ok, _ = send_telegram_html(format_incident_resolved_html(record), db=db)
        if ok:
            record.telegram_resolved_notified_at = now
            sent_count += 1

    if sent_count > 0:
        db.commit()
    return sent_count


def send_test_telegram(db: Session, payload: TelegramTestRequest) -> TelegramDispatchResponse:
    """Mengirim pesan uji coba Telegram menggunakan input sementara atau konfigurasi tersimpan."""
    now_wita = datetime.now(UTC).astimezone(_WITA_TZ).strftime("%d %b %Y %H:%M WITA")
    text = (
        f"<b>✅ TES NOTIFIKASI MONITORA</b>\n"
        f"{html.escape(payload.message)}\n"
        f"<i>Waktu server: {now_wita}</i>"
    )
    ok, detail = send_telegram_html(
        text,
        db=db,
        override_token=payload.override_bot_token,
        override_chat_id=payload.override_chat_id,
    )
    return TelegramDispatchResponse(sent=ok, detail=detail, mode="test")


def notify_isp_transition_telegram(db: Session, *, is_down: bool, summary: str) -> bool:
    """Mengirim notifikasi cepat saat koneksi ISP utama terputus atau kembali pulih."""
    row = _get_db_setting(db)
    token, chat_id, enabled, _cooldown = resolve_telegram_config(db)
    if not enabled or not token or not chat_id:
        return False
    if row is not None and not row.telegram_notify_isp:
        return False
    now_wita = datetime.now(UTC).astimezone(_WITA_TZ).strftime("%d %b %H:%M WITA")
    heading = "🔴 <b>ISP / INTERNET TERPUTUS</b>" if is_down else "✅ <b>ISP / INTERNET PULIH</b>"
    ok, _ = send_telegram_html(
        f"{heading}\n{html.escape(summary)}\n<i>{now_wita}</i>",
        db=db,
    )
    return ok


def notify_ip_events_telegram(db: Session, lines: list[str]) -> bool:
    """Mengirim ringkasan batch event IP baru / hilang di balik Hub agar tidak spam."""
    if not lines:
        return False
    row = _get_db_setting(db)
    token, chat_id, enabled, _cooldown = resolve_telegram_config(db)
    if not enabled or not token or not chat_id:
        return False
    if row is not None and not row.telegram_notify_ip_changes:
        return False
    body = "\n".join(f"• {html.escape(item)}" for item in lines[:10])
    extra = f"\n<i>(+{len(lines) - 10} perubahan lainnya)</i>" if len(lines) > 10 else ""
    ok, _ = send_telegram_html(
        f"<b>🔄 PERUBAHAN IP DI BALIK HUB</b>\n{body}{extra}",
        db=db,
    )
    return ok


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
    if not is_telegram_configured(db):
        raise InvalidArgumentError(
            "Telegram belum dikonfigurasi. Isi Bot Token dan Chat ID di menu Pengaturan terlebih dahulu."
        )

    if payload.mode == "shift_24h":
        text = _build_shift_report_html(db, snapshot)
        ok, detail = send_telegram_html(text, db=db)
        return TelegramDispatchResponse(sent=ok, detail=detail, mode="shift_24h")

    if payload.incident_id is not None:
        card = next((c for c in snapshot.incidents if c.incident_id == payload.incident_id), None)
        if card is None:
            raise InvalidArgumentError("Insiden aktif dengan ID tersebut tidak ditemukan.")
        ok, detail = send_telegram_html(format_incident_firing_html(card), db=db)
        return TelegramDispatchResponse(sent=ok, detail=detail, mode="triage")

    if not snapshot.incidents:
        ok, detail = send_telegram_html(
            "✅ <b>MONITORA AUTO-TRIAGE</b>\nSaat ini tidak ada insiden atau alert aktif.",
            db=db,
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

    ok, detail = send_telegram_html(text, db=db)
    return TelegramDispatchResponse(sent=ok, detail=detail, mode="triage")
