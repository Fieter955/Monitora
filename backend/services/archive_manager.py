"""Orchestrator utama siklus arsip rentang tanggal, full snapshot, prune aman, & mount/unmount."""

from __future__ import annotations

import json
import logging
import re
import shutil
import threading
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import settings
from core.exceptions import (
    ConflictError,
    InvalidArgumentError,
    NotFoundError,
    PayloadTooLargeError,
    ServiceUnavailableError,
)
from core.security import decrypt_credentials, encrypt_credentials
from db.session import SessionLocal
from models.archive import DataArchive, NasStorageConfig
from models.user import User, utcnow
from schemas.archive import (
    ArchiveCreateRequest,
    ArchivePreviewNotice,
    ArchivePreviewRequest,
    ArchivePreviewResponse,
    DataArchiveRead,
    MountedArchiveSummaryItem,
    MountedArchiveSummaryResponse,
    NasConfigRead,
    NasConfigUpdate,
    NasScanResponse,
    NasTestRequest,
    NasTestResponse,
    PostgresArchiveCounts,
    SnapshotCreateRequest,
)
from services.archive_bundle import (
    build_full_snapshot_dir,
    create_tar_bundle,
    export_postgres_range,
    merge_postgres_archive,
    preview_postgres_range,
    prune_postgres_exported,
    read_manifest_from_tar,
    safe_extract_tar,
    unmount_postgres_archive,
)
from services.nas_storage import (
    NasBackend,
    NasConnectionParams,
    build_nas_backend,
    cleanup_stale_staging_parts,
    compute_file_sha256,
    ensure_local_staging_dir,
    validate_archive_filename,
    validate_nas_target,
)
from services.thanos_archive import (
    clear_compact_pause_flag,
    delete_blocks_from_bucket,
    export_blocks_to_dir,
    list_thanos_blocks,
    pause_thanos_compact,
    plan_thanos_blocks,
    upload_blocks_to_archive_bucket,
)

logger = logging.getLogger("monitora.archives")

SINGLETON_NAS_ID = 1
_JOB_LOCK = threading.Lock()
_SAFE_SLUG_RE = re.compile(r"[^a-zA-Z0-9._-]+")
_UPLOAD_CHUNK_SIZE = 1024 * 1024


def _ensure_aware_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


def _json_list(raw: str) -> list[str]:
    try:
        parsed = json.loads(raw or "[]")
        return [str(x) for x in parsed] if isinstance(parsed, list) else []
    except json.JSONDecodeError:
        return []


def _json_counts(raw: str) -> PostgresArchiveCounts:
    try:
        parsed = json.loads(raw or "{}")
        if not isinstance(parsed, dict):
            return PostgresArchiveCounts()
        return PostgresArchiveCounts(
            outages=int(parsed.get("outages", 0) or 0),
            ip_events=int(parsed.get("ip_events", 0) or 0),
            incidents=int(parsed.get("incidents", 0) or 0),
        )
    except (json.JSONDecodeError, ValueError, TypeError):
        return PostgresArchiveCounts()


def _staging_file_path(remote_filename: str) -> Path:
    return ensure_local_staging_dir() / validate_archive_filename(remote_filename)


def _manifest_sidecar_name(remote_filename: str) -> str:
    base = remote_filename.removesuffix(".tar.gz")
    return f"{base}.manifest.json"


def _archive_to_read(row: DataArchive) -> DataArchiveRead:
    local_available = False
    if row.remote_filename:
        try:
            local_available = _staging_file_path(row.remote_filename).is_file()
        except InvalidArgumentError:
            local_available = False
    return DataArchiveRead(
        id=row.id,
        archive_uid=row.archive_uid,
        kind=row.kind,  # type: ignore[arg-type]
        label=row.label,
        range_start=_ensure_aware_utc(row.range_start),
        range_end=_ensure_aware_utc(row.range_end),
        include_thanos=row.include_thanos,
        include_postgres=row.include_postgres,
        include_librenms=row.include_librenms,
        prune_requested=row.prune_requested,
        pruned_at=_ensure_aware_utc(row.pruned_at),
        storage_location=row.storage_location,
        remote_filename=row.remote_filename,
        size_bytes=row.size_bytes,
        sha256=row.sha256,
        thanos_block_count=len(_json_list(row.thanos_block_ids_json)),
        pruned_block_count=len(_json_list(row.pruned_block_ids_json)),
        postgres_counts=_json_counts(row.postgres_counts_json),
        warnings=_json_list(row.warnings_json),
        status=row.status,  # type: ignore[arg-type]
        progress_percent=row.progress_percent,
        progress_stage=row.progress_stage,
        error_message=row.error_message,
        local_file_available=local_available,
        mounted_at=_ensure_aware_utc(row.mounted_at),
        mounted_by_username=row.mounted_by_username,
        created_by_username=row.created_by_username,
        created_at=_ensure_aware_utc(row.created_at) or utcnow(),
        updated_at=_ensure_aware_utc(row.updated_at) or utcnow(),
    )


def get_or_create_nas_config(db: Session) -> NasStorageConfig:
    """Mengambil baris singleton NasStorageConfig (id=1), atau membuatnya."""
    row = db.get(NasStorageConfig, SINGLETON_NAS_ID)
    if row is not None:
        return row
    row = NasStorageConfig(
        id=SINGLETON_NAS_ID,
        enabled=False,
        backend_type="smb",
        host="",
        port=445,
        share_or_bucket="",
        base_path="monitora-archives",
        username="",
        credentials_encrypted="",
        use_tls=False,
    )
    db.add(row)
    db.flush()
    return row


def _decrypt_nas_password(row: NasStorageConfig) -> str:
    if not row.credentials_encrypted:
        return ""
    try:
        data = decrypt_credentials(row.credentials_encrypted)
        return str(data.get("password", ""))
    except Exception:
        return ""


