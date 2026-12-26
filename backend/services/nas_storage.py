"""Driver penyimpanan NAS terpadu (SMB/CIFS langsung via IP, S3-compatible, & folder mount)."""

from __future__ import annotations

import hashlib
import ipaddress
import os
import re
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Protocol

import urllib3
from minio import Minio
from minio.error import S3Error

from core.config import settings
from core.exceptions import InvalidArgumentError, ServiceUnavailableError

_CHUNK_SIZE = 1024 * 1024
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
_ARCHIVE_FILENAME_RE = re.compile(
    r"^monitora-(archive|snapshot)-[A-Za-z0-9._-]+(\.tar\.gz|\.manifest\.json)$"
)
_SAFE_SHARE_RE = re.compile(r"^[A-Za-z0-9._$-]+$")
_IO_TIMEOUT_SECONDS = 10


@dataclass(frozen=True)
class NasTestResult:
    """Hasil pengujian konektivitas dan izin tulis ke penyimpanan NAS."""

    ok: bool
    message: str
    free_gb: float | None = None


@dataclass(frozen=True)
class NasConnectionParams:
    """Parameter koneksi NAS yang sudah didekripsi untuk digunakan driver."""

    backend_type: str
    host: str
    port: int
    share_or_bucket: str
    base_path: str
    username: str
    password: str
    use_tls: bool = False


class NasBackend(Protocol):
    """Kontrak antarmuka driver penyimpanan arsip NAS."""

    def test_connection(self) -> NasTestResult: ...
    def upload_file(self, local_path: Path, remote_name: str) -> None: ...
    def download_file(self, remote_name: str, local_path: Path) -> None: ...
    def write_text(self, remote_name: str, text: str) -> None: ...
    def read_text(self, remote_name: str) -> str: ...
    def list_filenames(self) -> list[str]: ...
    def delete_file(self, remote_name: str) -> None: ...
    def verify_remote_sha256(self, remote_name: str, expected_sha256: str) -> bool: ...


def normalize_base_path(raw: str) -> str:
    """Membersihkan subfolder NAS dan menolak path traversal atau karakter ilegal."""
    cleaned = (raw or "").strip().replace("\\", "/")
    if _CONTROL_CHARS_RE.search(cleaned) or ":" in cleaned:
        raise InvalidArgumentError("Subfolder NAS mengandung karakter yang tidak diizinkan.")
    cleaned = cleaned.strip("/")
    if not cleaned:
        return ""
    parts = [part for part in cleaned.split("/") if part and part != "."]
    if any(part == ".." for part in parts):
        raise InvalidArgumentError("Subfolder NAS tidak boleh mengandung '..'.")
    return "/".join(parts)


def validate_archive_filename(name: str) -> str:
    """Memvalidasi nama berkas arsip agar bebas path traversal dan karakter berbahaya."""
    cleaned = (name or "").strip()
    if (
        "/" in cleaned
        or "\\" in cleaned
        or ".." in cleaned
        or not _ARCHIVE_FILENAME_RE.match(cleaned)
    ):
        raise InvalidArgumentError(f"Nama berkas arsip tidak valid: {cleaned!r}")
    return cleaned


