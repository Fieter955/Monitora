"""Operasi blok TSDB Thanos pada MinIO lokal (bucket aktif 'thanos' & 'thanos-archive')."""

from __future__ import annotations

import json
import os
import re
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import urllib3
from minio import Minio

from core.config import settings
from core.exceptions import ServiceUnavailableError

_ULID_RE = re.compile(r"^[0-9A-HJKMNP-TV-Z]{26}$")
_SAFE_PRUNE_AGE = timedelta(hours=26)
_COMPACT_PAUSE_FILENAME = "thanos-compact.pause"
_RESOLUTION_LABEL = {
    0: "raw",
    300000: "5m",
    3600000: "1h",
}


@dataclass(frozen=True)
class ThanosBlockInfo:
    """Metadata satu blok TSDB Thanos di dalam bucket object storage MinIO."""

    ulid: str
    min_time_ms: int
    max_time_ms: int
    resolution: str
    size_bytes: int
    has_deletion_mark: bool = False


@dataclass(frozen=True)
class ThanosBlockPlan:
    """Hasil klasifikasi blok Thanos untuk rentang tanggal arsip."""

    export_blocks: list[ThanosBlockInfo]
    prunable_blocks: list[ThanosBlockInfo]
    straddling_blocks: list[ThanosBlockInfo]

    @property
    def export_size_bytes(self) -> int:
        return sum(b.size_bytes for b in self.export_blocks)

    @property
    def prunable_size_bytes(self) -> int:
        return sum(b.size_bytes for b in self.prunable_blocks)


def _pause_file_path() -> Path:
    return Path(settings.runtime_config_dir) / _COMPACT_PAUSE_FILENAME


@contextmanager
def pause_thanos_compact(wait_seconds: float = 0.0):
    """Menjeda thanos-compact sementara melalui file sinyal di volume runtime bersama."""
    pause_path = _pause_file_path()
    created = False
    try:
        pause_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = pause_path.with_suffix(".pause.tmp")
        tmp.write_text(datetime.now(UTC).isoformat(), encoding="utf-8")
        try:
            os.chmod(tmp, 0o644)
        except OSError:
            pass
        tmp.replace(pause_path)
        created = True
    except OSError:
        created = False
    if created and wait_seconds > 0:
        time.sleep(wait_seconds)
    try:
        yield
    finally:
        if created:
            try:
                pause_path.unlink(missing_ok=True)
            except OSError:
                pass


def clear_compact_pause_flag() -> None:
    """Membersihkan sisa file jeda thanos-compact saat startup pemulihan."""
    try:
        _pause_file_path().unlink(missing_ok=True)
    except OSError:
        pass


def build_local_minio_client() -> Minio:
    """Membangun klien MinIO ke instance object storage internal Monitora."""
    raw = (settings.minio_endpoint or "http://minio:9000").strip()
    parsed = urlparse(raw if "://" in raw else f"http://{raw}")
    endpoint = parsed.netloc or parsed.path
    secure = parsed.scheme == "https"
    http_client = urllib3.PoolManager(
        timeout=urllib3.Timeout(connect=5.0, read=120.0),
        retries=urllib3.Retry(total=1),
    )
    return Minio(
        endpoint,
        access_key=settings.minio_access_key,
        secret_key=settings.minio_secret_key,
        secure=secure,
        http_client=http_client,
    )


def _read_json_object(client: Minio, bucket: str, object_name: str) -> dict[str, Any]:
    resp = None
    try:
        resp = client.get_object(bucket, object_name)
        return json.loads(resp.read().decode("utf-8"))
    finally:
        if resp is not None:
            resp.close()
            resp.release_conn()


def list_thanos_blocks(
    bucket: str | None = None,
    *,
    client: Minio | None = None,
) -> list[ThanosBlockInfo]:
    """Memindai seluruh blok TSDB valid beserta ukuran dan resolusi di bucket MinIO."""
    target_bucket = bucket or settings.minio_thanos_bucket
    mc = client or build_local_minio_client()
    if not mc.bucket_exists(target_bucket):
        return []

    sizes_by_ulid: dict[str, int] = {}
    meta_keys: list[str] = []
    deletion_marks: set[str] = set()

    for obj in mc.list_objects(target_bucket, recursive=True):
        name = obj.object_name or ""
        parts = name.split("/", 1)
        if len(parts) != 2 or not _ULID_RE.match(parts[0]):
            continue
        ulid, rel = parts
        sizes_by_ulid[ulid] = sizes_by_ulid.get(ulid, 0) + int(obj.size or 0)
        if rel == "meta.json":
            meta_keys.append(ulid)
        elif rel == "deletion-mark.json":
            deletion_marks.add(ulid)

    blocks: list[ThanosBlockInfo] = []
    for ulid in sorted(meta_keys):
        try:
            meta = _read_json_object(mc, target_bucket, f"{ulid}/meta.json")
            min_ms = int(meta["minTime"])
            max_ms = int(meta["maxTime"])
            res_ms = int(meta.get("thanos", {}).get("downsample", {}).get("resolution", 0) or 0)
            res_label = _RESOLUTION_LABEL.get(res_ms, f"{res_ms}ms")
        except Exception:
            continue
        blocks.append(
            ThanosBlockInfo(
                ulid=ulid,
                min_time_ms=min_ms,
                max_time_ms=max_ms,
                resolution=res_label,
                size_bytes=sizes_by_ulid.get(ulid, 0),
                has_deletion_mark=ulid in deletion_marks,
            )
        )
    return blocks


