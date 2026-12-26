"""Pengujian menyeluruh fitur Arsip NAS, Prune SHA-256, Mount/Unmount, & keamanan tar/SSRF."""

from __future__ import annotations

import io
import json
import tarfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from core.exceptions import InvalidArgumentError
from db.session import SessionLocal
from models.device import Device
from models.incident import IncidentRecord
from models.ip_discovery import ConnectivityOutageEvent, IpActivityEvent
from models.system_setting import SystemSetting
from services.archive_bundle import safe_extract_tar
from services.ip_discovery import prune_old_db_events
from services.nas_storage import (
    NasConnectionParams,
    validate_archive_filename,
    validate_nas_target,
)
from services.thanos_archive import ThanosBlockInfo, plan_thanos_blocks


class _FakeMinioObj:
    def __init__(self, object_name: str, data: bytes) -> None:
        self.object_name = object_name
        self.size = len(data)


class _FakeMinioResp:
    def __init__(self, data: bytes) -> None:
        self._data = data

    def read(self) -> bytes:
        return self._data

    def close(self) -> None:
        return None

    def release_conn(self) -> None:
        return None


class _FakeMinio:
    """Simulasi MinIO in-memory dengan dukungan multi-bucket ('thanos' & 'thanos-archive')."""

    def __init__(self) -> None:
        self.buckets: dict[str, dict[str, bytes]] = {"thanos": {}, "thanos-archive": {}}

    def bucket_exists(self, bucket: str) -> bool:
        return bucket in self.buckets

    def make_bucket(self, bucket: str) -> None:
        self.buckets.setdefault(bucket, {})

    def list_objects(self, bucket: str, prefix: str = "", recursive: bool = True):
        store = self.buckets.get(bucket, {})
        return [
            _FakeMinioObj(name, data)
            for name, data in sorted(store.items())
            if name.startswith(prefix)
        ]

    def get_object(self, bucket: str, object_name: str) -> _FakeMinioResp:
        return _FakeMinioResp(self.buckets[bucket][object_name])

    def fget_object(self, bucket: str, object_name: str, file_path: str) -> None:
        Path(file_path).write_bytes(self.buckets[bucket][object_name])

    def fput_object(self, bucket: str, object_name: str, file_path: str) -> None:
        self.buckets.setdefault(bucket, {})[object_name] = Path(file_path).read_bytes()

    def stat_object(self, bucket: str, object_name: str):
        data = self.buckets[bucket][object_name]
        stat = MagicMock()
        stat.size = len(data)
        return stat

    def remove_object(self, bucket: str, object_name: str) -> None:
        self.buckets.get(bucket, {}).pop(object_name, None)

    def seed_block(
        self, bucket: str, ulid: str, min_dt: datetime, max_dt: datetime, res_ms: int = 0
    ) -> None:
        meta = {
            "ulid": ulid,
            "minTime": int(min_dt.timestamp() * 1000),
            "maxTime": int(max_dt.timestamp() * 1000),
            "thanos": {"downsample": {"resolution": res_ms}},
        }
        self.buckets.setdefault(bucket, {})[f"{ulid}/meta.json"] = json.dumps(meta).encode("utf-8")
        self.buckets[bucket][f"{ulid}/index"] = b"fake-tsdb-index"
        self.buckets[bucket][f"{ulid}/chunks/000001"] = b"fake-tsdb-chunk"


def test_archive_rbac(client):
    assert client.get("/api/v1/archives/nas-config").status_code == 401
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login.status_code == 200
    assert client.get("/api/v1/archives/nas-config").status_code == 403
    assert client.get("/api/v1/archives").status_code == 403
    assert client.post("/api/v1/archives/scan-nas").status_code == 403
    # Endpoint ringkas banner arsip aktif boleh dibaca user yang sudah login
    res = client.get("/api/v1/archives/mounted-summary")
    assert res.status_code == 200
    assert res.json()["mounted_count"] == 0


def test_nas_validation_and_secret_masking(admin_client):
    # Blok metadata SSRF & path traversal
    with pytest.raises(InvalidArgumentError):
        validate_nas_target(
            NasConnectionParams("smb", "169.254.169.254", 445, "share", "", "u", "p")
        )
    with pytest.raises(InvalidArgumentError):
        validate_nas_target(
            NasConnectionParams("smb", "192.168.0.50", 445, "share", "../escape", "u", "p")
        )
    with pytest.raises(InvalidArgumentError):
        validate_archive_filename("../evil.tar.gz")

    # LAN RFC1918 diizinkan
    clean = validate_nas_target(
        NasConnectionParams(
            "smb", "192.168.0.50", 445, "backup-ti", "monitora/2026", "admin", "secret"
        )
    )
    assert clean.host == "192.168.0.50"
    assert clean.base_path == "monitora/2026"

    # Password tersimpan terenkripsi & tidak dikembalikan ke client
    put_res = admin_client.put(
        "/api/v1/archives/nas-config",
        json={
            "enabled": True,
            "backend_type": "smb",
            "host": "192.168.0.50",
            "port": 445,
            "share_or_bucket": "backup-ti",
            "base_path": "monitora-archives",
            "username": "nasuser",
            "password": "super-secret-nas-password",
        },
    )
    assert put_res.status_code == 200
    body = put_res.json()
    assert body["password_configured"] is True
    assert "super-secret-nas-password" not in json.dumps(body)