def validate_nas_target(params: NasConnectionParams) -> NasConnectionParams:
    """Memvalidasi alamat host, port, share, dan subfolder NAS (anti-SSRF metadata & traversal)."""
    backend = (params.backend_type or "").strip().lower()
    if backend not in {"smb", "s3", "local"}:
        raise InvalidArgumentError("Tipe koneksi NAS harus salah satu dari: smb, s3, local.")

    base_path = normalize_base_path(params.base_path)
    if backend == "local":
        return NasConnectionParams(
            backend_type="local",
            host="local-mount",
            port=0,
            share_or_bucket="",
            base_path=base_path,
            username="",
            password="",
            use_tls=False,
        )

    host = (params.host or "").strip()
    if not host or _CONTROL_CHARS_RE.search(host) or "/" in host or "\\" in host or ".." in host:
        raise InvalidArgumentError("Alamat IP atau hostname NAS tidak valid.")
    lower_host = host.lower()
    if lower_host == "metadata.google.internal":
        raise InvalidArgumentError("Alamat host tersebut tidak diizinkan sebagai target NAS.")
    try:
        ip_obj = ipaddress.ip_address(host)
    except ValueError:
        ip_obj = None
    if ip_obj is not None and (
        ip_obj.is_link_local or ip_obj.is_multicast or ip_obj.is_unspecified
    ):
        raise InvalidArgumentError(
            "Alamat IP link-local/metadata/unspecified tidak diizinkan sebagai target NAS."
        )

    share = (params.share_or_bucket or "").strip().strip("/\\")
    if not share or not _SAFE_SHARE_RE.match(share):
        label = "Nama share SMB" if backend == "smb" else "Nama bucket S3"
        raise InvalidArgumentError(
            f"{label} wajib diisi dan hanya boleh berisi huruf, angka, titik, '-', '_', atau '$'."
        )

    port = params.port or (445 if backend == "smb" else 9000)
    if port < 1 or port > 65535:
        raise InvalidArgumentError("Port NAS harus berada di antara 1 sampai 65535.")

    return NasConnectionParams(
        backend_type=backend,
        host=host,
        port=port,
        share_or_bucket=share,
        base_path=base_path,
        username=(params.username or "").strip(),
        password=params.password or "",
        use_tls=bool(params.use_tls),
    )


def compute_file_sha256(path: Path) -> str:
    """Menghitung hash SHA-256 berkas secara streaming agar hemat memori."""
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(_CHUNK_SIZE)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


class LocalMountNasBackend:
    """Backend NAS berbasis folder mount host (NFS/CIFS bind-mount atau penyimpanan lokal)."""

    def __init__(self, params: NasConnectionParams, root_dir: str | None = None) -> None:
        self.root = Path(root_dir or settings.archive_local_mount_dir).resolve()
        self.base_dir = (self.root / params.base_path).resolve() if params.base_path else self.root
        if self.root != self.base_dir and self.root not in self.base_dir.parents:
            raise InvalidArgumentError(
                "Subfolder mount berada di luar direktori NAS yang diizinkan."
            )

    def _safe_path(self, remote_name: str) -> Path:
        safe_name = validate_archive_filename(remote_name)
        target = (self.base_dir / safe_name).resolve()
        if target.parent != self.base_dir:
            raise InvalidArgumentError("Lokasi berkas berada di luar folder arsip NAS.")
        return target

    def test_connection(self) -> NasTestResult:
        try:
            self.base_dir.mkdir(parents=True, exist_ok=True)
            probe = self.base_dir / f".monitora-probe-{uuid.uuid4().hex}.tmp"
            probe.write_text("ok", encoding="utf-8")
            probe.unlink(missing_ok=True)
            usage = shutil.disk_usage(self.base_dir)
            free_gb = round(usage.free / (1024**3), 2)
            return NasTestResult(
                ok=True,
                message=f"Folder mount NAS siap digunakan ({self.base_dir}).",
                free_gb=free_gb,
            )
        except OSError as exc:
            return NasTestResult(
                ok=False,
                message=f"Folder mount NAS tidak dapat ditulis: {exc}",
            )

    def upload_file(self, local_path: Path, remote_name: str) -> None:
        self.base_dir.mkdir(parents=True, exist_ok=True)
        dest = self._safe_path(remote_name)
        tmp = dest.with_name(f".{dest.name}.{uuid.uuid4().hex}.part")
        try:
            shutil.copyfile(local_path, tmp)
            tmp.replace(dest)
        except OSError as exc:
            tmp.unlink(missing_ok=True)
            raise ServiceUnavailableError(
                f"Gagal menyalin arsip ke folder mount NAS: {exc}"
            ) from exc

    def download_file(self, remote_name: str, local_path: Path) -> None:
        src = self._safe_path(remote_name)
        if not src.is_file():
            raise ServiceUnavailableError(f"Berkas arsip tidak ditemukan di NAS: {remote_name}")
        local_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, local_path)

    def write_text(self, remote_name: str, text: str) -> None:
        self.base_dir.mkdir(parents=True, exist_ok=True)
        dest = self._safe_path(remote_name)
        tmp = dest.with_name(f".{dest.name}.{uuid.uuid4().hex}.part")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(dest)

    def read_text(self, remote_name: str) -> str:
        return self._safe_path(remote_name).read_text(encoding="utf-8")

    def list_filenames(self) -> list[str]:
        if not self.base_dir.is_dir():
            return []
        return sorted(
            entry.name
            for entry in self.base_dir.iterdir()
            if entry.is_file() and _ARCHIVE_FILENAME_RE.match(entry.name)
        )

    def delete_file(self, remote_name: str) -> None:
        self._safe_path(remote_name).unlink(missing_ok=True)

    def verify_remote_sha256(self, remote_name: str, expected_sha256: str) -> bool:
        target = self._safe_path(remote_name)
        if not target.is_file():
            return False
        return compute_file_sha256(target).lower() == expected_sha256.lower()


