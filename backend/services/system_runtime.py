"""Operasi runtime Prometheus & Thanos Compact (render konfigurasi atomik, reload, & validasi live)."""

from datetime import UTC, datetime
import os
from pathlib import Path
import re
import shutil

import httpx

from core.config import settings
from schemas.system import (
    DiskUsageInfo,
    RetentionEstimateInfo,
    RuntimeFlagCheck,
    RuntimeVerificationRead,
)

_DURATION_RE = re.compile(r"^(0d|[1-9][0-9]{0,3}[dwy])$")
_GLOBAL_INTERVAL_RE = re.compile(r"(^\s*scrape_interval:\s*)([^\s#]+)", re.MULTILINE)
_GLOBAL_EVAL_RE = re.compile(r"(^\s*evaluation_interval:\s*)([^\s#]+)", re.MULTILINE)
_runtime_http = httpx.Client(timeout=5.0)
_DEFAULT_ACTIVE_SERIES = 3500
_BYTES_PER_GB = 1024**3


def parse_duration_days(duration: str) -> int | None:
    """Mengubah durasi Thanos ('30d', '4w', '3y') menjadi hari; '0d' berarti None (selamanya)."""
    cleaned = duration.strip().lower()
    if cleaned == "0d":
        return None
    if not _DURATION_RE.match(cleaned):
        return None
    unit = cleaned[-1]
    amount = int(cleaned[:-1])
    if unit == "d":
        return amount
    if unit == "w":
        return amount * 7
    return amount * 365


def format_duration_label(duration: str) -> str:
    """Menampilkan label durasi Thanos berbahasa Indonesia yang mudah dipahami Admin."""
    days = parse_duration_days(duration)
    if days is None:
        return "Selamanya (0d)"
    if days >= 365 and days % 365 == 0:
        return f"{days // 365} tahun ({duration})"
    if days >= 30 and days % 30 == 0:
        return f"{days // 30} bulan ({duration})"
    return f"{days} hari ({duration})"


def format_interval_promql(seconds: int) -> str:
    if seconds >= 60 and seconds % 60 == 0:
        return f"{seconds // 60}m"
    return f"{seconds}s"


def parse_prom_interval_seconds(raw: str) -> int | None:
    cleaned = raw.strip().lower()
    match = re.match(r"^(\d+)(s|m|h)$", cleaned)
    if not match:
        return None
    val = int(match.group(1))
    unit = match.group(2)
    return val if unit == "s" else val * 60 if unit == "m" else val * 3600


def get_disk_usage_info() -> DiskUsageInfo:
    """Membaca sisa kapasitas disk fisik server tempat volume runtime/backend berada."""
    probe_path = Path(settings.runtime_config_dir)
    target = str(probe_path if probe_path.exists() else Path("."))
    usage = shutil.disk_usage(target)
    total_gb = round(usage.total / _BYTES_PER_GB, 2)
    used_gb = round(usage.used / _BYTES_PER_GB, 2)
    free_gb = round(usage.free / _BYTES_PER_GB, 2)
    used_pct = round((usage.used / usage.total) * 100.0, 1) if usage.total > 0 else 0.0
    return DiskUsageInfo(
        total_gb=total_gb,
        used_gb=used_gb,
        free_gb=free_gb,
        used_percent=used_pct,
    )


def fetch_active_series_count() -> int:
    """Mengambil jumlah time-series aktif dari Prometheus untuk estimasi disk yang realistis."""
    try:
        resp = _runtime_http.get(
            f"{settings.prometheus_admin_url.rstrip('/')}/api/v1/query",
            params={"query": "prometheus_tsdb_head_series"},
        )
        resp.raise_for_status()
        results = resp.json().get("data", {}).get("result", [])
        if results:
            return max(500, int(float(results[0]["value"][1])))
    except (httpx.HTTPError, ValueError, KeyError, IndexError):
        pass
    return _DEFAULT_ACTIVE_SERIES