def test_thanos_block_selection_guards():
    now = datetime(2026, 12, 26, 12, 0, tzinfo=UTC)
    start = datetime(2026, 1, 1, 0, 0, tzinfo=UTC)
    end = datetime(2026, 3, 31, 23, 59, 59, tzinfo=UTC)

    def _ms(dt: datetime) -> int:
        return int(dt.timestamp() * 1000)

    b_inside = ThanosBlockInfo(
        "01AAAAAAAAAAAAAAAAAAAAAAAA",
        _ms(datetime(2026, 2, 1, tzinfo=UTC)),
        _ms(datetime(2026, 2, 2, tzinfo=UTC)),
        "raw",
        1000,
    )
    b_straddle = ThanosBlockInfo(
        "01BBBBBBBBBBBBBBBBBBBBBBBB",
        _ms(datetime(2026, 3, 30, tzinfo=UTC)),
        _ms(datetime(2026, 4, 5, tzinfo=UTC)),
        "5m",
        2000,
    )
    b_marked = ThanosBlockInfo(
        "01CCCCCCCCCCCCCCCCCCCCCCCC",
        _ms(datetime(2026, 2, 5, tzinfo=UTC)),
        _ms(datetime(2026, 2, 6, tzinfo=UTC)),
        "raw",
        500,
        has_deletion_mark=True,
    )
    b_recent = ThanosBlockInfo(
        "01DDDDDDDDDDDDDDDDDDDDDDDD",
        _ms(now - timedelta(hours=10)),
        _ms(now - timedelta(hours=8)),
        "raw",
        300,
    )

    plan = plan_thanos_blocks([b_inside, b_straddle, b_marked, b_recent], start, end, now_dt=now)
    assert [b.ulid for b in plan.export_blocks] == [b_inside.ulid, b_straddle.ulid]
    assert [b.ulid for b in plan.prunable_blocks] == [b_inside.ulid]
    assert [b.ulid for b in plan.straddling_blocks] == [b_straddle.ulid]

    # Blok terbaru (< 26 jam) tidak pernah masuk prunable walau berada dalam rentang
    plan_recent = plan_thanos_blocks([b_recent], now - timedelta(days=5), now, now_dt=now)
    assert [b.ulid for b in plan_recent.prunable_blocks] == []
    assert [b.ulid for b in plan_recent.straddling_blocks] == [b_recent.ulid]


def test_safe_extract_tar_blocks_path_traversal(tmp_path: Path):
    evil_tar = tmp_path / "evil.tar.gz"
    with tarfile.open(evil_tar, "w:gz") as tf:
        info = tarfile.TarInfo(name="../escape.txt")
        data = b"pwned"
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
    with pytest.raises(InvalidArgumentError):
        safe_extract_tar(evil_tar, tmp_path / "out")