class S3NasBackend:
    """Backend NAS S3-compatible (TrueNAS, Synology, atau MinIO eksternal)."""

    def __init__(self, params: NasConnectionParams) -> None:
        self.params = params
        self.bucket = params.share_or_bucket
        http_client = urllib3.PoolManager(
            timeout=urllib3.Timeout(connect=_IO_TIMEOUT_SECONDS, read=120.0),
            retries=urllib3.Retry(total=1),
        )
        self.client = Minio(
            f"{params.host}:{params.port}",
            access_key=params.username,
            secret_key=params.password,
            secure=params.use_tls,
            http_client=http_client,
        )

    def _object_key(self, remote_name: str) -> str:
        safe = validate_archive_filename(remote_name)
        return str(PurePosixPath(self.params.base_path) / safe) if self.params.base_path else safe

    def test_connection(self) -> NasTestResult:
        try:
            if not self.client.bucket_exists(self.bucket):
                return NasTestResult(
                    ok=False,
                    message=(
                        f"Bucket S3 '{self.bucket}' tidak ditemukan di "
                        f"{self.params.host}:{self.params.port}."
                    ),
                )
            probe_key = (
                f"{self.params.base_path}/.monitora-probe-{uuid.uuid4().hex}.tmp"
                if self.params.base_path
                else f".monitora-probe-{uuid.uuid4().hex}.tmp"
            )
            import io

            self.client.put_object(self.bucket, probe_key, io.BytesIO(b"ok"), length=2)
            self.client.remove_object(self.bucket, probe_key)
            return NasTestResult(
                ok=True,
                message=(
                    f"Koneksi S3 NAS ke '{self.params.host}:{self.params.port}/"
                    f"{self.bucket}' berhasil."
                ),
            )
        except Exception as exc:
            return NasTestResult(
                ok=False,
                message=f"Gagal terhubung ke S3 NAS ({type(exc).__name__}): {exc}",
            )

    def upload_file(self, local_path: Path, remote_name: str) -> None:
        try:
            self.client.fput_object(self.bucket, self._object_key(remote_name), str(local_path))
        except (S3Error, OSError) as exc:
            raise ServiceUnavailableError(f"Gagal mengunggah arsip ke S3 NAS: {exc}") from exc

    def download_file(self, remote_name: str, local_path: Path) -> None:
        local_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            self.client.fget_object(self.bucket, self._object_key(remote_name), str(local_path))
        except (S3Error, OSError) as exc:
            raise ServiceUnavailableError(f"Gagal mengunduh arsip dari S3 NAS: {exc}") from exc

    def write_text(self, remote_name: str, text: str) -> None:
        import io

        encoded = text.encode("utf-8")
        try:
            self.client.put_object(
                self.bucket,
                self._object_key(remote_name),
                io.BytesIO(encoded),
                length=len(encoded),
                content_type="application/json; charset=utf-8",
            )
        except (S3Error, OSError) as exc:
            raise ServiceUnavailableError(f"Gagal menulis metadata ke S3 NAS: {exc}") from exc

    def read_text(self, remote_name: str) -> str:
        resp = None
        try:
            resp = self.client.get_object(self.bucket, self._object_key(remote_name))
            return resp.read().decode("utf-8")
        except (S3Error, OSError) as exc:
            raise ServiceUnavailableError(f"Gagal membaca metadata dari S3 NAS: {exc}") from exc
        finally:
            if resp is not None:
                resp.close()
                resp.release_conn()

    def list_filenames(self) -> list[str]:
        prefix = f"{self.params.base_path}/" if self.params.base_path else ""
        names: list[str] = []
        try:
            for obj in self.client.list_objects(self.bucket, prefix=prefix, recursive=False):
                name = obj.object_name.rsplit("/", 1)[-1]
                if _ARCHIVE_FILENAME_RE.match(name):
                    names.append(name)
        except (S3Error, OSError) as exc:
            raise ServiceUnavailableError(f"Gagal memindai daftar arsip di S3 NAS: {exc}") from exc
        return sorted(names)

    def delete_file(self, remote_name: str) -> None:
        try:
            self.client.remove_object(self.bucket, self._object_key(remote_name))
        except (S3Error, OSError):
            pass

    def verify_remote_sha256(self, remote_name: str, expected_sha256: str) -> bool:
        resp = None
        try:
            resp = self.client.get_object(self.bucket, self._object_key(remote_name))
            digest = hashlib.sha256()
            for chunk in resp.stream(_CHUNK_SIZE):
                digest.update(chunk)
            return digest.hexdigest().lower() == expected_sha256.lower()
        except Exception:
            return False
        finally:
            if resp is not None:
                resp.close()
                resp.release_conn()