def _params_from_config(
    row: NasStorageConfig,
    override: NasTestRequest | None = None,
) -> NasConnectionParams:
    backend_type = (
        override.backend_type
        if (override and override.backend_type is not None)
        else row.backend_type
    )
    host = override.host if (override and override.host is not None) else row.host
    port = override.port if (override and override.port is not None) else row.port
    share = (
        override.share_or_bucket
        if (override and override.share_or_bucket is not None)
        else row.share_or_bucket
    )
    base_path = (
        override.base_path
        if (override and override.base_path is not None)
        else row.base_path
    )
    username = override.username if (override and override.username is not None) else row.username
    password = (
        override.password
        if (override and override.password is not None and override.password != "")
        else _decrypt_nas_password(row)
    )
    use_tls = override.use_tls if (override and override.use_tls is not None) else row.use_tls
    return NasConnectionParams(
        backend_type=backend_type,
        host=host,
        port=port,
        share_or_bucket=share,
        base_path=base_path,
        username=username,
        password=password,
        use_tls=use_tls,
    )


def _nas_is_ready(row: NasStorageConfig) -> bool:
    if not row.enabled:
        return False
    if row.backend_type == "local":
        return True
    return bool(row.host.strip() and row.share_or_bucket.strip())


def _require_nas_backend(db: Session) -> tuple[NasStorageConfig, NasBackend]:
    row = get_or_create_nas_config(db)
    if not _nas_is_ready(row):
        raise InvalidArgumentError(
            "Penyimpanan NAS belum diaktifkan atau belum lengkap. "
            "Atur IP NAS terlebih dahulu atau pilih tujuan 'Unduh Manual via Browser'."
        )
    return row, build_nas_backend(_params_from_config(row))


def get_nas_config_read(db: Session) -> NasConfigRead:
    row = get_or_create_nas_config(db)
    db.commit()
    db.refresh(row)
    return NasConfigRead(
        enabled=row.enabled,
        backend_type=row.backend_type,  # type: ignore[arg-type]
        host=row.host,
        port=row.port,
        share_or_bucket=row.share_or_bucket,
        base_path=row.base_path,
        username=row.username,
        password_configured=bool(_decrypt_nas_password(row)),
        use_tls=row.use_tls,
        last_tested_at=_ensure_aware_utc(row.last_tested_at),
        last_test_ok=row.last_test_ok,
        last_test_message=row.last_test_message,
        updated_by_username=row.updated_by_username,
        updated_at=_ensure_aware_utc(row.updated_at),
    )


def save_nas_config(db: Session, payload: NasConfigUpdate, user: User) -> NasConfigRead:
    row = get_or_create_nas_config(db)
    data = payload.model_dump(exclude_unset=True)
    next_backend = data.get("backend_type", row.backend_type)
    next_host = data.get("host", row.host)
    next_port = data.get("port", row.port)
    next_share = data.get("share_or_bucket", row.share_or_bucket)
    next_base = data.get("base_path", row.base_path)
    next_user = data.get("username", row.username)
    next_tls = data.get("use_tls", row.use_tls)
    next_enabled = data.get("enabled", row.enabled)

    if payload.clear_password:
        next_password = ""
    elif payload.password is not None and payload.password != "":
        next_password = payload.password
    else:
        next_password = _decrypt_nas_password(row)

    # Validasi ketat bila diaktifkan atau user mengisi host/share
    if next_enabled or (next_backend != "local" and (next_host or next_share)):
        cleaned = validate_nas_target(
            NasConnectionParams(
                backend_type=next_backend,
                host=next_host,
                port=next_port,
                share_or_bucket=next_share,
                base_path=next_base,
                username=next_user,
                password=next_password,
                use_tls=next_tls,
            )
        )
        next_backend = cleaned.backend_type
        next_host = "" if next_backend == "local" else cleaned.host
        next_port = cleaned.port if next_backend != "local" else 0
        next_share = cleaned.share_or_bucket
        next_base = cleaned.base_path
        next_user = cleaned.username
        next_tls = cleaned.use_tls

    row.enabled = next_enabled
    row.backend_type = next_backend
    row.host = next_host
    row.port = next_port
    row.share_or_bucket = next_share
    row.base_path = next_base
    row.username = next_user
    row.use_tls = next_tls
    if payload.clear_password:
        row.credentials_encrypted = ""
    elif payload.password is not None and payload.password != "":
        row.credentials_encrypted = encrypt_credentials({"password": payload.password})
    row.updated_by_username = user.username
    row.updated_at = utcnow()
    db.commit()
    return get_nas_config_read(db)


def test_nas_config(db: Session, override: NasTestRequest | None = None) -> NasTestResponse:
    row = get_or_create_nas_config(db)
    params = validate_nas_target(_params_from_config(row, override))
    backend = build_nas_backend(params)
    result = backend.test_connection()
    now = utcnow()
    row.last_tested_at = now
    row.last_test_ok = result.ok
    row.last_test_message = result.message[:500]
    db.commit()
    return NasTestResponse(
        ok=result.ok,
        message=result.message,
        free_gb=result.free_gb,
        tested_at=now,
    )


def _validate_date_range(range_start: datetime, range_end: datetime) -> tuple[datetime, datetime]:
    start_dt = _ensure_aware_utc(range_start)
    end_dt = _ensure_aware_utc(range_end)
    assert start_dt is not None and end_dt is not None
    if start_dt >= end_dt:
        raise InvalidArgumentError("Tanggal mulai harus lebih awal daripada tanggal akhir.")
    return start_dt, end_dt