def estimate_storage_mb(
    active_series: int,
    scrape_interval_seconds: int,
    retention_raw: str,
    retention_5m: str,
    retention_1h: str,
) -> RetentionEstimateInfo:
    """Estimasi pemakaian ruang penyimpanan MinIO/TSDB per tier (asumsi ~1.8 byte/sampel terkompresi)."""
    bytes_per_sample = 1.8
    samples_per_day_raw = 86_400 / max(5, scrape_interval_seconds)
    raw_mb_per_day = (active_series * samples_per_day_raw * bytes_per_sample) / (1024**2)
    # Blok 5m/1h menyimpan min/max/sum/count/counter (~5x struktur per interval)
    five_m_mb_per_day = (active_series * 288 * bytes_per_sample * 4.5) / (1024**2)
    one_h_mb_per_year = (active_series * 24 * 365 * bytes_per_sample * 4.5) / (1024**2)

    raw_days = parse_duration_days(retention_raw)
    five_m_days = parse_duration_days(retention_5m)
    one_h_days = parse_duration_days(retention_1h)

    est_raw = round(raw_mb_per_day * raw_days, 1) if raw_days is not None else None
    est_5m = round(five_m_mb_per_day * five_m_days, 1) if five_m_days is not None else None
    est_1h_year = round(one_h_mb_per_year, 1)
    effective_1h_years = (one_h_days / 365.0) if one_h_days is not None else 3.0
    total_3y = (
        (raw_mb_per_day * (raw_days if raw_days is not None else 1095))
        + (five_m_mb_per_day * (five_m_days if five_m_days is not None else 1095))
        + (one_h_mb_per_year * min(effective_1h_years, 3.0))
    )
    return RetentionEstimateInfo(
        active_series=active_series,
        estimated_raw_mb=est_raw,
        estimated_5m_mb=est_5m,
        estimated_1h_mb_per_year=est_1h_year,
        estimated_total_3y_mb=round(total_3y, 1),
    )


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(content, encoding="utf-8")
    os.chmod(tmp, 0o644)
    tmp.replace(path)


def render_runtime_configs(
    *,
    scrape_interval_seconds: int,
    retention_raw: str,
    retention_5m: str,
    retention_1h: str,
) -> tuple[bool, str]:
    """Menulis file runtime Prometheus & Thanos Compact secara atomik lalu memicu reload."""
    runtime_dir = Path(settings.runtime_config_dir)
    interval_str = format_interval_promql(scrape_interval_seconds)

    thanos_env_text = (
        f"THANOS_RETENTION_RAW={retention_raw}\n"
        f"THANOS_RETENTION_5M={retention_5m}\n"
        f"THANOS_RETENTION_1H={retention_1h}\n"
    )
    try:
        _atomic_write_text(runtime_dir / "thanos-retention.env", thanos_env_text)
    except OSError as exc:
        return False, f"Gagal menulis berkas retensi Thanos: {exc}"

    template_path = Path(settings.prometheus_template_path)
    if template_path.is_file():
        raw_yaml = template_path.read_text(encoding="utf-8")
        updated_yaml, n_scrape = _GLOBAL_INTERVAL_RE.subn(
            rf"\g<1>{interval_str}", raw_yaml, count=1
        )
        updated_yaml, _ = _GLOBAL_EVAL_RE.subn(
            rf"\g<1>{interval_str}", updated_yaml, count=1
        )
        if n_scrape == 0:
            return False, "Template prometheus.yml tidak memiliki baris scrape_interval global."
        try:
            _atomic_write_text(runtime_dir / "prometheus.yml", updated_yaml)
        except OSError as exc:
            return False, f"Gagal menulis berkas konfigurasi Prometheus: {exc}"

    reload_url = f"{settings.prometheus_admin_url.rstrip('/')}/-/reload"
    try:
        resp = _runtime_http.post(reload_url)
        if resp.is_error:
            return (
                False,
                f"Berkas tersimpan, namun reload Prometheus ditolak (HTTP {resp.status_code}).",
            )
    except httpx.HTTPError as exc:
        return (
            False,
            f"Berkas konfigurasi tersimpan, namun Prometheus belum merespons reload ({type(exc).__name__}).",
        )

    return (
        True,
        "Konfigurasi Prometheus berhasil di-reload. Thanos Compact akan menerapkan retensi baru dalam ±5–10 detik.",
    )


def _check_prometheus_config(expected_interval_seconds: int) -> RuntimeFlagCheck:
    expected = format_interval_promql(expected_interval_seconds)
    try:
        resp = _runtime_http.get(
            f"{settings.prometheus_admin_url.rstrip('/')}/api/v1/status/config"
        )
        resp.raise_for_status()
        yaml_text = str(resp.json().get("data", {}).get("yaml", ""))
        match = _GLOBAL_INTERVAL_RE.search(yaml_text)
        actual = match.group(2) if match else "tidak terbaca"
        actual_secs = parse_prom_interval_seconds(actual)
        matched = actual_secs == expected_interval_seconds
        return RuntimeFlagCheck(
            component="Prometheus",
            setting_label="Interval Rekam (scrape_interval)",
            expected=expected,
            actual=actual,
            matched=matched,
            reachable=True,
            detail=(
                "Cocok dengan pengaturan aktif."
                if matched
                else "Berbeda dari target — coba reload ulang atau periksa log Prometheus."
            ),
        )
    except (httpx.HTTPError, ValueError) as exc:
        return RuntimeFlagCheck(
            component="Prometheus",
            setting_label="Interval Rekam (scrape_interval)",
            expected=expected,
            actual="tidak terjangkau",
            matched=False,
            reachable=False,
            detail=f"Endpoint status Prometheus belum terjangkau ({type(exc).__name__}).",
        )