def plan_thanos_blocks(
    blocks: list[ThanosBlockInfo],
    start_dt: datetime,
    end_dt: datetime,
    *,
    now_dt: datetime | None = None,
) -> ThanosBlockPlan:
    """Memisahkan blok overlap (export), aman dihapus (prunable), & straddling/baru."""
    start_ms = int(start_dt.timestamp() * 1000)
    end_ms = int(end_dt.timestamp() * 1000)
    ref_now = now_dt or datetime.now(UTC)
    safe_cutoff_ms = int((ref_now - _SAFE_PRUNE_AGE).timestamp() * 1000)

    export_blocks: list[ThanosBlockInfo] = []
    prunable_blocks: list[ThanosBlockInfo] = []
    straddling_blocks: list[ThanosBlockInfo] = []

    for block in blocks:
        if block.has_deletion_mark:
            continue
        overlaps = block.max_time_ms > start_ms and block.min_time_ms < end_ms
        if not overlaps:
            continue
        export_blocks.append(block)
        contained = block.min_time_ms >= start_ms and block.max_time_ms <= end_ms
        old_enough = block.max_time_ms <= safe_cutoff_ms
        if contained and old_enough:
            prunable_blocks.append(block)
        else:
            straddling_blocks.append(block)

    return ThanosBlockPlan(
        export_blocks=export_blocks,
        prunable_blocks=prunable_blocks,
        straddling_blocks=straddling_blocks,
    )


def export_blocks_to_dir(
    block_ids: list[str],
    dest_dir: Path,
    *,
    bucket: str | None = None,
    client: Minio | None = None,
) -> None:
    """Mengunduh seluruh file objek blok Thanos terpilih ke direktori staging."""
    if not block_ids:
        return
    target_bucket = bucket or settings.minio_thanos_bucket
    mc = client or build_local_minio_client()
    dest_dir.mkdir(parents=True, exist_ok=True)
    for ulid in block_ids:
        if not _ULID_RE.match(ulid):
            continue
        for obj in mc.list_objects(target_bucket, prefix=f"{ulid}/", recursive=True):
            rel = obj.object_name
            local_target = (dest_dir / rel).resolve()
            if dest_dir.resolve() not in local_target.parents:
                continue
            local_target.parent.mkdir(parents=True, exist_ok=True)
            mc.fget_object(target_bucket, rel, str(local_target))


def delete_blocks_from_bucket(
    block_ids: list[str],
    *,
    bucket: str | None = None,
    client: Minio | None = None,
) -> int:
    """Menghapus objek blok Thanos tertentu dari bucket MinIO."""
    if not block_ids:
        return 0
    target_bucket = bucket or settings.minio_thanos_bucket
    mc = client or build_local_minio_client()
    if not mc.bucket_exists(target_bucket):
        return 0
    removed = 0
    for ulid in block_ids:
        if not _ULID_RE.match(ulid):
            continue
        obj_names = [
            obj.object_name
            for obj in mc.list_objects(target_bucket, prefix=f"{ulid}/", recursive=True)
        ]
        for obj_name in obj_names:
            mc.remove_object(target_bucket, obj_name)
            removed += 1
    return removed


def upload_blocks_to_archive_bucket(
    blocks_root_dir: Path,
    block_ids: list[str],
    *,
    bucket: str | None = None,
    client: Minio | None = None,
) -> int:
    """Mengunggah blok TSDB ke bucket terpisah 'thanos-archive' secara idempoten."""
    if not block_ids:
        return 0
    target_bucket = bucket or settings.minio_archive_bucket
    mc = client or build_local_minio_client()
    try:
        if not mc.bucket_exists(target_bucket):
            mc.make_bucket(target_bucket)
    except Exception as exc:
        raise ServiceUnavailableError(
            f"Bucket arsip '{target_bucket}' belum siap di MinIO: {exc}"
        ) from exc

    uploaded = 0
    for ulid in block_ids:
        if not _ULID_RE.match(ulid):
            continue
        block_dir = blocks_root_dir / ulid
        if not block_dir.is_dir():
            continue
        for file_path in sorted(block_dir.rglob("*")):
            if not file_path.is_file():
                continue
            rel_posix = file_path.relative_to(blocks_root_dir).as_posix()
            local_size = file_path.stat().st_size
            already_same = False
            try:
                stat = mc.stat_object(target_bucket, rel_posix)
                already_same = int(stat.size or -1) == local_size
            except Exception:
                already_same = False
            if already_same:
                continue
            mc.fput_object(target_bucket, rel_posix, str(file_path))
            uploaded += 1
    return uploaded