def preview_archive(db: Session, payload: ArchivePreviewRequest) -> ArchivePreviewResponse:
    start_dt, end_dt = _validate_date_range(payload.range_start, payload.range_end)
    nas = get_or_create_nas_config(db)
    notices: list[ArchivePreviewNotice] = []

    minio_reachable = False
    export_count = 0
    prunable_count = 0
    straddling_count = 0
    export_mb = 0.0
    freed_mb = 0.0

    if payload.include_thanos:
        try:
            blocks = list_thanos_blocks(settings.minio_thanos_bucket)
            plan = plan_thanos_blocks(blocks, start_dt, end_dt)
            minio_reachable = True
            export_count = len(plan.export_blocks)
            prunable_count = len(plan.prunable_blocks)
            straddling_count = len(plan.straddling_blocks)
            export_mb = round(plan.export_size_bytes / (1024**2), 2)
            freed_mb = round(plan.prunable_size_bytes / (1024**2), 2)
            if straddling_count > 0:
                notices.append(
                    ArchivePreviewNotice(
                        level="warning",
                        title=(
                            f"{straddling_count} blok metrik melintasi batas tanggal "
                            "atau masih baru (< 26 jam)"
                        ),
                        detail=(
                            "Blok tersebut tetap disalin penuh ke paket arsip agar data utuh, "
                            "tetapi dipertahankan di Monitora agar rentang di luar pilihan "
                            "tidak berlubang."
                        ),
                    )
                )
        except Exception as exc:
            notices.append(
                ArchivePreviewNotice(
                    level="warning",
                    title="Penyimpanan metrik MinIO belum terjangkau",
                    detail=f"Pratinjau blok Thanos dilewati sementara ({type(exc).__name__}).",
                )
            )

    pg_counts = (
        preview_postgres_range(db, start_dt, end_dt)
        if payload.include_postgres
        else {"outages": 0, "ip_events": 0, "incidents": 0}
    )

    if not _nas_is_ready(nas):
        notices.append(
            ArchivePreviewNotice(
                level="info",
                title="Koneksi NAS belum diaktifkan",
                detail=(
                    "Anda tetap dapat membuat paket arsip untuk diunduh manual (.tar.gz) "
                    "melalui browser, lalu mengunggahnya kembali kapan saja."
                ),
            )
        )

    return ArchivePreviewResponse(
        range_start=start_dt,
        range_end=end_dt,
        minio_reachable=minio_reachable,
        export_block_count=export_count,
        prunable_block_count=prunable_count,
        straddling_block_count=straddling_count,
        estimated_export_mb=export_mb,
        estimated_freed_mb=freed_mb,
        outage_count=pg_counts["outages"],
        ip_event_count=pg_counts["ip_events"],
        incident_count=pg_counts["incidents"],
        nas_configured=_nas_is_ready(nas),
        nas_backend_type=nas.backend_type if _nas_is_ready(nas) else "",
        notices=notices,
    )


def _make_archive_uid(kind: str, start_dt: datetime | None, end_dt: datetime | None) -> str:
    short = uuid.uuid4().hex[:6]
    if kind == "full_snapshot":
        return f"snap-{utcnow():%Y%m%d%H%M}-{short}"
    s_part = start_dt.strftime("%Y%m%d") if start_dt else "na"
    e_part = end_dt.strftime("%Y%m%d") if end_dt else "na"
    return f"arc-{s_part}-{e_part}-{short}"


def _make_remote_filename(kind: str, archive_uid: str) -> str:
    prefix = "monitora-snapshot" if kind == "full_snapshot" else "monitora-archive"
    slug = _SAFE_SLUG_RE.sub("-", archive_uid).strip("-")
    return validate_archive_filename(f"{prefix}-{slug}.tar.gz")


def _update_progress(
    db: Session,
    archive_id: int,
    *,
    status: str | None = None,
    percent: int | None = None,
    stage: str | None = None,
    error_message: str | None = None,
) -> DataArchive | None:
    row = db.get(DataArchive, archive_id)
    if row is None:
        return None
    if status is not None:
        row.status = status
    if percent is not None:
        row.progress_percent = max(0, min(100, percent))
    if stage is not None:
        row.progress_stage = stage[:160]
    if error_message is not None:
        row.error_message = error_message
    row.updated_at = utcnow()
    db.commit()
    return row


def _should_run_background(explicit: bool | None) -> bool:
    if explicit is not None:
        return explicit
    return settings.app_env != "test"


