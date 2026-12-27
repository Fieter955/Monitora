import base64
import socket
import time
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx

from core.config import settings

_http_client = httpx.Client(timeout=6.0)


@dataclass
class ProbeResult:
    reachable: bool
    status: str
    reason: str
    latency_ms: float | None = None
    http_status_code: int | None = None
    ssl_expiry_days: float | None = None


def tcp_probe(address: str, port: int, timeout: float = 3.0) -> ProbeResult:
    started = time.perf_counter()
    try:
        with socket.create_connection((address, port), timeout=timeout):
            latency = (time.perf_counter() - started) * 1000
            return ProbeResult(True, "online", "Koneksi TCP berhasil", round(latency, 2))
    except ConnectionRefusedError:
        return ProbeResult(
            False,
            "offline",
            (
                f"Perangkat aktif di jaringan, tetapi port layanan {port} tertutup "
                "(tidak membuka layanan di port tersebut)"
            ),
        )
    except TimeoutError:
        return ProbeResult(
            False,
            "offline",
            (
                f"Waktu tunggu habis — perangkat tidak merespons di port {port} "
                "(periksa daya, kabel, atau firewall)"
            ),
        )
    except socket.gaierror:
        return ProbeResult(False, "offline", "Alamat IP atau nama host tidak dikenali")
    except OSError as exc:
        return ProbeResult(False, "offline", f"Koneksi gagal: {exc}")


def icmp_probe(address: str, timeout: float = 6.0) -> ProbeResult:
    """Run the same ICMP probe used by Prometheus through Blackbox Exporter."""
    started = time.perf_counter()
    try:
        response = _http_client.get(
            f"{settings.blackbox_exporter_url.rstrip('/')}/probe",
            params={"module": "icmp", "target": address},
            timeout=timeout,
        )
        response.raise_for_status()
    except httpx.HTTPError as exc:
        return ProbeResult(
            False,
            "unavailable",
            (
                f"Layanan pemeriksa Ping (Blackbox) belum dapat dihubungi ({exc}). "
                "Anda tetap dapat menyimpan perangkat dengan pemantauan Ping."
            ),
        )

    success = any(
        line.strip() == "probe_success 1"
        for line in response.text.splitlines()
    )
    latency = round((time.perf_counter() - started) * 1000, 2)
    return ProbeResult(
        success,
        "online" if success else "offline",
        "Ping ICMP berhasil" if success else "Target tidak merespons ping ICMP",
        latency,
    )


def _parse_prom_metric_value(text: str, metric_name: str) -> float | None:
    prefix = f"{metric_name} "
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith(prefix):
            raw_val = stripped[len(prefix) :].strip().split()[0]
            try:
                return float(raw_val)
            except ValueError:
                return None
    return None


def http_blackbox_probe(url: str, timeout: float = 6.0) -> ProbeResult:
    """Menguji ketersediaan HTTP/HTTPS melalui Blackbox Exporter (fallback TCP bila exporter mati)."""
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        return ProbeResult(False, "invalid", "URL website harus menggunakan skema http:// atau https://")
    if any(char in cleaned for char in ("\r", "\n", " ", "\t")):
        return ProbeResult(False, "invalid", "URL website tidak boleh memuat spasi atau karakter baris baru")

    started = time.perf_counter()
    try:
        response = _http_client.get(
            f"{settings.blackbox_exporter_url.rstrip('/')}/probe",
            params={"module": "http_2xx", "target": cleaned},
            timeout=timeout,
        )
        response.raise_for_status()
    except httpx.HTTPError as exc:
        port = parsed.port or (443 if parsed.scheme.lower() == "https" else 80)
        tcp_res = tcp_probe(parsed.hostname, port, timeout=min(timeout, 4.0))
        return ProbeResult(
            tcp_res.reachable,
            "online" if tcp_res.reachable else "offline",
            (
                f"Blackbox Exporter tidak tersedia ({exc}); fallback TCP {parsed.hostname}:{port}: "
                f"{tcp_res.reason}"
            ),
            tcp_res.latency_ms,
        )

    latency = round((time.perf_counter() - started) * 1000, 2)
    success_val = _parse_prom_metric_value(response.text, "probe_success")
    success = success_val == 1.0
    status_val = _parse_prom_metric_value(response.text, "probe_http_status_code")
    http_status = int(status_val) if status_val is not None and status_val > 0 else None
    ssl_expiry_epoch = _parse_prom_metric_value(response.text, "probe_ssl_earliest_cert_expiry")
    ssl_days: float | None = None
    if ssl_expiry_epoch is not None and ssl_expiry_epoch > 0:
        ssl_days = round((ssl_expiry_epoch - time.time()) / 86400.0, 1)

    if success:
        reason = f"HTTP OK (status {http_status})" if http_status else "Pemeriksaan HTTP berhasil"
        if ssl_days is not None:
            reason += f" · SSL berlaku {ssl_days:.1f} hari"
    else:
        reason = (
            f"Pemeriksaan HTTP gagal (status {http_status})"
            if http_status
            else "Pemeriksaan HTTP gagal menjangkau layanan"
        )
    return ProbeResult(
        reachable=success,
        status="online" if success else "offline",
        reason=reason,
        latency_ms=latency,
        http_status_code=http_status,
        ssl_expiry_days=ssl_days,
    )