def _check_thanos_flags(
    retention_raw: str, retention_5m: str, retention_1h: str
) -> list[RuntimeFlagCheck]:
    expected_map = [
        ("retention.resolution-raw", "Masa Simpan Data Mentah (RAW)", retention_raw),
        ("retention.resolution-5m", "Masa Simpan Ringkasan 5 Menit", retention_5m),
        ("retention.resolution-1h", "Masa Simpan Ringkasan 1 Jam", retention_1h),
    ]
    try:
        resp = _runtime_http.get(
            f"{settings.thanos_compact_url.rstrip('/')}/api/v1/status/flags"
        )
        resp.raise_for_status()
        flags = resp.json().get("data", {})
        checks: list[RuntimeFlagCheck] = []
        for flag_name, label, expected in expected_map:
            actual = str(flags.get(flag_name, "tidak terbaca")).strip()
            exp_days = parse_duration_days(expected)
            act_days = parse_duration_days(actual)
            matched = (actual == expected) or (
                expected != "tidak terbaca"
                and actual != "tidak terbaca"
                and exp_days == act_days
            )
            checks.append(
                RuntimeFlagCheck(
                    component="Thanos Compact",
                    setting_label=label,
                    expected=expected,
                    actual=actual,
                    matched=matched,
                    reachable=True,
                    detail=(
                        "Flag proses Thanos Compact sudah sesuai."
                        if matched
                        else "Belum sesuai — tunggu ±10 detik agar watcher me-restart proses atau cek log."
                    ),
                )
            )
        return checks
    except (httpx.HTTPError, ValueError) as exc:
        return [
            RuntimeFlagCheck(
                component="Thanos Compact",
                setting_label=label,
                expected=expected,
                actual="tidak terjangkau",
                matched=False,
                reachable=False,
                detail=f"Endpoint flag Thanos Compact belum terjangkau ({type(exc).__name__}).",
            )
            for _flag, label, expected in expected_map
        ]


def build_manual_validation_steps(
    scrape_interval_seconds: int,
    retention_raw: str,
    retention_5m: str,
    retention_1h: str,
) -> list[str]:
    """Daftar langkah validasi mandiri bagi Admin agar tidak bergantung buta pada klaim AI."""
    interval = format_interval_promql(scrape_interval_seconds)
    return [
        (
            f"Cek langsung di UI ini: klik tombol 'Uji Validasi Ulang' ±15 detik setelah menyimpan "
            f"dan pastikan ke-4 indikator berstatus COCOK ({interval}, RAW={retention_raw}, "
            f"5m={retention_5m}, 1h={retention_1h})."
        ),
        (
            "Validasi CLI Prometheus (di server Docker): "
            "docker compose exec prometheus wget -qO- http://127.0.0.1:9090/api/v1/status/config "
            f"| grep -m2 'scrape_interval:' (harus tertulis {interval})."
        ),
        (
            "Validasi CLI Thanos Compact (di server Docker): "
            "docker compose exec backend python -c \"import urllib.request; "
            "print(urllib.request.urlopen('http://thanos-compact:10902/api/v1/status/flags').read().decode())\" "
            f"(pastikan resolution-raw={retention_raw}, 5m={retention_5m}, 1h={retention_1h})."
        ),
        (
            "Cek log apakah terjadi error restart atau izin tulis: "
            "docker compose logs --tail=30 thanos-compact prometheus"
        ),
    ]


def verify_runtime_values(
    *,
    scrape_interval_seconds: int,
    retention_raw: str,
    retention_5m: str,
    retention_1h: str,
) -> RuntimeVerificationRead:
    """Membandingkan konfigurasi yang tersimpan vs flag aktual yang sedang berjalan."""
    checks = [
        _check_prometheus_config(scrape_interval_seconds),
        *_check_thanos_flags(retention_raw, retention_5m, retention_1h),
    ]
    all_matched = all(c.matched for c in checks)
    all_reachable = all(c.reachable for c in checks)
    if all_matched:
        summary = "Tervalidasi: seluruh nilai aktif di Prometheus dan Thanos Compact cocok dengan pengaturan."
    elif not all_reachable:
        summary = (
            "Belum dapat diverifikasi penuh: Prometheus atau Thanos Compact belum terjangkau dari "
            "backend. Jalankan langkah cek manual di server."
        )
    else:
        summary = (
            "Peringatan: ada perbedaan antara pengaturan tersimpan dan proses yang sedang berjalan. "
            "Tunggu ±10 detik lalu uji ulang atau periksa log container."
        )
    return RuntimeVerificationRead(
        verified=all_matched,
        checked_at=datetime.now(UTC),
        summary=summary,
        checks=checks,
        manual_validation_steps=build_manual_validation_steps(
            scrape_interval_seconds, retention_raw, retention_5m, retention_1h
        ),
    )