def _execute_range_archive_job(archive_id: int, target: str) -> None:
    work_dir = ensure_local_staging_dir() / f"job-{archive_id}-{uuid.uuid4().hex[:6]}"
    try:
        with SessionLocal() as db:
            row = db.get(DataArchive, archive_id)
            if row is None:
                return
            archive_uid = row.archive_uid
            label = row.label
            start_dt = _ensure_aware_utc(row.range_start)
            end_dt = _ensure_aware_utc(row.range_end)
            assert start_dt is not None and end_dt is not None
            inc_thanos = row.include_thanos
            inc_pg = row.include_postgres
            prune_req = row.prune_requested
            remote_name = row.remote_filename
            _update_progress(
                db, archive_id, status="running", percent=10, stage="Menyiapkan data arsip"
            )

            warnings: list[str] = []
            export_block_ids: list[str] = []
            prunable_block_ids: list[str] = []
            pg_counts = {"outages": 0, "ip_events": 0, "incidents": 0}
            exported_pg_ids: dict[str, list[int]] = {}
            work_dir.mkdir(parents=True, exist_ok=True)

            pause_wait = 5.5 if (prune_req and settings.app_env != "test") else 0.0
            with pause_thanos_compact(wait_seconds=pause_wait):
                if inc_thanos:
                    _update_progress(
                        db, archive_id, percent=25, stage="Mengekspor blok metrik Thanos"
                    )
                    blocks = list_thanos_blocks(settings.minio_thanos_bucket)
                    plan = plan_thanos_blocks(blocks, start_dt, end_dt)
                    export_block_ids = [b.ulid for b in plan.export_blocks]
                    prunable_block_ids = [b.ulid for b in plan.prunable_blocks]
                    export_blocks_to_dir(
                        export_block_ids,
                        work_dir / "thanos_blocks",
                        bucket=settings.minio_thanos_bucket,
                    )
                    if plan.straddling_blocks:
                        warnings.append(
                            f"{len(plan.straddling_blocks)} blok metrik melintasi batas tanggal/"
                            "<26j sehingga tetap dipertahankan di Monitora."
                        )

                if inc_pg:
                    _update_progress(
                        db, archive_id, percent=45, stage="Mengekspor log event PostgreSQL"
                    )
                    pg_res = export_postgres_range(db, start_dt, end_dt, work_dir)
                    pg_counts = pg_res.counts
                    exported_pg_ids = pg_res.exported_ids

                _update_progress(
                    db, archive_id, percent=60, stage="Mengemas berkas arsip (.tar.gz)"
                )
                tar_path = _staging_file_path(remote_name)
                manifest_input: dict[str, Any] = {
                    "archive_uid": archive_uid,
                    "kind": "range_archive",
                    "label": label,
                    "range_start": start_dt.isoformat(),
                    "range_end": end_dt.isoformat(),
                    "created_at": utcnow().isoformat(),
                    "include_thanos": inc_thanos,
                    "include_postgres": inc_pg,
                    "include_librenms": False,
                    "thanos_block_ids": export_block_ids,
                    "postgres_counts": pg_counts,
                    "remote_filename": remote_name,
                }
                size_bytes, sha256_hex, full_manifest = create_tar_bundle(
                    work_dir, tar_path, manifest_input
                )
                full_manifest["size_bytes"] = size_bytes
                full_manifest["bundle_sha256"] = sha256_hex

                storage_location = "local_staging"
                if target == "nas":
                    _update_progress(db, archive_id, percent=75, stage="Mengunggah paket ke NAS")
                    _nas_row, nas = _require_nas_backend(db)
                    nas.upload_file(tar_path, remote_name)
                    _update_progress(
                        db, archive_id, percent=85, stage="Memverifikasi integritas SHA-256 di NAS"
                    )
                    if not nas.verify_remote_sha256(remote_name, sha256_hex):
                        nas.delete_file(remote_name)
                        raise ServiceUnavailableError(
                            "Verifikasi baca-balik SHA-256 di NAS tidak cocok! "
                            "Data asli di Monitora TIDAK dihapus demi keamanan."
                        )
                    nas.write_text(
                        _manifest_sidecar_name(remote_name),
                        json.dumps(full_manifest, ensure_ascii=False, indent=2),
                    )
                    storage_location = "nas"

                pruned_block_ids: list[str] = []
                pruned_at: datetime | None = None
                if prune_req:
                    _update_progress(
                        db,
                        archive_id,
                        percent=92,
                        stage="Membersihkan data lama yang sudah terverifikasi",
                    )
                    if inc_thanos and prunable_block_ids:
                        delete_blocks_from_bucket(
                            prunable_block_ids, bucket=settings.minio_thanos_bucket
                        )
                        pruned_block_ids = prunable_block_ids
                    if inc_pg and exported_pg_ids:
                        prune_postgres_exported(db, exported_pg_ids)
                    pruned_at = utcnow()

                if target == "nas":
                    tar_path.unlink(missing_ok=True)

            row = db.get(DataArchive, archive_id)
            if row is not None:
                row.storage_location = storage_location
                row.size_bytes = size_bytes
                row.sha256 = sha256_hex
                row.thanos_block_ids_json = json.dumps(export_block_ids)
                row.pruned_block_ids_json = json.dumps(pruned_block_ids)
                row.postgres_counts_json = json.dumps(pg_counts)
                row.warnings_json = json.dumps(warnings, ensure_ascii=False)
                row.pruned_at = pruned_at
                row.status = "stored"
                row.progress_percent = 100
                row.progress_stage = "Selesai"
                row.error_message = ""
                row.updated_at = utcnow()
                db.commit()
    except Exception as exc:
        logger.exception("Job arsip #%s gagal", archive_id)
        with SessionLocal() as db:
            _update_progress(
                db,
                archive_id,
                status="failed",
                percent=100,
                stage="Gagal",
                error_message=str(exc)[:1000],
            )
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
        _JOB_LOCK.release()