def test_full_archive_prune_mount_idempotency_unmount_and_scan(admin_client, tmp_path: Path):
    fake_minio = _FakeMinio()
    staging_dir = tmp_path / "staging"
    nas_dir = tmp_path / "nas"
    runtime_dir = tmp_path / "runtime"
    staging_dir.mkdir()
    nas_dir.mkdir()
    runtime_dir.mkdir()

    range_start = datetime(2026, 1, 1, 0, 0, tzinfo=UTC)
    range_end = datetime(2026, 3, 31, 23, 59, 59, tzinfo=UTC)

    ulid_inside = "01J00000000000000000000001"
    ulid_straddle = "01J00000000000000000000002"
    fake_minio.seed_block(
        "thanos",
        ulid_inside,
        datetime(2026, 2, 1, tzinfo=UTC),
        datetime(2026, 2, 2, tzinfo=UTC),
        res_ms=300000,
    )
    fake_minio.seed_block(
        "thanos",
        ulid_straddle,
        datetime(2026, 3, 30, tzinfo=UTC),
        datetime(2026, 4, 3, tzinfo=UTC),
        res_ms=3600000,
    )

    # Seed device + resolved & open events
    with SessionLocal() as db:
        gw = Device(
            name="MikroTik Lama",
            kind="router",
            address="10.9.0.1",
            prometheus_job="icmp",
            prometheus_target="10.9.0.1",
        )
        db.add(gw)
        db.flush()
        gw_id = gw.id

        db.add_all(
            [
                ConnectivityOutageEvent(
                    scope="isp",
                    device_id=gw_id,
                    device_name="MikroTik Lama",
                    cause_code="isp_upstream",
                    summary="Putus lama selesai",
                    status="resolved",
                    started_at=datetime(2026, 2, 10, 8, 0, tzinfo=UTC),
                    resolved_at=datetime(2026, 2, 10, 8, 5, tzinfo=UTC),
                    duration_seconds=300,
                ),
                ConnectivityOutageEvent(
                    scope="isp",
                    device_id=gw_id,
                    device_name="MikroTik Lama",
                    cause_code="isp_upstream",
                    summary="Masih open",
                    status="open",
                    started_at=datetime(2026, 2, 15, 8, 0, tzinfo=UTC),
                ),
                IpActivityEvent(
                    gateway_device_id=gw_id,
                    gateway_device_name="MikroTik Lama",
                    port_name="ether3",
                    ip_address="192.168.10.55",
                    mac_address="AA:BB:CC:DD:EE:FF",
                    event_type="ip_appeared",
                    occurred_at=datetime(2026, 2, 12, 9, 0, tzinfo=UTC),
                    detail="IP baru terdeteksi",
                ),
                IncidentRecord(
                    fingerprint="inc-old-1",
                    status="resolved",
                    severity="critical",
                    title="Insiden Lama Selesai",
                    root_device_id=gw_id,
                    root_device_name="MikroTik Lama",
                    started_at=datetime(2026, 2, 20, 10, 0, tzinfo=UTC),
                    last_seen_at=datetime(2026, 2, 20, 10, 15, tzinfo=UTC),
                    resolved_at=datetime(2026, 2, 20, 10, 15, tzinfo=UTC),
                    duration_seconds=900,
                ),
                SystemSetting(id=1, db_event_retention_days=30),
            ]
        )
        db.commit()

    with (
        patch("services.thanos_archive.build_local_minio_client", return_value=fake_minio),
        patch("services.nas_storage.settings") as mock_nas_settings,
        patch("services.thanos_archive.settings") as mock_thanos_settings,
        patch("services.archive_manager.settings") as mock_mgr_settings,
    ):
        for s in (mock_nas_settings, mock_thanos_settings, mock_mgr_settings):
            s.archive_staging_dir = str(staging_dir)
            s.archive_local_mount_dir = str(nas_dir)
            s.archive_max_upload_mb = 512
            s.runtime_config_dir = str(runtime_dir)
            s.minio_thanos_bucket = "thanos"
            s.minio_archive_bucket = "thanos-archive"
            s.app_env = "test"

        # 1. Aktifkan backend local mount (direktori temp) sebagai simulasi NAS
        cfg_res = admin_client.put(
            "/api/v1/archives/nas-config",
            json={"enabled": True, "backend_type": "local", "base_path": "unit-nas"},
        )
        assert cfg_res.status_code == 200
        test_res = admin_client.post("/api/v1/archives/nas-config/test")
        assert test_res.status_code == 200 and test_res.json()["ok"] is True

        # 2. Pratinjau arsip
        prev = admin_client.post(
            "/api/v1/archives/preview",
            json={
                "range_start": range_start.isoformat(),
                "range_end": range_end.isoformat(),
                "include_thanos": True,
                "include_postgres": True,
            },
        )
        assert prev.status_code == 200
        pdata = prev.json()
        assert pdata["export_block_count"] == 2
        assert pdata["prunable_block_count"] == 1
        assert pdata["straddling_block_count"] == 1
        assert pdata["outage_count"] == 1
        assert pdata["ip_event_count"] == 1
        assert pdata["incident_count"] == 1

        # 3. Prune tanpa konfirmasi ditolak 400
        rejected = admin_client.post(
            "/api/v1/archives",
            json={
                "label": "Q1 2026",
                "range_start": range_start.isoformat(),
                "range_end": range_end.isoformat(),
                "target": "nas",
                "prune_after_archive": True,
                "confirm_prune": False,
            },
        )
        assert rejected.status_code == 400

        # 4. Arsipkan ke NAS & prune aman
        created = admin_client.post(
            "/api/v1/archives",
            json={
                "label": "Q1 2026",
                "range_start": range_start.isoformat(),
                "range_end": range_end.isoformat(),
                "target": "nas",
                "prune_after_archive": True,
                "confirm_prune": True,
            },
        )
        assert created.status_code == 202
        arc = created.json()
        assert arc["status"] == "stored"
        assert arc["thanos_block_count"] == 2
        assert arc["pruned_block_count"] == 1
        assert arc["sha256"]
        arc_id = arc["id"]

        # Pastikan blok prunable terhapus dari bucket utama, straddling tetap utuh
        assert f"{ulid_inside}/meta.json" not in fake_minio.buckets["thanos"]
        assert f"{ulid_straddle}/meta.json" in fake_minio.buckets["thanos"]

        # Pastikan DB resolved terhapus, open tetap utuh
        with SessionLocal() as db:
            assert db.query(ConnectivityOutageEvent).filter_by(status="resolved").count() == 0
            assert db.query(ConnectivityOutageEvent).filter_by(status="open").count() == 1
            assert db.query(IpActivityEvent).count() == 0
            assert db.query(IncidentRecord).count() == 0

            # Hapus device lama untuk menguji restore dengan FK sudah null/hilang
            old_gw = db.get(Device, gw_id)
            if old_gw:
                db.delete(old_gw)
            db.commit()

        # 5. Mount / Merge kembali
        mounted = admin_client.post(f"/api/v1/archives/{arc_id}/mount")
        assert mounted.status_code == 202
        assert mounted.json()["status"] == "mounted"
        assert f"{ulid_inside}/meta.json" in fake_minio.buckets["thanos-archive"]

        with SessionLocal() as db:
            restored_ip = db.query(IpActivityEvent).all()
            assert len(restored_ip) == 1
            assert restored_ip[0].gateway_device_id is None
            assert restored_ip[0].gateway_device_name == "MikroTik Lama"
            assert restored_ip[0].restored_archive_uid == arc["archive_uid"]

            # Pastikan auto-prune TIDAK menghapus data yang sedang di-mount
            prune_old_db_events(db, now=datetime(2026, 12, 26, tzinfo=UTC))
            assert db.query(IpActivityEvent).count() == 1
            assert db.query(ConnectivityOutageEvent).filter_by(status="resolved").count() == 1

        # Laporan IP Activity tetap HTTP 200 walau gateway_device_id=None
        rep = admin_client.get(
            f"/api/v1/reports/ip-activity?period=custom&start_unix={int(range_start.timestamp())}&end_unix={int(range_end.timestamp())}"
        )
        assert rep.status_code == 200
        assert len(rep.json()["events"]) == 1
        assert rep.json()["events"][0]["gateway_device_id"] is None

        # Tidak boleh menghapus arsip selama masih mounted
        assert admin_client.delete(f"/api/v1/archives/{arc_id}").status_code == 409

        # 6. Unmount kembali
        unmounted = admin_client.post(f"/api/v1/archives/{arc_id}/unmount")
        assert unmounted.status_code == 202
        assert unmounted.json()["status"] == "stored"
        assert f"{ulid_inside}/meta.json" not in fake_minio.buckets["thanos-archive"]
        with SessionLocal() as db:
            assert db.query(IpActivityEvent).count() == 0
            assert db.query(ConnectivityOutageEvent).filter_by(status="open").count() == 1

        # 7. Download paket dari browser Admin
        dl = admin_client.get(f"/api/v1/archives/{arc_id}/download")
        assert dl.status_code == 200
        bundle_bytes = dl.content
        assert len(bundle_bytes) > 0

        # 8. Hapus metadata saja (biarkan berkas di NAS), lalu Scan Ulang NAS
        del_keep = admin_client.delete(f"/api/v1/archives/{arc_id}?delete_remote=false")
        assert del_keep.status_code == 204
        assert admin_client.get("/api/v1/archives").json() == []
        scanned = admin_client.post("/api/v1/archives/scan-nas")
        assert scanned.status_code == 200
        assert scanned.json()["added_count"] == 1

        # 9. Hapus termasuk berkas di NAS, lalu Upload ulang via browser
        new_id = admin_client.get("/api/v1/archives").json()[0]["id"]
        del_remote = admin_client.delete(f"/api/v1/archives/{new_id}?delete_remote=true")
        assert del_remote.status_code == 204
        uploaded = admin_client.post(
            "/api/v1/archives/upload",
            files={"file": ("reupload.tar.gz", bundle_bytes, "application/gzip")},
        )
        assert uploaded.status_code == 201
        assert uploaded.json()["archive_uid"] == arc["archive_uid"]
        assert uploaded.json()["local_file_available"] is True


def test_reports_custom_old_window_uses_1h_max_resolution(admin_client):
    captured: list[str | None] = []

    def _fake_query(_expr: str, **_kwargs):
        captured.append(_kwargs.get("max_source_resolution"))
        return []

    old_start = int((datetime.now(UTC) - timedelta(days=200)).timestamp())
    old_end = int((datetime.now(UTC) - timedelta(days=193)).timestamp())
    with patch("services.reports.prometheus_client.query", side_effect=_fake_query):
        res = admin_client.get(
            f"/api/v1/reports/summary?period=custom&start_unix={old_start}&end_unix={old_end}"
        )
    assert res.status_code == 200
    assert res.json()["resolution_used"] == "1h"
    assert captured and all(val == "1h" for val in captured)