class SmbNasBackend:
    """Backend NAS SMB/CIFS 2/3 langsung dari IP NAS tanpa perlu mount di OS Linux host."""

    def __init__(self, params: NasConnectionParams) -> None:
        self.params = params

    def _register(self) -> None:
        import smbclient

        smbclient.register_session(
            self.params.host,
            username=self.params.username or "guest",
            password=self.params.password,
            port=self.params.port,
            connection_timeout=_IO_TIMEOUT_SECONDS,
        )

    def _base_unc(self) -> str:
        base = f"\\\\{self.params.host}\\{self.params.share_or_bucket}"
        if self.params.base_path:
            sub = self.params.base_path.replace("/", "\\")
            return f"{base}\\{sub}"
        return base

    def _unc_path(self, remote_name: str) -> str:
        safe = validate_archive_filename(remote_name)
        return f"{self._base_unc()}\\{safe}"

    def test_connection(self) -> NasTestResult:
        import smbclient

        try:
            self._register()
            target_dir = self._base_unc()
            smbclient.makedirs(target_dir, exist_ok=True)
            probe = f"{target_dir}\\.monitora-probe-{uuid.uuid4().hex}.tmp"
            with smbclient.open_file(probe, mode="wb") as fh:
                fh.write(b"ok")
            smbclient.remove(probe)
            free_gb: float | None = None
            try:
                stat = smbclient.statvfs(target_dir)
                free_bytes = getattr(stat, "f_bavail", 0) * getattr(stat, "f_frsize", 0)
                if free_bytes > 0:
                    free_gb = round(free_bytes / (1024**3), 2)
            except Exception:
                free_gb = None
            return NasTestResult(
                ok=True,
                message=(
                    f"Koneksi SMB NAS ke '\\\\{self.params.host}\\{self.params.share_or_bucket}' "
                    f"berhasil dan izin tulis tervalidasi."
                ),
                free_gb=free_gb,
            )
        except Exception as exc:
            return NasTestResult(
                ok=False,
                message=(
                    f"Gagal terhubung ke SMB NAS {self.params.host}:{self.params.port} "
                    f"({type(exc).__name__}): {exc}"
                ),
            )

    def upload_file(self, local_path: Path, remote_name: str) -> None:
        import smbclient

        self._register()
        target_dir = self._base_unc()
        smbclient.makedirs(target_dir, exist_ok=True)
        dest = self._unc_path(remote_name)
        tmp = f"{target_dir}\\.{remote_name}.{uuid.uuid4().hex}.part"
        try:
            with local_path.open("rb") as src, smbclient.open_file(tmp, mode="wb") as dst:
                while True:
                    chunk = src.read(_CHUNK_SIZE)
                    if not chunk:
                        break
                    dst.write(chunk)
            smbclient.replace(tmp, dest)
        except Exception as exc:
            try:
                smbclient.remove(tmp)
            except Exception:
                pass
            raise ServiceUnavailableError(f"Gagal mengunggah arsip ke SMB NAS: {exc}") from exc

    def download_file(self, remote_name: str, local_path: Path) -> None:
        import smbclient

        self._register()
        local_path.parent.mkdir(parents=True, exist_ok=True)
        src_path = self._unc_path(remote_name)
        try:
            with smbclient.open_file(src_path, mode="rb") as src, local_path.open("wb") as dst:
                while True:
                    chunk = src.read(_CHUNK_SIZE)
                    if not chunk:
                        break
                    dst.write(chunk)
        except Exception as exc:
            raise ServiceUnavailableError(f"Gagal mengunduh arsip dari SMB NAS: {exc}") from exc

    def write_text(self, remote_name: str, text: str) -> None:
        import smbclient

        self._register()
        target_dir = self._base_unc()
        smbclient.makedirs(target_dir, exist_ok=True)
        with smbclient.open_file(self._unc_path(remote_name), mode="wb") as fh:
            fh.write(text.encode("utf-8"))

    def read_text(self, remote_name: str) -> str:
        import smbclient

        self._register()
        with smbclient.open_file(self._unc_path(remote_name), mode="rb") as fh:
            return fh.read().decode("utf-8")

    def list_filenames(self) -> list[str]:
        import smbclient

        self._register()
        target_dir = self._base_unc()
        try:
            entries = smbclient.listdir(target_dir)
        except Exception:
            return []
        return sorted(name for name in entries if _ARCHIVE_FILENAME_RE.match(name))

    def delete_file(self, remote_name: str) -> None:
        import smbclient

        self._register()
        try:
            smbclient.remove(self._unc_path(remote_name))
        except Exception:
            pass

    def verify_remote_sha256(self, remote_name: str, expected_sha256: str) -> bool:
        import smbclient

        try:
            self._register()
            digest = hashlib.sha256()
            with smbclient.open_file(self._unc_path(remote_name), mode="rb") as fh:
                while True:
                    chunk = fh.read(_CHUNK_SIZE)
                    if not chunk:
                        break
                    digest.update(chunk)
            return digest.hexdigest().lower() == expected_sha256.lower()
        except Exception:
            return False