def _execute_snapshot_job(archive_id: int, target: str) -> None:
    work_dir = ensure_local_staging_dir() / f"job-{archive_id}-{uuid.uuid4().hex[:6]}"
    try:
        with SessionLocal() as db:
            row = db.get(DataArchive, archive_id)
            if row is None:
                return
            archive_uid = row.archive_uid
            label = row.label
            inc_librenms = row.include_librenms
            remote_name = row.remote_filename
            _update_progress(
                db,
                archive_id,
                status="running",
                percent=20,
                stage="Membuat dump PostgreSQL & konfigurasi",
            )
            work_dir.mkdir(parents=True, exist_ok=True)
            warnings = build_full_snapshot_dir(work_dir, include_librenms=inc_librenms)

            _update_progress(db, archive_id, percent=65, stage="Mengemas paket snapshot (.tar.gz)")
            tar_path = _staging_file_path(remote_name)
            manifest_input: dict[str, Any] = {
                "archive_uid": archive_uid,
                "kind": "full_snapshot",
                "label": label,
                "range_start": None,
                "range_end": None,
                "created_at": utcnow().isoformat(),
                "include_thanos": False,
                "include_postgres": True,
                "include_librenms": inc_librenms,
                "thanos_block_ids": [],
                "postgres_counts": {"outages": 0, "ip_events": 0, "incidents": 0},
                "remote_filename": remote_name,
            }
            size_bytes, sha256_hex, full_manifest = create_tar_bundle(
                work_dir, tar_path, manifest_input
            )
            full_manifest["size_bytes"] = size_bytes
            full_manifest["bundle_sha256"] = sha256_hex

            storage_location = "local_staging"
            if target == "nas":
                _update_progress(db, archive_id, percent=82, stage="Mengunggah snapshot ke NAS")
                _nas_row, nas = _require_nas_backend(db)
                nas.upload_file(tar_path, remote_name)
                if not nas.verify_remote_sha256(remote_name, sha256_hex):
                    nas.delete_file(remote_name)
                    raise ServiceUnavailableError("Verifikasi SHA-256 snapshot di NAS gagal.")
                nas.write_text(
                    _manifest_sidecar_name(remote_name),
                    json.dumps(full_manifest, ensure_ascii=False, indent=2),
                )
                storage_location = "nas"
                tar_path.unlink(missing_ok=True)

            row = db.get(DataArchive, archive_id)
            if row is not None:
                row.storage_location = storage_location
                row.size_bytes = size_bytes
                row.sha256 = sha256_hex
                row.warnings_json = json.dumps(warnings, ensure_ascii=False)
                row.status = "stored"
                row.progress_percent = 100
                row.progress_stage = "Selesai"
                row.error_message = ""
                row.updated_at = utcnow()
                db.commit()
    except Exception as exc:
        logger.exception("Job snapshot #%s gagal", archive_id)
        with SessionLocal() as db:
            _update_progress(
                db,
                archive_id,
                status="failed",
                percent=100,
                stage="Gagal",
                error_message=str(exc)[:1000],
            )
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
        _JOB_LOCK.release()


def _execute_mount_job(archive_id: int, username: str) -> None:
    work_dir = ensure_local_staging_dir() / f"job-{archive_id}-{uuid.uuid4().hex[:6]}"
    temp_download: Path | None = None
    try:
        with SessionLocal() as db:
            row = db.get(DataArchive, archive_id)
            if row is None:
                return
            archive_uid = row.archive_uid
            remote_name = row.remote_filename
            expected_sha = row.sha256
            _update_progress(
                db, archive_id, status="running", percent=15, stage="Menyiapkan paket arsip"
            )

            tar_path = _staging_file_path(remote_name)
            if not tar_path.is_file():
                _update_progress(db, archive_id, percent=25, stage="Mengunduh paket arsip dari NAS")
                _nas_row, nas = _require_nas_backend(db)
                temp_download = ensure_local_staging_dir() / f".mount-{uuid.uuid4().hex}.tar.gz"
                nas.download_file(remote_name, temp_download)
                tar_path = temp_download

            _update_progress(db, archive_id, percent=45, stage="Memverifikasi checksum SHA-256")
            if expected_sha and compute_file_sha256(tar_path).lower() != expected_sha.lower():
                raise InvalidArgumentError(
                    "Checksum SHA-256 paket arsip tidak cocok. Proses merge dibatalkan."
                )

            _update_progress(
                db, archive_id, percent=60, stage="Mengekstrak paket arsip secara aman"
            )
            manifest = safe_extract_tar(tar_path, work_dir)
            block_ids = [str(b) for b in (manifest.get("thanos_block_ids") or [])]

            if block_ids and (work_dir / "thanos_blocks").is_dir():
                _update_progress(
                    db, archive_id, percent=75, stage="Memasang blok metrik ke thanos-archive"
                )
                upload_blocks_to_archive_bucket(
                    work_dir / "thanos_blocks",
                    block_ids,
                    bucket=settings.minio_archive_bucket,
                )

            _update_progress(
                db, archive_id, percent=90, stage="Menggabungkan log riwayat ke PostgreSQL"
            )
            merge_postgres_archive(db, work_dir, archive_uid)

            row = db.get(DataArchive, archive_id)
            if row is not None:
                row.status = "mounted"
                row.progress_percent = 100
                row.progress_stage = "Aktif (data ter-merge; tunggu ≤30 detik untuk grafik)"
                row.error_message = ""
                row.mounted_at = utcnow()
                row.mounted_by_username = username
                row.updated_at = utcnow()
                db.commit()
    except Exception as exc:
        logger.exception("Job mount #%s gagal", archive_id)
        with SessionLocal() as db:
            _update_progress(
                db,
                archive_id,
                status="failed",
                percent=100,
                stage="Gagal merge",
                error_message=str(exc)[:1000],
            )
    finally:
        if temp_download is not None:
            temp_download.unlink(missing_ok=True)
        shutil.rmtree(work_dir, ignore_errors=True)
        _JOB_LOCK.release()


def _execute_unmount_job(archive_id: int) -> None:
    try:
        with SessionLocal() as db:
            row = db.get(DataArchive, archive_id)
            if row is None:
                return
            archive_uid = row.archive_uid
            block_ids = _json_list(row.thanos_block_ids_json)
            _update_progress(
                db,
                archive_id,
                status="running",
                percent=30,
                stage="Menghapus baris arsip dari PostgreSQL",
            )
            unmount_postgres_archive(db, archive_uid)

            other_mounted = list(
                db.scalars(
                    select(DataArchive).where(
                        DataArchive.id != archive_id,
                        DataArchive.status == "mounted",
                    )
                )
            )
            still_needed: set[str] = set()
            for other in other_mounted:
                still_needed.update(_json_list(other.thanos_block_ids_json))
            removable = [ulid for ulid in block_ids if ulid not in still_needed]

            if removable:
                _update_progress(
                    db, archive_id, percent=70, stage="Melepas blok metrik dari thanos-archive"
                )
                delete_blocks_from_bucket(removable, bucket=settings.minio_archive_bucket)

            row = db.get(DataArchive, archive_id)
            if row is not None:
                row.status = "stored"
                row.progress_percent = 100
                row.progress_stage = "Berhasil dilepas (berkas arsip tetap aman)"
                row.error_message = ""
                row.mounted_at = None
                row.mounted_by_username = ""
                row.updated_at = utcnow()
                db.commit()
    except Exception as exc:
        logger.exception("Job unmount #%s gagal", archive_id)
        with SessionLocal() as db:
            _update_progress(
                db,
                archive_id,
                status="mounted",
                percent=100,
                stage="Gagal melepas arsip",
                error_message=str(exc)[:1000],
            )
    finally:
        _JOB_LOCK.release()


