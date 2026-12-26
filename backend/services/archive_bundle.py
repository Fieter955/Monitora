"""Pembuatan, ekstraksi aman, & merge idempoten paket arsip .tar.gz dan full snapshot."""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import shutil
import stat
import subprocess
import tarfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from core.config import settings
from core.exceptions import InvalidArgumentError, ServiceUnavailableError
from models.device import Device
from models.incident import IncidentRecord
from models.ip_discovery import ConnectivityOutageEvent, DiscoveredIpEndpoint, IpActivityEvent
from models.user import User
from services.nas_storage import compute_file_sha256

MANIFEST_VERSION = "v1"
_MAX_EXTRACT_BYTES = 16 * 1024**3  # 16 GiB batas proteksi zip-bomb
_MAX_TAR_MEMBERS = 200_000


@dataclass(frozen=True)
class PostgresExportResult:
    """Ringkasan hasil export tabel riwayat PostgreSQL pada rentang tanggal."""

    counts: dict[str, int]
    exported_ids: dict[str, list[int]]


def _to_iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    dt = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return dt.isoformat()


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


def compute_row_dedup_hash(table_name: str, row: dict[str, Any]) -> str:
    """Menghitung sidik jari deterministik baris log agar merge arsip 100% idempoten."""
    if table_name == "connectivity_outage_events":
        parts = [
            row.get("scope", ""),
            row.get("device_name", ""),
            row.get("interface_name", ""),
            row.get("cause_code", ""),
            row.get("started_at", ""),
            row.get("resolved_at", ""),
        ]
    elif table_name == "ip_activity_events":
        parts = [
            row.get("gateway_device_name", ""),
            row.get("port_name", ""),
            row.get("ip_address", ""),
            row.get("mac_address", ""),
            row.get("event_type", ""),
            row.get("occurred_at", ""),
        ]
    else:
        parts = [
            row.get("fingerprint", ""),
            row.get("title", ""),
            row.get("started_at", ""),
            row.get("resolved_at", ""),
        ]
    joined = "|".join(str(p or "") for p in parts)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def _outage_to_dict(row: ConnectivityOutageEvent) -> dict[str, Any]:
    data = {
        "scope": row.scope,
        "device_id": row.device_id,
        "device_name": row.device_name,
        "interface_name": row.interface_name,
        "cause_code": row.cause_code,
        "summary": row.summary,
        "status": row.status,
        "started_at": _to_iso(row.started_at),
        "resolved_at": _to_iso(row.resolved_at),
        "duration_seconds": row.duration_seconds,
    }
    data["archive_dedup_hash"] = row.archive_dedup_hash or compute_row_dedup_hash(
        "connectivity_outage_events", data
    )
    return data


def _ip_event_to_dict(row: IpActivityEvent) -> dict[str, Any]:
    data = {
        "endpoint_id": row.endpoint_id,
        "gateway_device_id": row.gateway_device_id,
        "gateway_device_name": row.gateway_device_name,
        "port_name": row.port_name,
        "downstream_device_name": row.downstream_device_name,
        "ip_address": row.ip_address,
        "mac_address": row.mac_address,
        "mac_vendor": row.mac_vendor,
        "matched_device_name": row.matched_device_name,
        "event_type": row.event_type,
        "occurred_at": _to_iso(row.occurred_at),
        "offline_duration_seconds": row.offline_duration_seconds,
        "detail": row.detail,
    }
    data["archive_dedup_hash"] = row.archive_dedup_hash or compute_row_dedup_hash(
        "ip_activity_events", data
    )
    return data