def build_nas_backend(params: NasConnectionParams) -> NasBackend:
    """Membuat instance driver NAS sesuai tipe koneksi yang sudah tervalidasi."""
    clean = validate_nas_target(params)
    if clean.backend_type == "smb":
        return SmbNasBackend(clean)
    if clean.backend_type == "s3":
        return S3NasBackend(clean)
    return LocalMountNasBackend(clean)


def format_nas_target_hint(params: NasConnectionParams) -> str:
    if params.backend_type == "local":
        sub = f"/{params.base_path}" if params.base_path else ""
        return f"Folder mount server ({settings.archive_local_mount_dir}{sub})"
    if params.backend_type == "smb":
        return f"\\\\{params.host}\\{params.share_or_bucket}" + (
            f"\\{params.base_path}" if params.base_path else ""
        )
    return f"{params.host}:{params.port}/{params.share_or_bucket}" + (
        f"/{params.base_path}" if params.base_path else ""
    )


def ensure_local_staging_dir() -> Path:
    path = Path(settings.archive_staging_dir)
    path.mkdir(parents=True, exist_ok=True)
    return path


def cleanup_stale_staging_parts() -> None:
    staging = Path(settings.archive_staging_dir)
    if not staging.is_dir():
        return
    for entry in staging.glob("*.part"):
        try:
            entry.unlink(missing_ok=True)
        except OSError:
            pass
    for entry in staging.glob("job-*"):
        try:
            if entry.is_dir():
                shutil.rmtree(entry, ignore_errors=True)
        except OSError:
            pass


def env_flag_set(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in {"1", "true", "yes"}