def _acquire_job_lock_or_raise() -> None:
    if not _JOB_LOCK.acquire(blocking=False):
        raise ConflictError(
            "Masih ada proses arsip/mount lain yang sedang berjalan. Tunggu hingga selesai."
        )


def _dispatch_job(fn, args: tuple[Any, ...], run_in_background: bool) -> None:
    if run_in_background:
        thread = threading.Thread(target=fn, args=args, daemon=True)
        thread.start()
    else:
        fn(*args)


def create_range_archive(
    db: Session,
    payload: ArchiveCreateRequest,
    user: User,
    *,
    run_in_background: bool | None = None,
) -> DataArchiveRead:
    start_dt, end_dt = _validate_date_range(payload.range_start, payload.range_end)
    if not payload.include_thanos and not payload.include_postgres:
        raise InvalidArgumentError("Pilih minimal satu jenis data (Thanos atau PostgreSQL).")
    if payload.prune_after_archive and not payload.confirm_prune:
        raise InvalidArgumentError(
            "Centang konfirmasi penghapusan terlebih dahulu sebelum mengaktifkan "
            "opsi hapus data lama."
        )
    if payload.target == "nas":
        _require_nas_backend(db)
    elif payload.prune_after_archive:
        # Di mode unduh manual, prune hanya aman lewat NAS yang sudah diverifikasi baca-balik
        raise InvalidArgumentError(
            "Penghapusan otomatis hanya diizinkan jika arsip dikirim & terverifikasi di NAS."
        )

    _acquire_job_lock_or_raise()
    try:
        uid = _make_archive_uid("range_archive", start_dt, end_dt)
        label = payload.label.strip() or f"Arsip {start_dt:%Y-%m-%d} s.d. {end_dt:%Y-%m-%d}"
        row = DataArchive(
            archive_uid=uid,
            kind="range_archive",
            label=label,
            range_start=start_dt,
            range_end=end_dt,
            include_thanos=payload.include_thanos,
            include_postgres=payload.include_postgres,
            include_librenms=False,
            prune_requested=payload.prune_after_archive,
            storage_location="nas" if payload.target == "nas" else "local_staging",
            remote_filename=_make_remote_filename("range_archive", uid),
            status="queued",
            progress_percent=0,
            progress_stage="Dalam antrean",
            created_by_username=user.username,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        archive_id = row.id
    except Exception:
        _JOB_LOCK.release()
        raise

    bg = _should_run_background(run_in_background)
    _dispatch_job(_execute_range_archive_job, (archive_id, payload.target), bg)
    fresh = db.get(DataArchive, archive_id)
    assert fresh is not None
    db.refresh(fresh)
    return _archive_to_read(fresh)


def create_full_snapshot(
    db: Session,
    payload: SnapshotCreateRequest,
    user: User,
    *,
    run_in_background: bool | None = None,
) -> DataArchiveRead:
    if payload.target == "nas":
        _require_nas_backend(db)
    _acquire_job_lock_or_raise()
    try:
        uid = _make_archive_uid("full_snapshot", None, None)
        label = payload.label.strip() or f"Snapshot Lengkap {utcnow():%Y-%m-%d %H:%M}"
        row = DataArchive(
            archive_uid=uid,
            kind="full_snapshot",
            label=label,
            include_thanos=False,
            include_postgres=True,
            include_librenms=payload.include_librenms,
            prune_requested=False,
            storage_location="nas" if payload.target == "nas" else "local_staging",
            remote_filename=_make_remote_filename("full_snapshot", uid),
            status="queued",
            progress_percent=0,
            progress_stage="Dalam antrean",
            created_by_username=user.username,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        archive_id = row.id
    except Exception:
        _JOB_LOCK.release()
        raise

    bg = _should_run_background(run_in_background)
    _dispatch_job(_execute_snapshot_job, (archive_id, payload.target), bg)
    fresh = db.get(DataArchive, archive_id)
    assert fresh is not None
    db.refresh(fresh)
    return _archive_to_read(fresh)


def list_archives(db: Session) -> list[DataArchiveRead]:
    rows = list(db.scalars(select(DataArchive).order_by(DataArchive.created_at.desc())))
    return [_archive_to_read(row) for row in rows]


def get_archive_read(db: Session, archive_id: int) -> DataArchiveRead:
    row = db.get(DataArchive, archive_id)
    if row is None:
        raise NotFoundError("Paket arsip tidak ditemukan.")
    return _archive_to_read(row)


def get_mounted_archives_summary(db: Session) -> MountedArchiveSummaryResponse:
    rows = list(
        db.scalars(
            select(DataArchive)
            .where(DataArchive.status == "mounted")
            .order_by(DataArchive.range_start.asc())
        )
    )
    items = [
        MountedArchiveSummaryItem(
            id=r.id,
            archive_uid=r.archive_uid,
            label=r.label,
            range_start=_ensure_aware_utc(r.range_start),
            range_end=_ensure_aware_utc(r.range_end),
            mounted_at=_ensure_aware_utc(r.mounted_at),
        )
        for r in rows
    ]
    return MountedArchiveSummaryResponse(mounted_count=len(items), archives=items)


def scan_nas_archives(db: Session) -> NasScanResponse:
    _nas_row, nas = _require_nas_backend(db)
    names = nas.list_filenames()
    tar_names = [n for n in names if n.endswith(".tar.gz")]
    existing_uids = set(db.scalars(select(DataArchive.archive_uid)))
    added = 0

    for tar_name in tar_names:
        sidecar = _manifest_sidecar_name(tar_name)
        manifest: dict[str, Any] | None = None
        if sidecar in names:
            try:
                manifest = json.loads(nas.read_text(sidecar))
            except Exception:
                manifest = None
        if manifest is None:
            tmp_path = ensure_local_staging_dir() / f".scan-{uuid.uuid4().hex}.tar.gz"
            try:
                nas.download_file(tar_name, tmp_path)
                manifest = read_manifest_from_tar(tmp_path)
                manifest["size_bytes"] = tmp_path.stat().st_size
                manifest["bundle_sha256"] = compute_file_sha256(tmp_path)
            except Exception:
                continue
            finally:
                tmp_path.unlink(missing_ok=True)

        uid = str(manifest.get("archive_uid") or "").strip()
        if not uid or uid in existing_uids:
            continue
        db.add(
            DataArchive(
                archive_uid=uid,
                kind=str(manifest.get("kind") or "range_archive"),
                label=str(manifest.get("label") or tar_name),
                range_start=(
                    datetime.fromisoformat(str(manifest["range_start"]).replace("Z", "+00:00"))
                    if manifest.get("range_start")
                    else None
                ),
                range_end=(
                    datetime.fromisoformat(str(manifest["range_end"]).replace("Z", "+00:00"))
                    if manifest.get("range_end")
                    else None
                ),
                include_thanos=bool(manifest.get("include_thanos", True)),
                include_postgres=bool(manifest.get("include_postgres", True)),
                include_librenms=bool(manifest.get("include_librenms", False)),
                storage_location="nas",
                remote_filename=tar_name,
                size_bytes=int(manifest.get("size_bytes") or 0),
                sha256=str(manifest.get("bundle_sha256") or ""),
                thanos_block_ids_json=json.dumps(manifest.get("thanos_block_ids") or []),
                postgres_counts_json=json.dumps(manifest.get("postgres_counts") or {}),
                status="stored",
                progress_percent=100,
                progress_stage="Ditemukan di NAS",
                created_by_username="nas-scan",
            )
        )
        existing_uids.add(uid)
        added += 1

    db.commit()
    return NasScanResponse(
        scanned_files=len(tar_names),
        added_count=added,
        message=(
            f"Pemindaian NAS selesai: {len(tar_names)} berkas diperiksa, "
            f"{added} arsip baru ditambahkan."
        ),
    )


def upload_archive_bundle(
    db: Session,
    upload: UploadFile,
    user: User,
    *,
    push_to_nas: bool = False,
) -> DataArchiveRead:
    orig_name = (upload.filename or "").strip()
    if not orig_name.lower().endswith(".tar.gz"):
        raise InvalidArgumentError("Berkas yang diunggah harus berformat paket arsip .tar.gz.")

    max_bytes = max(1, settings.archive_max_upload_mb) * 1024 * 1024
    staging = ensure_local_staging_dir()
    tmp_path = staging / f".upload-{uuid.uuid4().hex}.part"
    total_written = 0

    try:
        with tmp_path.open("wb") as dst:
            while True:
                chunk = upload.file.read(_UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                total_written += len(chunk)
                if total_written > max_bytes:
                    raise PayloadTooLargeError(
                        "Ukuran berkas melebihi batas maksimal "
                        f"{settings.archive_max_upload_mb} MB."
                    )
                dst.write(chunk)

        if total_written == 0:
            raise InvalidArgumentError("Berkas arsip yang diunggah kosong.")

        manifest = read_manifest_from_tar(tmp_path)
        uid = str(manifest["archive_uid"]).strip()
        existing = db.scalar(select(DataArchive).where(DataArchive.archive_uid == uid))
        if existing is not None:
            raise ConflictError(f"Paket arsip dengan ID '{uid}' sudah terdaftar di Monitora.")

        kind = str(manifest.get("kind") or "range_archive")
        if kind not in {"range_archive", "full_snapshot"}:
            raise InvalidArgumentError("Jenis arsip di dalam manifest tidak dikenali.")

        sha256_hex = compute_file_sha256(tmp_path)
        remote_name = _make_remote_filename(kind, uid)
        final_path = _staging_file_path(remote_name)
        tmp_path.replace(final_path)

        storage_location = "local_staging"
        if push_to_nas:
            _nas_row, nas = _require_nas_backend(db)
            nas.upload_file(final_path, remote_name)
            if not nas.verify_remote_sha256(remote_name, sha256_hex):
                nas.delete_file(remote_name)
                raise ServiceUnavailableError("Verifikasi SHA-256 ke NAS setelah upload gagal.")
            manifest_out = {**manifest, "size_bytes": total_written, "bundle_sha256": sha256_hex}
            nas.write_text(
                _manifest_sidecar_name(remote_name),
                json.dumps(manifest_out, ensure_ascii=False, indent=2),
            )
            storage_location = "both"

        row = DataArchive(
            archive_uid=uid,
            kind=kind,
            label=str(manifest.get("label") or orig_name)[:200],
            range_start=(
                datetime.fromisoformat(str(manifest["range_start"]).replace("Z", "+00:00"))
                if manifest.get("range_start")
                else None
            ),
            range_end=(
                datetime.fromisoformat(str(manifest["range_end"]).replace("Z", "+00:00"))
                if manifest.get("range_end")
                else None
            ),
            include_thanos=bool(manifest.get("include_thanos", True)),
            include_postgres=bool(manifest.get("include_postgres", True)),
            include_librenms=bool(manifest.get("include_librenms", False)),
            storage_location=storage_location,
            remote_filename=remote_name,
            size_bytes=total_written,
            sha256=sha256_hex,
            thanos_block_ids_json=json.dumps(manifest.get("thanos_block_ids") or []),
            postgres_counts_json=json.dumps(manifest.get("postgres_counts") or {}),
            status="stored",
            progress_percent=100,
            progress_stage="Diunggah dari browser",
            created_by_username=user.username,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return _archive_to_read(row)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def prepare_archive_download(db: Session, archive_id: int) -> tuple[str, Iterator[bytes]]:
    row = db.get(DataArchive, archive_id)
    if row is None:
        raise NotFoundError("Paket arsip tidak ditemukan.")
    if row.status in {"queued", "running"}:
        raise ConflictError("Paket arsip masih sedang diproses, belum siap diunduh.")
    remote_name = validate_archive_filename(row.remote_filename)
    local_path = _staging_file_path(remote_name)
    cleanup_after = False

    if not local_path.is_file():
        _nas_row, nas = _require_nas_backend(db)
        temp_dl = ensure_local_staging_dir() / f".dl-{uuid.uuid4().hex}.tar.gz"
        nas.download_file(remote_name, temp_dl)
        local_path = temp_dl
        cleanup_after = True

    def _iter_file() -> Iterator[bytes]:
        try:
            with local_path.open("rb") as fh:
                while True:
                    chunk = fh.read(256 * 1024)
                    if not chunk:
                        break
                    yield chunk
        finally:
            if cleanup_after:
                local_path.unlink(missing_ok=True)

    return remote_name, _iter_file()


def mount_archive(
    db: Session,
    archive_id: int,
    user: User,
    *,
    run_in_background: bool | None = None,
) -> DataArchiveRead:
    row = db.get(DataArchive, archive_id)
    if row is None:
        raise NotFoundError("Paket arsip tidak ditemukan.")
    if row.kind != "range_archive":
        raise InvalidArgumentError(
            "Snapshot Full Backup digunakan untuk pemulihan penuh server, bukan merge sementara."
        )
    if row.status == "mounted":
        return _archive_to_read(row)
    if row.status in {"queued", "running"}:
        raise ConflictError("Paket arsip masih dalam proses.")

    _acquire_job_lock_or_raise()
    try:
        row.status = "queued"
        row.progress_percent = 0
        row.progress_stage = "Menyiapkan merge arsip"
        row.error_message = ""
        row.updated_at = utcnow()
        db.commit()
    except Exception:
        _JOB_LOCK.release()
        raise

    bg = _should_run_background(run_in_background)
    _dispatch_job(_execute_mount_job, (archive_id, user.username), bg)
    fresh = db.get(DataArchive, archive_id)
    assert fresh is not None
    db.refresh(fresh)
    return _archive_to_read(fresh)


def unmount_archive(
    db: Session,
    archive_id: int,
    *,
    run_in_background: bool | None = None,
) -> DataArchiveRead:
    row = db.get(DataArchive, archive_id)
    if row is None:
        raise NotFoundError("Paket arsip tidak ditemukan.")
    if row.status != "mounted":
        raise ConflictError("Arsip ini sedang tidak aktif (belum di-mount).")

    _acquire_job_lock_or_raise()
    try:
        row.status = "running"
        row.progress_percent = 10
        row.progress_stage = "Melepas arsip dari Monitora"
        row.updated_at = utcnow()
        db.commit()
    except Exception:
        _JOB_LOCK.release()
        raise

    bg = _should_run_background(run_in_background)
    _dispatch_job(_execute_unmount_job, (archive_id,), bg)
    fresh = db.get(DataArchive, archive_id)
    assert fresh is not None
    db.refresh(fresh)
    return _archive_to_read(fresh)


def delete_archive(db: Session, archive_id: int, *, delete_remote: bool = False) -> None:
    row = db.get(DataArchive, archive_id)
    if row is None:
        raise NotFoundError("Paket arsip tidak ditemukan.")
    if row.status in {"queued", "running"}:
        raise ConflictError("Tidak dapat menghapus arsip saat sedang diproses.")
    if row.status == "mounted":
        raise ConflictError(
            "Lepas (Unmount) arsip terlebih dahulu sebelum menghapusnya dari daftar."
        )
    if row.remote_filename:
        try:
            _staging_file_path(row.remote_filename).unlink(missing_ok=True)
        except InvalidArgumentError:
            pass
        if delete_remote and row.storage_location in {"nas", "both"}:
            _nas_row, nas = _require_nas_backend(db)
            nas.delete_file(row.remote_filename)
            nas.delete_file(_manifest_sidecar_name(row.remote_filename))

    db.delete(row)
    db.commit()


def recover_interrupted_archive_jobs(db: Session) -> None:
    """Membersihkan job arsip yang terputus saat container restart dan melepas pause compact."""
    clear_compact_pause_flag()
    cleanup_stale_staging_parts()
    stale = list(
        db.scalars(select(DataArchive).where(DataArchive.status.in_(["queued", "running"])))
    )
    if not stale:
        return
    now = utcnow()
    for row in stale:
        row.status = "failed"
        row.progress_stage = "Terputus saat server restart"
        row.error_message = (
            "Proses arsip terhenti karena layanan backend dimulai ulang. Silakan jalankan ulang."
        )
        row.updated_at = now
    db.commit()
