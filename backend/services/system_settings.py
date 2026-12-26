"""Layanan logika bisnis pengaturan sistem, kalkulasi dampak retensi, & filter port IP MikroTik."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import settings
from core.exceptions import InvalidArgumentError
from core.security import decrypt_credentials, encrypt_credentials
from models.device import Device, DeviceKind
from models.network import NetworkPort
from models.system_setting import SystemSetting
from models.user import User, utcnow
from schemas.system import (
    IpTrackingPortsUpdateRequest,
    IpTrackingPortItem,
    RetentionImpactNotice,
    RetentionPreviewRequest,
    RetentionPreviewResponse,
    SystemSettingsRead,
    SystemSettingsUpdate,
)
from services.port_occupancy import build_port_occupancy_map
from services.system_runtime import (
    estimate_storage_mb,
    fetch_active_series_count,
    format_duration_label,
    get_disk_usage_info,
    parse_duration_days,
    render_runtime_configs,
    verify_runtime_values,
)

SINGLETON_ID = 1


def get_or_create_system_setting(db: Session) -> SystemSetting:
    """Mengambil baris singleton SystemSetting (id=1), atau membuatnya dari default .env."""
    row = db.get(SystemSetting, SINGLETON_ID)
    if row is not None:
        return row
    row = SystemSetting(
        id=SINGLETON_ID,
        scrape_interval_seconds=15,
        retention_raw=settings.thanos_retention_raw or "30d",
        retention_5m=settings.thanos_retention_5m or "180d",
        retention_1h=settings.thanos_retention_1h or "3y",
        db_event_retention_days=365,
        telegram_enabled=settings.ai_telegram_enabled,
        telegram_chat_id=settings.telegram_chat_id or "",
        telegram_cooldown_minutes=max(1, settings.ai_telegram_cooldown_minutes),
        telegram_notify_isp=True,
        telegram_notify_incidents=True,
        telegram_notify_ip_changes=False,
    )
    db.add(row)
    db.flush()
    return row


def decrypt_setting_telegram_token(row: SystemSetting) -> str:
    if not row.telegram_bot_token_encrypted:
        return ""
    try:
        data = decrypt_credentials(row.telegram_bot_token_encrypted)
        return str(data.get("token", "")).strip()
    except Exception:
        return ""


def _resolve_token_source(row: SystemSetting) -> tuple[bool, str]:
    if decrypt_setting_telegram_token(row):
        return True, "database"
    if settings.telegram_bot_token.strip():
        return True, "env"
    return False, "none"


def _compare_tier_days(old_dur: str, new_dur: str) -> str:
    """Mengembalikan 'same', 'extended', atau 'shortened' ('0d' dianggap tak terbatas)."""
    old_days = parse_duration_days(old_dur)
    new_days = parse_duration_days(new_dur)
    if old_days == new_days:
        return "same"
    if new_days is None:
        return "extended"
    if old_days is None:
        return "shortened"
    return "extended" if new_days > old_days else "shortened"


def _append_tier_notice(
    notices: list[RetentionImpactNotice],
    label: str,
    old_dur: str,
    new_dur: str,
    extra_note: str,
) -> str:
    delta = _compare_tier_days(old_dur, new_dur)
    if delta == "extended":
        notices.append(
            RetentionImpactNotice(
                level="info",
                title=f"{label} diperpanjang ({format_duration_label(old_dur)} → {format_duration_label(new_dur)})",
                detail=(
                    f"Pemakaian disk akan bertambah bertahap sesuai durasi baru. "
                    f"Catatan: data lama yang sudah terlanjur terhapus sebelum hari ini tidak dapat kembali, "
                    f"tetapi data mulai sekarang akan disimpan lebih lama. {extra_note}"
                ),
            )
        )
    elif delta == "shortened":
        notices.append(
            RetentionImpactNotice(
                level="danger",
                title=f"{label} diperpendek ({format_duration_label(old_dur)} → {format_duration_label(new_dur)})",
                detail=(
                    f"PERINGATAN: Pada siklus pembersihan Thanos Compact berikutnya, seluruh data "
                    f"{label.lower()} yang lebih tua dari {format_duration_label(new_dur)} akan "
                    f"DIHAPUS PERMANEN dan tidak dapat dipulihkan. {extra_note}"
                ),
                requires_destructive_confirm=True,
            )
        )
    return delta


def preview_retention_impact(
    db: Session,
    proposed: RetentionPreviewRequest,
) -> RetentionPreviewResponse:
    """Menghitung konsekuensi perubahan interval rekam dan retensi Thanos/DB sebelum disimpan."""
    current = get_or_create_system_setting(db)
    disk = get_disk_usage_info()
    active_series = fetch_active_series_count()
    estimate = estimate_storage_mb(
        active_series,
        proposed.scrape_interval_seconds,
        proposed.retention_raw,
        proposed.retention_5m,
        proposed.retention_1h,
    )

    notices: list[RetentionImpactNotice] = []
    deltas = [
        _append_tier_notice(
            notices,
            "Data Mentah (RAW)",
            current.retention_raw,
            proposed.retention_raw,
            "Semakin lama RAW disimpan, lonjakan trafik/CPU singkat tetap terbaca tajam di laporan.",
        ),
        _append_tier_notice(
            notices,
            "Ringkasan 5 Menit",
            current.retention_5m,
            proposed.retention_5m,
            "Ideal untuk grafik tren menengah dan laporan bulanan/triwulanan.",
        ),
        _append_tier_notice(
            notices,
            "Ringkasan 1 Jam",
            current.retention_1h,
            proposed.retention_1h,
            "Ukurannya sangat kecil (~puluhan MB/tahun); opsi 0d menyimpan tanpa batas waktu.",
        ),
    ]

    if proposed.db_event_retention_days != current.db_event_retention_days:
        cur_db = current.db_event_retention_days
        new_db = proposed.db_event_retention_days
        shortened_db = new_db != 0 and (cur_db == 0 or new_db < cur_db)
        deltas.append("shortened" if shortened_db else "extended")
        notices.append(
            RetentionImpactNotice(
                level="warning" if shortened_db else "info",
                title=(
                    "Masa simpan log PostgreSQL diperpendek"
                    if shortened_db
                    else "Masa simpan log PostgreSQL diperpanjang"
                ),
                detail=(
                    f"Log riwayat putus ISP/perangkat & IP baru/hilang yang lebih tua dari "
                    f"{'Selamanya (tanpa hapus)' if new_db == 0 else f'{new_db} hari'} "
                    + (
                        "akan dibersihkan secara berkala oleh network-worker."
                        if shortened_db
                        else "akan tetap disimpan untuk audit jangka panjang."
                    )
                ),
                requires_destructive_confirm=shortened_db,
            )
        )

    if proposed.scrape_interval_seconds != current.scrape_interval_seconds:
        faster = proposed.scrape_interval_seconds < current.scrape_interval_seconds
        notices.append(
            RetentionImpactNotice(
                level="info" if faster else "warning",
                title=(
                    f"Interval rekam dipercepat ({current.scrape_interval_seconds}s → {proposed.scrape_interval_seconds}s)"
                    if faster
                    else f"Interval rekam diperlambat ({current.scrape_interval_seconds}s → {proposed.scrape_interval_seconds}s)"
                ),
                detail=(
                    "Resolusi grafik menjadi lebih rapat dan deteksi lonjakan singkat lebih tajam, "
                    "namun pemakaian disk RAW & beban CPU scrape meningkat proporsional."
                    if faster
                    else "Menghemat disk dan beban CPU/SNMP, tetapi lonjakan trafik atau putus sangat singkat "
                    "di bawah interval baru dapat terlewat/terata-ratakan."
                ),
            )
        )

    raw_d = parse_duration_days(proposed.retention_raw)
    m5_d = parse_duration_days(proposed.retention_5m)
    h1_d = parse_duration_days(proposed.retention_1h)
    if (m5_d is not None and (raw_d is None or raw_d > m5_d)) or (
        h1_d is not None and (m5_d is None or m5_d > h1_d)
    ):
        notices.append(
            RetentionImpactNotice(
                level="warning",
                title="Urutan masa simpan antar-tier tidak berjenjang",
                detail=(
                    "Sebaiknya RAW ≤ Ringkasan 5 Menit ≤ Ringkasan 1 Jam (atau 0d = Selamanya pada 1h) "
                    "agar data yang lebih ringkas tidak terhapus sebelum data mentahnya."
                ),
            )
        )

    est_gb_3y = estimate.estimated_total_3y_mb / 1024.0
    if disk.free_gb > 0 and est_gb_3y > disk.free_gb * 0.6:
        notices.append(
            RetentionImpactNotice(
                level="warning",
                title="Estimasi ruang mendekati sisa disk server",
                detail=(
                    f"Perkiraan kebutuhan ~{est_gb_3y:.2f} GB sementara sisa disk saat ini "
                    f"{disk.free_gb:.2f} GB. Pertimbangkan memperpendek RAW atau memperlambat interval."
                ),
            )
        )

    has_ext = "extended" in deltas
    has_short = "shortened" in deltas
    direction = (
        "mixed"
        if has_ext and has_short
        else "extended"
        if has_ext
        else "shortened"
        if has_short
        else "unchanged"
    )
    requires_confirm = any(n.requires_destructive_confirm for n in notices)
    recommendation = (
        f"Dengan sisa disk {disk.free_gb:.1f} GB dan ±{active_series:,} seri aktif, kombinasi ideal "
        f"untuk kebutuhan laporan 3 bulan adalah interval 15s/30s, RAW=90d, 5m=1y, 1h=0d (selamanya), "
        f"dan log PostgreSQL=0 (selamanya). Estimasi total 3 tahun sekitar {est_gb_3y:.2f} GB."
    )
    return RetentionPreviewResponse(
        direction=direction,
        requires_destructive_confirm=requires_confirm,
        estimate=estimate,
        disk=disk,
        notices=notices,
        recommendation=recommendation,
    )


def get_system_settings_read(
    db: Session,
    *,
    include_verification: bool = True,
    reload_message: str = "",
) -> SystemSettingsRead:
    row = get_or_create_system_setting(db)
    db.commit()
    db.refresh(row)
    disk = get_disk_usage_info()
    estimate = estimate_storage_mb(
        fetch_active_series_count(),
        row.scrape_interval_seconds,
        row.retention_raw,
        row.retention_5m,
        row.retention_1h,
    )
    token_configured, token_source = _resolve_token_source(row)
    verification = (
        verify_runtime_values(
            scrape_interval_seconds=row.scrape_interval_seconds,
            retention_raw=row.retention_raw,
            retention_5m=row.retention_5m,
            retention_1h=row.retention_1h,
        )
        if include_verification
        else None
    )
    return SystemSettingsRead(
        scrape_interval_seconds=row.scrape_interval_seconds,  # type: ignore[arg-type]
        retention_raw=row.retention_raw,
        retention_5m=row.retention_5m,
        retention_1h=row.retention_1h,
        db_event_retention_days=row.db_event_retention_days,
        telegram_enabled=row.telegram_enabled,
        telegram_token_configured=token_configured,
        telegram_token_source=token_source,  # type: ignore[arg-type]
        telegram_chat_id=row.telegram_chat_id,
        telegram_cooldown_minutes=row.telegram_cooldown_minutes,
        telegram_notify_isp=row.telegram_notify_isp,
        telegram_notify_incidents=row.telegram_notify_incidents,
        telegram_notify_ip_changes=row.telegram_notify_ip_changes,
        updated_by_username=row.updated_by_username,
        updated_at=row.updated_at,
        disk=disk,
        estimate=estimate,
        verification=verification,
        reload_message=reload_message,
    )


def apply_system_settings(
    db: Session,
    payload: SystemSettingsUpdate,
    user: User,
) -> SystemSettingsRead:
    """Menyimpan pengaturan baru, mengecek konfirmasi pemendekan destruktif, & reload runtime."""
    row = get_or_create_system_setting(db)
    data = payload.model_dump(exclude_unset=True)

    next_interval = data.get("scrape_interval_seconds", row.scrape_interval_seconds)
    next_raw = data.get("retention_raw", row.retention_raw)
    next_5m = data.get("retention_5m", row.retention_5m)
    next_1h = data.get("retention_1h", row.retention_1h)
    next_db_days = data.get("db_event_retention_days", row.db_event_retention_days)

    preview = preview_retention_impact(
        db,
        RetentionPreviewRequest(
            scrape_interval_seconds=next_interval,
            retention_raw=next_raw,
            retention_5m=next_5m,
            retention_1h=next_1h,
            db_event_retention_days=next_db_days,
        ),
    )
    if preview.requires_destructive_confirm and not payload.confirm_destructive_shorten:
        raise InvalidArgumentError(
            "Perubahan ini memperpendek masa simpan dan akan menghapus data lama secara permanen. "
            "Centang konfirmasi penghapusan terlebih dahulu sebelum menyimpan."
        )

    retention_changed = (
        next_interval != row.scrape_interval_seconds
        or next_raw != row.retention_raw
        or next_5m != row.retention_5m
        or next_1h != row.retention_1h
    )
    row.scrape_interval_seconds = next_interval
    row.retention_raw = next_raw
    row.retention_5m = next_5m
    row.retention_1h = next_1h
    row.db_event_retention_days = next_db_days

    for field in (
        "telegram_enabled",
        "telegram_chat_id",
        "telegram_cooldown_minutes",
        "telegram_notify_isp",
        "telegram_notify_incidents",
        "telegram_notify_ip_changes",
    ):
        if field in data and data[field] is not None:
            setattr(row, field, data[field])

    if payload.clear_telegram_token:
        row.telegram_bot_token_encrypted = ""
    elif payload.telegram_bot_token and payload.telegram_bot_token.strip():
        row.telegram_bot_token_encrypted = encrypt_credentials(
            {"token": payload.telegram_bot_token.strip()}
        )

    row.updated_by_username = user.username
    row.updated_at = utcnow()
    db.commit()

    reload_msg = "Pengaturan berhasil disimpan."
    if retention_changed:
        _ok, reload_msg = render_runtime_configs(
            scrape_interval_seconds=row.scrape_interval_seconds,
            retention_raw=row.retention_raw,
            retention_5m=row.retention_5m,
            retention_1h=row.retention_1h,
        )
    return get_system_settings_read(db, include_verification=True, reload_message=reload_msg)


def verify_system_runtime(db: Session):
    row = get_or_create_system_setting(db)
    return verify_runtime_values(
        scrape_interval_seconds=row.scrape_interval_seconds,
        retention_raw=row.retention_raw,
        retention_5m=row.retention_5m,
        retention_1h=row.retention_1h,
    )


def list_ip_tracking_ports(db: Session) -> list[IpTrackingPortItem]:
    """Menampilkan daftar port fisik MikroTik/Switch beserta rekomendasi pelacakan IP di balik Hub."""
    devices = list(
        db.scalars(
            select(Device).where(
                Device.archived_at.is_(None),
                Device.kind.in_([DeviceKind.ROUTER.value, DeviceKind.SWITCH.value]),
                Device.prometheus_job == "snmp",
            )
        )
    )
    if not devices:
        return []
    occupancy_map = build_port_occupancy_map(db, devices)
    ports = list(
        db.scalars(
            select(NetworkPort)
            .where(NetworkPort.device_id.in_([d.id for d in devices]))
            .order_by(NetworkPort.device_id, NetworkPort.if_index, NetworkPort.name)
        )
    )
    dev_by_id = {d.id: d for d in devices}
    items: list[IpTrackingPortItem] = []
    for port in ports:
        dev = dev_by_id.get(port.device_id)
        if dev is None:
            continue
        slots = occupancy_map.get(dev.id, [])
        matched_slot = next((s for s in slots if s.snmp_port_id == port.id), None)
        is_wan = bool(
            (matched_slot and matched_slot.state == "isp")
            or (dev.wan_if_index is not None and port.if_index == dev.wan_if_index)
            or (dev.wan_if_name and port.name.lower() == dev.wan_if_name.lower())
        )
        downstream = matched_slot.occupant_device_name if matched_slot else ""
        lower_text = f"{port.name} {port.alias} {downstream}".lower()
        looks_guest_wifi = any(k in lower_text for k in ("tamu", "guest", "hotspot"))
        looks_hub_or_lan = any(k in lower_text for k in ("hub", "staff", "lan", "server", "cctv", "switch"))
        if is_wan:
            rec, reason = False, "Port WAN/ISP tidak dilacak agar tidak mencatat IP publik operator."
        elif looks_guest_wifi:
            rec, reason = False, "Disarankan nonaktif bila tidak ingin log kebanjiran HP tamu Wi-Fi."
        elif downstream or (port.oper_status == "up" and looks_hub_or_lan):
            rec, reason = True, "Direkomendasikan: terhubung ke Hub/jaringan kerja internal."
        elif port.oper_status == "up":
            rec, reason = True, "Port aktif; aktifkan jika ingin memantau IP masuk/keluar di port ini."
        else:
            rec, reason = False, "Port sedang kosong/down."
        items.append(
            IpTrackingPortItem(
                port_id=port.id,
                device_id=dev.id,
                device_name=dev.name,
                if_index=port.if_index,
                port_name=port.name,
                alias=port.alias,
                oper_status=port.oper_status,
                is_wan_isp=is_wan,
                downstream_device_name=downstream,
                track_ip_changes=port.track_ip_changes,
                recommended_track=rec,
                recommendation_reason=reason,
            )
        )
    return items


def update_ip_tracking_ports(
    db: Session,
    payload: IpTrackingPortsUpdateRequest,
) -> list[IpTrackingPortItem]:
    """Memperbarui pilihan centang per-port MikroTik untuk pelacakan IP baru/hilang."""
    target_ids = [item.port_id for item in payload.ports]
    ports = {
        p.id: p
        for p in db.scalars(select(NetworkPort).where(NetworkPort.id.in_(target_ids)))
    }
    for toggle in payload.ports:
        port = ports.get(toggle.port_id)
        if port is None:
            continue
        port.track_ip_changes = toggle.track_ip_changes
        port.ip_tracking_configured = True
    db.commit()
    return list_ip_tracking_ports(db)