def _has_port(host: str) -> bool:
    if host.startswith("["):
        return "]:" in host
    return host.count(":") == 1


def normalize_exporter_target(target: str, default_port: int) -> str:
    """Normalisasi target exporter agar selalu memiliki host:port tanpa skema atau path."""
    cleaned = target.strip()
    if not cleaned:
        return ""
    if "://" in cleaned:
        parsed = urlparse(cleaned)
        host = parsed.netloc or cleaned.split("://", 1)[1].split("/", 1)[0]
    else:
        host = cleaned.split("/", 1)[0]
    host = host.strip()
    if not host:
        return ""
    if not _has_port(host):
        return f"{host}:{default_port}"
    return host


def exporter_probe(target: str, default_port: int, timeout: float = 4.0) -> ProbeResult:
    """Uji endpoint HTTP /metrics milik node_exporter atau windows_exporter."""
    normalized = normalize_exporter_target(target, default_port)
    if not normalized:
        return ProbeResult(False, "invalid", "Alamat target exporter tidak valid")
    started = time.perf_counter()
    try:
        response = _http_client.get(f"http://{normalized}/metrics", timeout=timeout)
    except httpx.HTTPError as exc:
        return ProbeResult(
            False,
            "offline",
            (
                f"Agent exporter di {normalized} tidak dapat dijangkau "
                f"(pastikan exporter aktif dan firewall port mengizinkan): {exc}"
            ),
        )
    latency = round((time.perf_counter() - started) * 1000, 2)
    if response.status_code == 200:
        return ProbeResult(
            True,
            "online",
            f"Agent exporter aktif di {normalized} ({latency} ms)",
            latency,
        )
    return ProbeResult(
        False,
        "offline",
        f"Agent exporter di {normalized} merespons HTTP {response.status_code}",
        latency,
    )


def rtsp_probe(
    stream_url: str,
    credentials: dict[str, str] | None = None,
    timeout: float = 4.0,
) -> ProbeResult:
    if any(char in stream_url for char in ("\r", "\n", " ", "\t")):
        return ProbeResult(
            False, "invalid", "URL stream tidak boleh memuat spasi atau karakter baris baru"
        )
    parsed = urlparse(stream_url)
    if parsed.scheme.lower() != "rtsp" or not parsed.hostname:
        return ProbeResult(False, "invalid", "URL stream harus memakai skema rtsp:// yang valid")
    if parsed.username or parsed.password:
        return ProbeResult(
            False, "invalid", "Kredensial tidak boleh disertakan langsung pada URL stream"
        )
    port = parsed.port or 554
    started = time.perf_counter()
    try:
        with socket.create_connection((parsed.hostname, port), timeout=timeout) as connection:
            connection.settimeout(timeout)
            headers = [
                f"OPTIONS {stream_url} RTSP/1.0",
                "CSeq: 1",
                "User-Agent: Pantau-Infrastruktur/1.0",
            ]
            username = (credentials or {}).get("username")
            password = (credentials or {}).get("password")
            if username and password:
                if any(c in str(username) or c in str(password) for c in ("\r", "\n")):
                    return ProbeResult(
                        False, "invalid", "Kredensial tidak boleh memuat karakter baris baru"
                    )
                token = base64.b64encode(f"{username}:{password}".encode()).decode()
                headers.append(f"Authorization: Basic {token}")
            connection.sendall(("\r\n".join(headers) + "\r\n\r\n").encode())
            response = connection.recv(1024).decode("latin-1", errors="replace")
        latency = round((time.perf_counter() - started) * 1000, 2)
    except OSError as exc:
        return ProbeResult(False, "offline", f"Stream tidak dapat dijangkau: {exc}")

    first_line = response.splitlines()[0] if response else ""
    if " 200 " in first_line:
        return ProbeResult(True, "streaming", "Handshake RTSP berhasil", latency)
    if " 401 " in first_line:
        return ProbeResult(
            True, "auth_failed", "Kamera terjangkau tetapi autentikasi ditolak", latency
        )
    return ProbeResult(
        True, "stream_error", f"Respons RTSP tidak sehat: {first_line or 'kosong'}", latency
    )