def _incident_to_dict(row: IncidentRecord) -> dict[str, Any]:
    data = {
        "fingerprint": row.fingerprint,
        "status": row.status,
        "severity": row.severity,
        "title": row.title,
        "root_device_id": row.root_device_id,
        "root_device_name": row.root_device_name,
        "root_device_kind": row.root_device_kind,
        "location_path": row.location_path,
        "uplink_summary": row.uplink_summary,
        "alert_codes_json": row.alert_codes_json,
        "downstream_count": row.downstream_count,
        "downstream_summary_json": row.downstream_summary_json,
        "auto_probe_json": row.auto_probe_json,
        "triage_verdict": row.triage_verdict,
        "stock_hint_json": row.stock_hint_json,
        "root_cause_category": row.root_cause_category,
        "resolution_notes": row.resolution_notes,
        "resolved_by_id": row.resolved_by_id,
        "resolved_by_username": row.resolved_by_username,
        "started_at": _to_iso(row.started_at),
        "last_seen_at": _to_iso(row.last_seen_at),
        "resolved_at": _to_iso(row.resolved_at),
        "duration_seconds": row.duration_seconds,
        "last_probed_at": _to_iso(row.last_probed_at),
        "telegram_notified_at": _to_iso(row.telegram_notified_at),
        "telegram_resolved_notified_at": _to_iso(row.telegram_resolved_notified_at),
    }
    data["archive_dedup_hash"] = row.archive_dedup_hash or compute_row_dedup_hash(
        "incident_records", data
    )
    return data


def preview_postgres_range(
    db: Session,
    start_dt: datetime,
    end_dt: datetime,
) -> dict[str, int]:
    """Menghitung jumlah baris log resolved yang masuk rentang tanggal arsip."""
    outages = list(
        db.scalars(
            select(ConnectivityOutageEvent.id).where(
                ConnectivityOutageEvent.status == "resolved",
                ConnectivityOutageEvent.started_at >= start_dt,
                ConnectivityOutageEvent.started_at <= end_dt,
            )
        )
    )
    ip_events = list(
        db.scalars(
            select(IpActivityEvent.id).where(
                IpActivityEvent.occurred_at >= start_dt,
                IpActivityEvent.occurred_at <= end_dt,
            )
        )
    )
    incidents = list(
        db.scalars(
            select(IncidentRecord.id).where(
                IncidentRecord.status == "resolved",
                IncidentRecord.started_at >= start_dt,
                IncidentRecord.started_at <= end_dt,
            )
        )
    )
    return {
        "outages": len(outages),
        "ip_events": len(ip_events),
        "incidents": len(incidents),
    }


def _write_jsonl_gz(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")


def _read_jsonl_gz(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    rows: list[dict[str, Any]] = []
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            stripped = line.strip()
            if stripped:
                rows.append(json.loads(stripped))
    return rows


def export_postgres_range(
    db: Session,
    start_dt: datetime,
    end_dt: datetime,
    dest_dir: Path,
) -> PostgresExportResult:
    """Mengekspor log outage, aktivitas IP Hub, dan insiden resolved ke JSONL.gz."""
    pg_dir = dest_dir / "postgres"
    pg_dir.mkdir(parents=True, exist_ok=True)

    outages = list(
        db.scalars(
            select(ConnectivityOutageEvent)
            .where(
                ConnectivityOutageEvent.status == "resolved",
                ConnectivityOutageEvent.started_at >= start_dt,
                ConnectivityOutageEvent.started_at <= end_dt,
            )
            .order_by(ConnectivityOutageEvent.started_at.asc())
        )
    )
    ip_events = list(
        db.scalars(
            select(IpActivityEvent)
            .where(
                IpActivityEvent.occurred_at >= start_dt,
                IpActivityEvent.occurred_at <= end_dt,
            )
            .order_by(IpActivityEvent.occurred_at.asc())
        )
    )
    incidents = list(
        db.scalars(
            select(IncidentRecord)
            .where(
                IncidentRecord.status == "resolved",
                IncidentRecord.started_at >= start_dt,
                IncidentRecord.started_at <= end_dt,
            )
            .order_by(IncidentRecord.started_at.asc())
        )
    )

    _write_jsonl_gz(
        pg_dir / "connectivity_outage_events.jsonl.gz",
        [_outage_to_dict(row) for row in outages],
    )
    _write_jsonl_gz(
        pg_dir / "ip_activity_events.jsonl.gz",
        [_ip_event_to_dict(row) for row in ip_events],
    )
    _write_jsonl_gz(
        pg_dir / "incident_records.jsonl.gz",
        [_incident_to_dict(row) for row in incidents],
    )

    return PostgresExportResult(
        counts={
            "outages": len(outages),
            "ip_events": len(ip_events),
            "incidents": len(incidents),
        },
        exported_ids={
            "outages": [r.id for r in outages],
            "ip_events": [r.id for r in ip_events],
            "incidents": [r.id for r in incidents],
        },
    )


def prune_postgres_exported(db: Session, exported_ids: dict[str, list[int]]) -> dict[str, int]:
    """Menghapus hanya baris resolved yang sudah tervalidasi masuk ke arsip."""
    deleted = {"outages": 0, "ip_events": 0, "incidents": 0}
    outage_ids = exported_ids.get("outages", [])
    if outage_ids:
        res = db.execute(
            delete(ConnectivityOutageEvent).where(
                ConnectivityOutageEvent.id.in_(outage_ids),
                ConnectivityOutageEvent.status == "resolved",
            )
        )
        deleted["outages"] = int(res.rowcount or 0)
    ip_ids = exported_ids.get("ip_events", [])
    if ip_ids:
        res = db.execute(delete(IpActivityEvent).where(IpActivityEvent.id.in_(ip_ids)))
        deleted["ip_events"] = int(res.rowcount or 0)
    inc_ids = exported_ids.get("incidents", [])
    if inc_ids:
        res = db.execute(
            delete(IncidentRecord).where(
                IncidentRecord.id.in_(inc_ids),
                IncidentRecord.status == "resolved",
            )
        )
        deleted["incidents"] = int(res.rowcount or 0)
    db.commit()
    return deleted


def merge_postgres_archive(db: Session, src_dir: Path, archive_uid: str) -> dict[str, int]:
    """Menyisipkan baris arsip secara idempoten dengan tag restored_archive_uid."""
    pg_dir = src_dir / "postgres"
    if not pg_dir.is_dir():
        return {"outages": 0, "ip_events": 0, "incidents": 0}

    valid_device_ids = set(db.scalars(select(Device.id)))
    valid_user_ids = set(db.scalars(select(User.id)))
    valid_endpoint_ids = set(db.scalars(select(DiscoveredIpEndpoint.id)))

    inserted = {"outages": 0, "ip_events": 0, "incidents": 0}

    existing_outage_hashes = {
        h
        for h in db.scalars(
            select(ConnectivityOutageEvent.archive_dedup_hash).where(
                ConnectivityOutageEvent.archive_dedup_hash.is_not(None)
            )
        )
    }
    for row in db.scalars(
        select(ConnectivityOutageEvent).where(ConnectivityOutageEvent.archive_dedup_hash.is_(None))
    ):
        existing_outage_hashes.add(
            compute_row_dedup_hash("connectivity_outage_events", _outage_to_dict(row))
        )

    for payload in _read_jsonl_gz(pg_dir / "connectivity_outage_events.jsonl.gz"):
        dedup = payload.get("archive_dedup_hash") or compute_row_dedup_hash(
            "connectivity_outage_events", payload
        )
        if dedup in existing_outage_hashes:
            continue
        dev_id = payload.get("device_id")
        db.add(
            ConnectivityOutageEvent(
                scope=str(payload.get("scope") or "device"),
                device_id=dev_id if dev_id in valid_device_ids else None,
                device_name=str(payload.get("device_name") or ""),
                interface_name=str(payload.get("interface_name") or ""),
                cause_code=str(payload.get("cause_code") or ""),
                summary=str(payload.get("summary") or "")[:255],
                status=str(payload.get("status") or "resolved"),
                started_at=_parse_iso(payload.get("started_at")) or datetime.now(UTC),
                resolved_at=_parse_iso(payload.get("resolved_at")),
                duration_seconds=payload.get("duration_seconds"),
                restored_archive_uid=archive_uid,
                archive_dedup_hash=dedup,
            )
        )
        existing_outage_hashes.add(dedup)
        inserted["outages"] += 1

    existing_ip_hashes = {
        h
        for h in db.scalars(
            select(IpActivityEvent.archive_dedup_hash).where(
                IpActivityEvent.archive_dedup_hash.is_not(None)
            )
        )
    }
    for row in db.scalars(
        select(IpActivityEvent).where(IpActivityEvent.archive_dedup_hash.is_(None))
    ):
        existing_ip_hashes.add(compute_row_dedup_hash("ip_activity_events", _ip_event_to_dict(row)))

    for payload in _read_jsonl_gz(pg_dir / "ip_activity_events.jsonl.gz"):
        dedup = payload.get("archive_dedup_hash") or compute_row_dedup_hash(
            "ip_activity_events", payload
        )
        if dedup in existing_ip_hashes:
            continue
        gw_id = payload.get("gateway_device_id")
        ep_id = payload.get("endpoint_id")
        db.add(
            IpActivityEvent(
                endpoint_id=ep_id if ep_id in valid_endpoint_ids else None,
                gateway_device_id=gw_id if gw_id in valid_device_ids else None,
                gateway_device_name=str(payload.get("gateway_device_name") or ""),
                port_name=str(payload.get("port_name") or ""),
                downstream_device_name=str(payload.get("downstream_device_name") or ""),
                ip_address=str(payload.get("ip_address") or ""),
                mac_address=str(payload.get("mac_address") or ""),
                mac_vendor=str(payload.get("mac_vendor") or ""),
                matched_device_name=str(payload.get("matched_device_name") or ""),
                event_type=str(payload.get("event_type") or "ip_appeared"),
                occurred_at=_parse_iso(payload.get("occurred_at")) or datetime.now(UTC),
                offline_duration_seconds=payload.get("offline_duration_seconds"),
                detail=str(payload.get("detail") or "")[:255],
                restored_archive_uid=archive_uid,
                archive_dedup_hash=dedup,
            )
        )
        existing_ip_hashes.add(dedup)
        inserted["ip_events"] += 1

    existing_inc_hashes = {
        h
        for h in db.scalars(
            select(IncidentRecord.archive_dedup_hash).where(
                IncidentRecord.archive_dedup_hash.is_not(None)
            )
        )
    }
    for row in db.scalars(
        select(IncidentRecord).where(IncidentRecord.archive_dedup_hash.is_(None))
    ):
        existing_inc_hashes.add(compute_row_dedup_hash("incident_records", _incident_to_dict(row)))

    for payload in _read_jsonl_gz(pg_dir / "incident_records.jsonl.gz"):
        dedup = payload.get("archive_dedup_hash") or compute_row_dedup_hash(
            "incident_records", payload
        )
        if dedup in existing_inc_hashes:
            continue
        root_id = payload.get("root_device_id")
        res_user_id = payload.get("resolved_by_id")
        db.add(
            IncidentRecord(
                fingerprint=str(payload.get("fingerprint") or ""),
                status=str(payload.get("status") or "resolved"),
                severity=str(payload.get("severity") or "warning"),
                title=str(payload.get("title") or "Insiden"),
                root_device_id=root_id if root_id in valid_device_ids else None,
                root_device_name=str(payload.get("root_device_name") or ""),
                root_device_kind=str(payload.get("root_device_kind") or ""),
                location_path=str(payload.get("location_path") or ""),
                uplink_summary=str(payload.get("uplink_summary") or ""),
                alert_codes_json=str(payload.get("alert_codes_json") or "[]"),
                downstream_count=int(payload.get("downstream_count") or 0),
                downstream_summary_json=str(payload.get("downstream_summary_json") or "{}"),
                auto_probe_json=str(payload.get("auto_probe_json") or "{}"),
                triage_verdict=str(payload.get("triage_verdict") or ""),
                stock_hint_json=str(payload.get("stock_hint_json") or "{}"),
                root_cause_category=str(payload.get("root_cause_category") or ""),
                resolution_notes=str(payload.get("resolution_notes") or ""),
                resolved_by_id=res_user_id if res_user_id in valid_user_ids else None,
                resolved_by_username=str(payload.get("resolved_by_username") or ""),
                started_at=_parse_iso(payload.get("started_at")) or datetime.now(UTC),
                last_seen_at=_parse_iso(payload.get("last_seen_at")) or datetime.now(UTC),
                resolved_at=_parse_iso(payload.get("resolved_at")),
                duration_seconds=payload.get("duration_seconds"),
                last_probed_at=_parse_iso(payload.get("last_probed_at")),
                telegram_notified_at=_parse_iso(payload.get("telegram_notified_at")),
                telegram_resolved_notified_at=_parse_iso(
                    payload.get("telegram_resolved_notified_at")
                ),
                restored_archive_uid=archive_uid,
                archive_dedup_hash=dedup,
            )
        )
        existing_inc_hashes.add(dedup)
        inserted["incidents"] += 1

    db.commit()
    return inserted


def unmount_postgres_archive(db: Session, archive_uid: str) -> dict[str, int]:
    """Menghapus hanya baris PostgreSQL hasil mount dari archive_uid tertentu."""
    res_o = db.execute(
        delete(ConnectivityOutageEvent).where(
            ConnectivityOutageEvent.restored_archive_uid == archive_uid
        )
    )
    res_ip = db.execute(
        delete(IpActivityEvent).where(IpActivityEvent.restored_archive_uid == archive_uid)
    )
    res_inc = db.execute(
        delete(IncidentRecord).where(IncidentRecord.restored_archive_uid == archive_uid)
    )
    db.commit()
    return {
        "outages": int(res_o.rowcount or 0),
        "ip_events": int(res_ip.rowcount or 0),
        "incidents": int(res_inc.rowcount or 0),
    }


def _archive_directory_safely(
    src_dir: Path,
    dest_tar_gz: Path,
    *,
    skip_names: tuple[str, ...] = (),
    warnings: list[str],
    label: str,
) -> bool:
    if not src_dir.is_dir():
        warnings.append(f"Direktori {label} tidak ditemukan di server ({src_dir}).")
        return False
    skipped_errors = 0
    with tarfile.open(dest_tar_gz, mode="w:gz") as tf:
        for root, dirs, files in os.walk(src_dir, followlinks=False):
            root_path = Path(root)
            rel_root = root_path.relative_to(src_dir).as_posix()
            dirs[:] = [
                d
                for d in dirs
                if not any(
                    (f"{rel_root}/{d}" if rel_root != "." else d).endswith(skip)
                    for skip in skip_names
                )
            ]
            for filename in files:
                if filename.endswith(".sock") or filename.endswith(".pid"):
                    continue
                full_path = root_path / filename
                rel_posix = full_path.relative_to(src_dir).as_posix()
                if any(
                    rel_posix.endswith(skip) or f"/{skip}/" in f"/{rel_posix}"
                    for skip in skip_names
                ):
                    continue
                try:
                    st = os.lstat(full_path)
                except OSError:
                    skipped_errors += 1
                    continue
                if (
                    stat.S_ISSOCK(st.st_mode)
                    or stat.S_ISFIFO(st.st_mode)
                    or stat.S_ISLNK(st.st_mode)
                ):
                    continue
                try:
                    tf.add(full_path, arcname=rel_posix, recursive=False)
                except (PermissionError, OSError):
                    skipped_errors += 1
    if skipped_errors > 0:
        warnings.append(
            f"{label}: {skipped_errors} berkas dilewati karena izin baca atau berubah saat backup."
        )
    return True


def _run_pg_dump(dest_gz: Path, warnings: list[str]) -> None:
    db_url = settings.database_url
    if db_url.startswith("sqlite"):
        db_file = db_url.split("///", 1)[-1]
        if db_file and db_file != ":memory:" and Path(db_file).is_file():
            with Path(db_file).open("rb") as src, gzip.open(dest_gz, "wb") as dst:
                shutil.copyfileobj(src, dst)
        else:
            with gzip.open(dest_gz, "wt", encoding="utf-8") as dst:
                dst.write("-- SQLite in-memory placeholder snapshot\n")
        return

    parsed = urlparse(db_url.replace("postgresql+psycopg://", "postgresql://"))
    if not parsed.hostname or not parsed.path:
        raise ServiceUnavailableError("DATABASE_URL tidak valid untuk proses pg_dump.")
    env = os.environ.copy()
    if parsed.password:
        env["PGPASSWORD"] = parsed.password
    cmd = [
        "pg_dump",
        "--no-owner",
        "--no-privileges",
        "-h",
        parsed.hostname,
        "-p",
        str(parsed.port or 5432),
        "-U",
        parsed.username or "monitoring",
        "-d",
        parsed.path.lstrip("/"),
    ]
    if shutil.which("pg_dump") is None:
        warnings.append("Utilitas pg_dump belum tersedia di environment ini.")
        return
    with gzip.open(dest_gz, "wb") as out_fh:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        assert proc.stdout is not None
        shutil.copyfileobj(proc.stdout, out_fh)
        _, stderr_bytes = proc.communicate(timeout=300)
    if proc.returncode != 0:
        err = stderr_bytes.decode("utf-8", errors="replace").strip()
        raise ServiceUnavailableError(f"pg_dump gagal (kode {proc.returncode}): {err}")


def _run_mariadb_dump(dest_gz: Path, warnings: list[str]) -> None:
    if not settings.enable_librenms or not settings.librenms_db_password:
        warnings.append(
            "Snapshot database LibreNMS dilewati (LibreNMS nonaktif atau password belum diatur)."
        )
        return
    dump_bin = shutil.which("mariadb-dump") or shutil.which("mysqldump")
    if dump_bin is None:
        warnings.append("Utilitas mariadb-dump belum tersedia di container backend.")
        return
    env = os.environ.copy()
    env["MYSQL_PWD"] = settings.librenms_db_password
    cmd = [
        dump_bin,
        "--single-transaction",
        "--quick",
        "-h",
        settings.librenms_db_host,
        "-P",
        str(settings.librenms_db_port),
        "-u",
        settings.librenms_db_user,
        settings.librenms_db_name,
    ]
    try:
        with gzip.open(dest_gz, "wb") as out_fh:
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
            assert proc.stdout is not None
            shutil.copyfileobj(proc.stdout, out_fh)
            _, stderr_bytes = proc.communicate(timeout=300)
        if proc.returncode != 0:
            dest_gz.unlink(missing_ok=True)
            err = stderr_bytes.decode("utf-8", errors="replace").strip()
            warnings.append(f"Snapshot database LibreNMS gagal: {err}")
    except Exception as exc:
        dest_gz.unlink(missing_ok=True)
        warnings.append(f"Snapshot database LibreNMS dilewati: {exc}")


def build_full_snapshot_dir(dest_dir: Path, *, include_librenms: bool = True) -> list[str]:
    """Membuat snapshot lengkap (PostgreSQL + konfigurasi runtime + LibreNMS opsional)."""
    snap_dir = dest_dir / "snapshot"
    snap_dir.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []

    _run_pg_dump(snap_dir / "postgres.sql.gz", warnings)
    _archive_directory_safely(
        Path(settings.runtime_config_dir),
        snap_dir / "runtime-config.tar.gz",
        skip_names=(".tmp", "thanos-compact.pause"),
        warnings=warnings,
        label="Konfigurasi Runtime Monitora",
    )
    if include_librenms:
        _run_mariadb_dump(snap_dir / "librenms.sql.gz", warnings)
        _archive_directory_safely(
            Path(settings.librenms_data_dir),
            snap_dir / "librenms-config.tar.gz",
            skip_names=("cache", "logs", "sessions", ".sock"),
            warnings=warnings,
            label="Konfigurasi LibreNMS",
        )
        _archive_directory_safely(
            Path(settings.librenms_rrd_dir),
            snap_dir / "librenms-rrd.tar.gz",
            skip_names=(".tmp",),
            warnings=warnings,
            label="Data RRD LibreNMS",
        )
    return warnings


def create_tar_bundle(
    source_dir: Path,
    tar_path: Path,
    manifest: dict[str, Any],
) -> tuple[int, str, dict[str, Any]]:
    """Menulis manifest.json dengan checksum per berkas lalu mengemas .tar.gz."""
    files_sha256: dict[str, str] = {}
    for file_path in sorted(source_dir.rglob("*")):
        if not file_path.is_file():
            continue
        rel = file_path.relative_to(source_dir).as_posix()
        if rel == "manifest.json":
            continue
        files_sha256[rel] = compute_file_sha256(file_path)

    full_manifest = {
        **manifest,
        "manifest_version": MANIFEST_VERSION,
        "files_sha256": files_sha256,
    }
    manifest_path = source_dir / "manifest.json"
    manifest_path.write_text(
        json.dumps(full_manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    tar_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_tar = tar_path.with_name(f".{tar_path.name}.part")
    try:
        with tarfile.open(tmp_tar, mode="w:gz") as tf:
            tf.add(manifest_path, arcname="manifest.json", recursive=False)
            for rel in sorted(files_sha256):
                tf.add(source_dir / rel, arcname=rel, recursive=False)
        tmp_tar.replace(tar_path)
    except Exception:
        tmp_tar.unlink(missing_ok=True)
        raise

    size_bytes = tar_path.stat().st_size
    bundle_sha256 = compute_file_sha256(tar_path)
    return size_bytes, bundle_sha256, full_manifest


def read_manifest_from_tar(tar_path: Path) -> dict[str, Any]:
    """Membaca manifest.json dari dalam paket .tar.gz tanpa mengekstrak seluruh isi."""
    try:
        with tarfile.open(tar_path, mode="r:gz") as tf:
            member = tf.getmember("manifest.json")
            if not member.isfile() or member.size > 16 * 1024 * 1024:
                raise InvalidArgumentError("manifest.json dalam paket arsip tidak valid.")
            fh = tf.extractfile(member)
            if fh is None:
                raise InvalidArgumentError("manifest.json tidak dapat dibaca.")
            raw = fh.read().decode("utf-8")
            data = json.loads(raw)
    except (tarfile.TarError, KeyError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise InvalidArgumentError(
            f"Paket arsip tidak memiliki manifest.json valid: {exc}"
        ) from exc
    if not isinstance(data, dict) or not data.get("archive_uid"):
        raise InvalidArgumentError("Struktur manifest.json paket arsip tidak lengkap.")
    return data


def safe_extract_tar(
    tar_path: Path,
    extract_dir: Path,
    *,
    max_total_bytes: int = _MAX_EXTRACT_BYTES,
) -> dict[str, Any]:
    """Mengekstrak .tar.gz secara aman (anti tar-slip, symlink, & zip-bomb) lalu cek SHA-256."""
    root = extract_dir.resolve()
    root.mkdir(parents=True, exist_ok=True)
    total_bytes = 0
    member_count = 0

    try:
        with tarfile.open(tar_path, mode="r:gz") as tf:
            for member in tf.getmembers():
                member_count += 1
                if member_count > _MAX_TAR_MEMBERS:
                    raise InvalidArgumentError("Jumlah berkas di dalam arsip melebihi batas aman.")
                if member.issym() or member.islnk() or member.isdev() or member.isfifo():
                    raise InvalidArgumentError(
                        f"Paket arsip mengandung tipe berkas terlarang: {member.name}"
                    )
                if (
                    member.name.startswith("/")
                    or member.name.startswith("\\")
                    or ".." in Path(member.name).parts
                ):
                    raise InvalidArgumentError(
                        f"Path tidak aman terdeteksi di dalam paket arsip: {member.name}"
                    )
                target = (root / member.name).resolve()
                if target != root and root not in target.parents:
                    raise InvalidArgumentError(
                        f"Upaya path traversal terdeteksi di dalam paket arsip: {member.name}"
                    )
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                if not member.isfile():
                    continue
                total_bytes += int(member.size or 0)
                if total_bytes > max_total_bytes:
                    raise InvalidArgumentError("Ukuran ekstraksi arsip melebihi batas aman server.")
                target.parent.mkdir(parents=True, exist_ok=True)
                src = tf.extractfile(member)
                if src is None:
                    continue
                with target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
    except tarfile.TarError as exc:
        raise InvalidArgumentError(f"Berkas arsip .tar.gz rusak atau tidak valid: {exc}") from exc

    manifest_path = root / "manifest.json"
    if not manifest_path.is_file():
        raise InvalidArgumentError("Paket arsip tidak memiliki berkas manifest.json.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    expected_files: dict[str, str] = manifest.get("files_sha256") or {}
    for rel, expected_hash in expected_files.items():
        if ".." in Path(rel).parts or rel.startswith("/"):
            raise InvalidArgumentError(f"Path checksum tidak valid di manifest: {rel}")
        file_path = (root / rel).resolve()
        if root not in file_path.parents or not file_path.is_file():
            raise InvalidArgumentError(f"Berkas arsip hilang dari paket: {rel}")
        actual_hash = compute_file_sha256(file_path)
        if actual_hash.lower() != str(expected_hash).lower():
            raise InvalidArgumentError(f"Checksum SHA-256 tidak cocok untuk berkas {rel}.")
    return manifest
