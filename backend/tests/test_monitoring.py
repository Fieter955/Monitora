from datetime import UTC, datetime
from pathlib import Path

import httpx
from test_devices import DEVICE

from models.device import Device, DeviceKind
from schemas.monitoring import AlertRead, DeviceMetric, MonitoringSummary
from services.prometheus import PrometheusClient, prometheus_client
from tests.conftest import seed_test_host


def fake_summary(devices):
    return MonitoringSummary(
        available=True,
        checked_at=datetime.now(UTC),
        total_devices=len(devices),
        online_devices=len(devices),
        offline_devices=0,
        unknown_devices=0,
        firing_alerts=0,
        devices=[
            DeviceMetric(
                device_id=device.id,
                status="online",
                cpu_percent=42.5,
                memory_percent=61.0,
                disk_percent=35.0,
            )
            for device in devices
        ],
    )


def test_summary_combines_inventory_and_monitoring(admin_client, monkeypatch):
    infra = seed_test_host(admin_client)
    created = admin_client.post(
        "/api/v1/devices", json={**DEVICE, "parent_device_id": infra["host_id"]}
    )
    assert created.status_code == 201
    monkeypatch.setattr(prometheus_client, "summary", fake_summary)

    response = admin_client.get("/api/v1/monitoring/summary")

    assert response.status_code == 200
    assert response.json()["online_devices"] == 3
    vm_metric = next(
        m for m in response.json()["devices"] if m["device_id"] == created.json()["id"]
    )
    assert vm_metric["cpu_percent"] == 42.5


def test_csv_report_contains_status_and_utf8_bom(admin_client, monkeypatch):
    infra = seed_test_host(admin_client)
    assert (
        admin_client.post(
            "/api/v1/devices", json={**DEVICE, "parent_device_id": infra["host_id"]}
        ).status_code
        == 201
    )
    monkeypatch.setattr(prometheus_client, "summary", fake_summary)

    response = admin_client.get("/api/v1/reports/status.csv")

    assert response.status_code == 200
    assert "text/csv" in response.headers["content-type"]
    assert response.content.startswith(b"\xef\xbb\xbf")
    assert "Server Aplikasi" in response.content.decode("utf-8-sig")


def test_prometheus_summary_maps_machine_metrics(monkeypatch):
    client = PrometheusClient("http://prometheus.test")
    device = Device(
        id=7,
        name="Server Uji",
        kind=DeviceKind.LINUX_SERVER.value,
        address="10.0.0.7",
        prometheus_job="node",
        prometheus_target="10.0.0.7:9100",
    )

    def query(expression):
        value = "1"
        if "cpu_seconds" in expression:
            value = "42.4"
        elif "MemAvailable" in expression:
            value = "61.2"
        elif "filesystem" in expression:
            return [
                {"metric": {"instance": device.prometheus_target}, "value": [0, "35"]},
                {"metric": {"instance": device.prometheus_target}, "value": [0, "77"]},
            ]
        elif "boot_time" in expression:
            value = "86400"
        elif "receive" in expression:
            value = "1024"
        elif "transmit" in expression:
            value = "512"
        elif expression == "probe_success":
            return []
        return [{"metric": {"instance": device.prometheus_target}, "value": [0, value]}]

    monkeypatch.setattr(client, "query", query)
    monkeypatch.setattr(client, "alerts", lambda: [])

    summary = client.summary([device])

    assert summary.available is True
    assert summary.online_devices == 1
    assert summary.devices[0].cpu_percent == 42.4
    assert summary.devices[0].disk_percent == 77.0


def test_prometheus_summary_degrades_when_server_is_unavailable(monkeypatch):
    client = PrometheusClient("http://prometheus.test")
    device = Device(
        id=8,
        name="Server Uji",
        kind=DeviceKind.LINUX_SERVER.value,
        address="10.0.0.8",
        prometheus_job="node",
        prometheus_target="10.0.0.8:9100",
    )

    def unavailable(_expression):
        raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(client, "query", unavailable)
    summary = client.summary([device])

    assert summary.available is False
    assert summary.unknown_devices == 1
    assert summary.devices[0].status == "unknown"


def test_alert_parser_uses_human_readable_name(monkeypatch):
    client = PrometheusClient("http://prometheus.test")
    monkeypatch.setattr(
        client,
        "_get",
        lambda _path: {
            "alerts": [
                {
                    "labels": {
                        "alertname": "RuangDiskMenipis",
                        "severity": "critical",
                        "instance": "server:9100",
                        "device_id": "17",
                    },
                    "annotations": {"summary": "Sisa disk kurang dari 10%"},
                    "state": "firing",
                    "activeAt": "2026-08-09T00:00:00Z",
                }
            ]
        },
    )

    alerts = client.alerts()

    assert alerts[0].name == "Ruang disk menipis"
    assert alerts[0].active_since is not None
    assert alerts[0].device_id == 17


def test_alert_parser_handles_alerts_endpoint_failure(monkeypatch):
    client = PrometheusClient("http://prometheus.test:9090")

    def fail_get(_path):
        raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(client, "_get", fail_get)
    assert client.alerts() == []


def test_thanos_query_compatibility(monkeypatch):
    client = PrometheusClient("http://thanos-query.test:9090")
    monkeypatch.setattr(
        client,
        "_get",
        lambda _path, _params=None: {
            "resultType": "vector",
            "result": [{"metric": {"instance": "10.0.0.1:9100"}, "value": [1700000000, "1"]}],
        },
    )
    result = client.query("up")
    assert len(result) == 1
    assert result[0]["metric"]["instance"] == "10.0.0.1:9100"


def test_prometheus_summary_maps_snmp_device_metrics(monkeypatch):
    client = PrometheusClient("http://prometheus.test")
    device = Device(
        id=12,
        name="Mikrotik Staff",
        kind=DeviceKind.ROUTER.value,
        address="12.12.12.2",
        prometheus_job="snmp",
        prometheus_target="12.12.12.2",
    )
    expressions: list[str] = []

    def query(expression):
        expressions.append(expression)
        if expression == "up":
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "1"]}]
        if "hrProcessorLoad" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "14.5"]}]
        if "1.3.6.1.2.1.25.2.1.2" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "38.2"]}]
        if "1[.]3[.]6[.]1[.]2[.]1[.]25[.]2[.]1[.](4|9)" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "27.8"]}]
        if "sysUpTime / 100" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "172800"]}]
        if "ifHCInOctets" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "2048"]}]
        if "ifHCOutOctets" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "4096"]}]
        return []

    monkeypatch.setattr(client, "query", query)
    monkeypatch.setattr(client, "alerts", lambda: [])

    summary = client.summary([device])

    assert summary.available is True
    assert summary.online_devices == 1
    metric = summary.devices[0]
    assert metric.status == "online"
    assert metric.cpu_percent == 14.5
    assert metric.memory_percent == 38.2
    assert metric.disk_percent == 27.8
    assert metric.uptime_seconds == 172800.0
    assert metric.receive_bytes_per_second == 2048.0
    assert metric.transmit_bytes_per_second == 4096.0
    assert any("hrProcessorLoad" in expr for expr in expressions)
    assert any(
        "hrStorageUsed" in expr and "1.3.6.1.2.1.25.2.1.2" in expr
        for expr in expressions
    )
    assert any(
        "hrStorageUsed" in expr and "1[.]3[.]6[.]1[.]2[.]1[.]25[.]2[.]1[.](4|9)" in expr
        for expr in expressions
    )
    assert any("sysUpTime / 100" in expr for expr in expressions)


def test_prometheus_metric_map_ignores_non_finite_values(monkeypatch):
    client = PrometheusClient("http://prometheus.test")
    device = Device(
        id=13,
        name="Mikrotik Uji",
        kind=DeviceKind.ROUTER.value,
        address="12.12.12.3",
        prometheus_job="snmp",
        prometheus_target="12.12.12.3",
    )

    def query(expression):
        if expression == "up":
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "1"]}]
        if "hrProcessorLoad" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "NaN"]}]
        if "1.3.6.1.2.1.25.2.1.2" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "+Inf"]}]
        if "1[.]3[.]6[.]1[.]2[.]1[.]25[.]2[.]1[.](4|9)" in expression:
            return [{"metric": {"instance": device.prometheus_target}, "value": [0, "-Inf"]}]
        return []

    monkeypatch.setattr(client, "query", query)
    monkeypatch.setattr(client, "alerts", lambda: [])

    summary = client.summary([device])

    assert summary.available is True
    assert summary.devices[0].status == "online"
    assert summary.devices[0].cpu_percent is None
    assert summary.devices[0].memory_percent is None
    assert summary.devices[0].disk_percent is None


def test_prometheus_snmp_configs_enable_host_resource_modules():
    repo_root = Path(__file__).resolve().parents[2]
    for relative in ("infra/prometheus/prometheus.yml", "infra/windows/prometheus.yml"):
        content = (repo_root / relative).read_text(encoding="utf-8")
        assert "module: [if_mib, hrDevice, hrStorage, system]" in content


def test_monitoring_alerts_enriches_web_name_and_matches_ip(admin_client, monkeypatch):
    from schemas.monitoring import AlertRead

    infra = seed_test_host(admin_client)
    created_web = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "VM Portal BTP",
            "address": "192.168.0.55",
            "prometheus_target": "192.168.0.55:9100",
            "web_name": "Portal Informasi BTP",
            "web_url": "https://portal.btp.test",
            "parent_device_id": infra["host_id"],
        },
    )
    assert created_web.status_code == 201
    web_id = created_web.json()["id"]

    created_router = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "MikroTik Kantor",
            "kind": "router",
            "address": "192.168.1.1",
            "location": "Ruang Server",
            "prometheus_job": "icmp",
            "prometheus_target": "192.168.1.1",
            "room_id": infra["room_id"],
            "port_count": 5,
            "uplink_type": "device",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
        },
    )
    assert created_router.status_code == 201

    monkeypatch.setattr(
        prometheus_client,
        "alerts",
        lambda: [
            AlertRead(
                name="Website tidak tersedia",
                severity="critical",
                state="firing",
                instance="192.168.0.55:9100",
                summary="HTTP gagal",
                device_id=None,
            ),
            AlertRead(
                name="Perangkat jaringan tidak terjangkau",
                severity="critical",
                state="firing",
                instance="192.168.0.1",
                summary="Router down",
                device_id=created_router.json()["id"],
            ),
        ],
    )

    admin_res = admin_client.get("/api/v1/monitoring/alerts")
    assert admin_res.status_code == 200
    admin_alerts = admin_res.json()
    assert len(admin_alerts) == 2
    assert admin_alerts[0]["device_id"] == web_id
    assert admin_alerts[0]["web_name"] == "Portal Informasi BTP"
    assert admin_alerts[0]["device_name"] == "VM Portal BTP"
    assert admin_alerts[0]["instance"] == "192.168.0.55:9100"

    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200
    viewer_res = admin_client.get("/api/v1/monitoring/alerts")
    assert viewer_res.status_code == 200
    viewer_alerts = viewer_res.json()
    assert len(viewer_alerts) == 1
    assert viewer_alerts[0]["web_name"] == "Portal Informasi BTP"
    assert viewer_alerts[0]["instance"] == "Portal Informasi BTP"


def test_summary_excludes_unmonitorable_devices(admin_client, monkeypatch):
    infra = seed_test_host(admin_client)
    unmanaged = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Hub Pasif Ruang Rapat",
            "kind": "hub",
            "address": "",
            "prometheus_job": "none",
            "prometheus_target": "not-monitored",
            "room_id": infra["room_id"],
            "port_count": 8,
            "uplink_type": "device",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
        },
    )
    assert unmanaged.status_code == 201
    unmanaged_id = unmanaged.json()["id"]

    monkeypatch.setattr(prometheus_client, "summary", fake_summary)

    response = admin_client.get("/api/v1/monitoring/summary")
    assert response.status_code == 200
    body = response.json()
    device_ids = [item["device_id"] for item in body["devices"]]
    assert unmanaged_id not in device_ids
    assert body["total_devices"] == 2


def test_human_validation_hides_and_restores_eligible_alerts(admin_client, monkeypatch):
    infra = seed_test_host(admin_client)
    unplugged = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Gudang",
            "kind": "switch",
            "address": "192.168.0.211",
            "prometheus_job": "icmp",
            "prometheus_target": "192.168.0.211",
            "room_id": infra["room_id"],
            "port_count": 8,
            "uplink_type": "device",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
        },
    )
    assert unplugged.status_code == 201
    unplugged_id = unplugged.json()["id"]

    monkeypatch.setattr(
        prometheus_client,
        "alerts",
        lambda: [
            AlertRead(
                name="Perangkat tidak terhubung ke sumber jaringan",
                alert_code="PerangkatTidakTerhubung",
                severity="warning",
                state="firing",
                instance="192.168.0.211",
                summary="Switch Gudang belum terhubung ke sumber jaringan",
                device_id=unplugged_id,
            ),
            AlertRead(
                name="Service Windows berhenti",
                alert_code="ServiceWindowsBerhenti",
                severity="warning",
                state="firing",
                instance="192.168.0.50:9182",
                summary="Service Windows Spooler pada 192.168.0.50:9182 berhenti",
            ),
            AlertRead(
                name="Penggunaan CPU tinggi",
                alert_code="PenggunaanCPUtinggi",
                severity="warning",
                state="firing",
                instance="192.168.0.50:9100",
                summary="CPU 192.168.0.50:9100 berada di atas 80%",
            ),
        ],
    )

    res = admin_client.get("/api/v1/monitoring/alerts")
    assert res.status_code == 200
    items = res.json()
    by_code = {item["alert_code"]: item for item in items}
    assert "ServiceWindowsBerhenti" in by_code, f"Got items: {items}"
    assert by_code["ServiceWindowsBerhenti"]["requires_human_validation"] is True
    assert by_code["PerangkatTidakTerhubung"]["requires_human_validation"] is True
    assert by_code["PenggunaanCPUtinggi"]["requires_human_validation"] is False

    # Alert objektif (CPU tinggi) ditolak dari alur validasi wajar
    reject = admin_client.post(
        "/api/v1/monitoring/alerts/validate",
        json={
            "alert_code": "PenggunaanCPUtinggi",
            "instance": "192.168.0.50:9100",
            "action": "mark_normal",
            "reason": "Coba abaikan CPU",
        },
    )
    assert reject.status_code == 422

    # Validasi wajar untuk ServiceWindowsBerhenti
    val_win = admin_client.post(
        "/api/v1/monitoring/alerts/validate",
        json={
            "alert_code": "ServiceWindowsBerhenti",
            "instance": "192.168.0.50:9182",
            "summary": "Service Windows Spooler pada 192.168.0.50:9182 berhenti",
            "action": "mark_normal",
            "reason": "Spooler sengaja dimatikan",
        },
    )
    assert val_win.status_code == 201
    win_validation_id = val_win.json()["id"]

    # Validasi PerangkatTidakTerhubung dengan aksi move_to_stock
    val_unplugged = admin_client.post(
        "/api/v1/monitoring/alerts/validate",
        json={
            "alert_code": "PerangkatTidakTerhubung",
            "instance": "192.168.0.211",
            "device_id": unplugged_id,
            "action": "move_to_stock",
            "reason": "Dipindah ke gudang stok",
        },
    )
    assert val_unplugged.status_code == 201

    after = admin_client.get("/api/v1/monitoring/alerts").json()
    assert [item["alert_code"] for item in after] == ["PenggunaanCPUtinggi"]

    # Cabut validasi ServiceWindowsBerhenti -> muncul kembali
    revoke = admin_client.delete(f"/api/v1/monitoring/alerts/validations/{win_validation_id}")
    assert revoke.status_code == 204
    restored = admin_client.get("/api/v1/monitoring/alerts").json()
    assert {item["alert_code"] for item in restored} == {
        "ServiceWindowsBerhenti",
        "PenggunaanCPUtinggi",
    }


def test_viewer_alerts_are_humanized_without_ip_or_path_leaks_and_keep_validation(
    admin_client, monkeypatch
):
    infra = seed_test_host(admin_client)
    created_web = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "vm-simpeg-internal",
            "address": "192.168.0.55",
            "prometheus_target": "192.168.0.55:9100",
            "web_name": "SIMPEG BTP",
            "web_url": "https://simpeg.btp.test",
            "parent_device_id": infra["host_id"],
        },
    )
    assert created_web.status_code == 201
    web_id = created_web.json()["id"]

    raw_alerts = [
        AlertRead(
            name="Target tidak terjangkau",
            alert_code="TargetTidakTerjangkau",
            severity="critical",
            state="firing",
            instance="192.168.0.55:9100",
            summary="192.168.0.55:9100 tidak dapat dijangkau",
            device_id=web_id,
        ),
        AlertRead(
            name="Ruang disk menipis",
            alert_code="RuangDiskMenipis",
            severity="warning",
            state="firing",
            instance="192.168.0.55:9100",
            summary="Sisa disk vm-simpeg-internal /var/lib/postgresql kurang dari 15%",
            device_id=web_id,
        ),
        AlertRead(
            name="Service Windows berhenti",
            alert_code="ServiceWindowsBerhenti",
            severity="warning",
            state="firing",
            instance="192.168.0.55:9100",
            summary="Service Windows Spooler pada 192.168.0.55:9100 berhenti",
            device_id=web_id,
        ),
    ]
    monkeypatch.setattr(prometheus_client, "alerts", lambda: raw_alerts)

    # Admin memvalidasi ServiceWindowsBerhenti menggunakan summary asli
    val = admin_client.post(
        "/api/v1/monitoring/alerts/validate",
        json={
            "alert_code": "ServiceWindowsBerhenti",
            "instance": "192.168.0.55:9100",
            "device_id": web_id,
            "summary": "Service Windows Spooler pada 192.168.0.55:9100 berhenti",
            "action": "mark_normal",
            "reason": "Disengaja",
        },
    )
    assert val.status_code == 201

    # Admin tetap melihat instance & summary teknis
    admin_res = admin_client.get("/api/v1/monitoring/alerts")
    assert admin_res.status_code == 200
    admin_items = {item["alert_code"]: item for item in admin_res.json()}
    assert set(admin_items) == {"TargetTidakTerjangkau", "RuangDiskMenipis"}
    assert admin_items["TargetTidakTerjangkau"]["instance"] == "192.168.0.55:9100"

    # Viewer melihat bahasa awam, istilah Mesin Virtual (VM), bebas IP/path,
    # dan validasi admin tetap berlaku menyembunyikan ServiceWindowsBerhenti.
    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200
    viewer_res = admin_client.get("/api/v1/monitoring/alerts")
    assert viewer_res.status_code == 200
    viewer_items = {item["alert_code"]: item for item in viewer_res.json()}
    assert set(viewer_items) == {"TargetTidakTerjangkau", "RuangDiskMenipis"}

    target_alert = viewer_items["TargetTidakTerjangkau"]
    assert "Mesin Virtual (VM)" in target_alert["name"]
    assert "192.168.0.55" not in target_alert["summary"]
    assert ":9100" not in target_alert["summary"]
    assert "SIMPEG BTP" in target_alert["summary"]

    disk_alert = viewer_items["RuangDiskMenipis"]
    assert "/var/lib/postgresql" not in disk_alert["summary"]
    assert "mesin virtual (VM)" in disk_alert["summary"]
    assert "SIMPEG BTP" in disk_alert["summary"]
    assert disk_alert["name"] == "Ruang penyimpanan server layanan mulai menipis"


def test_viewer_summary_returns_sanitized_internet_health(admin_client, monkeypatch):
    from schemas.monitoring import InternetHealth

    infra = seed_test_host(admin_client)
    assert (
        admin_client.patch(
            f"/api/v1/devices/{infra['router_id']}",
            json={"network_role": "gateway"},
        ).status_code
        == 200
    )
    monkeypatch.setattr(prometheus_client, "summary", fake_summary)
    monkeypatch.setattr(
        prometheus_client,
        "internet_health",
        lambda _gateways, checked_at: InternetHealth(
            status="critical",
            cause="isp_upstream",
            summary="Gateway MikroTik 192.168.0.1 aktif, tetapi target internet gagal.",
            gateway_device_id=infra["router_id"],
            gateway_reachable=True,
            wan_oper_up=True,
            internet_ip_reachable=False,
            dns_reachable=False,
            https_reachable=False,
            checked_at=checked_at,
        ),
    )

    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200

    res = admin_client.get("/api/v1/monitoring/summary")
    assert res.status_code == 200
    inet = res.json()["internet_health"]
    assert inet is not None
    assert inet["status"] == "critical"
    assert inet["cause"] == "isp_upstream"
    assert inet["gateway_device_id"] is None
    assert "MikroTik" not in inet["summary"]
    assert "192.168.0.1" not in inet["summary"]
    assert "penyedia layanan (ISP)" in inet["summary"]


def test_viewer_summary_sanitizes_prometheus_unavailable_message(admin_client, monkeypatch):
    def unavailable_summary(devices):
        return MonitoringSummary(
            available=False,
            checked_at=datetime.now(UTC),
            total_devices=len(devices),
            online_devices=0,
            offline_devices=0,
            unknown_devices=len(devices),
            firing_alerts=0,
            devices=[DeviceMetric(device_id=d.id, status="unknown") for d in devices],
            message="Prometheus belum dapat dihubungi: [Errno 111] Connection refused",
        )

    monkeypatch.setattr(prometheus_client, "summary", unavailable_summary)
    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200

    res = admin_client.get("/api/v1/monitoring/summary")
    assert res.status_code == 200
    msg = res.json()["message"]
    assert "Prometheus" not in msg
    assert "Errno 111" not in msg
    assert "pemantauan" in msg.lower()


def test_tcp_probe_humanizes_connection_refused(monkeypatch):
    from services import probes

    def fail_connect(*_args, **_kwargs):
        raise ConnectionRefusedError(111, "Connection refused")

    monkeypatch.setattr(probes.socket, "create_connection", fail_connect)
    result = probes.tcp_probe("192.168.1.50", 80)
    assert result.reachable is False
    assert "aktif di jaringan" in result.reason
    assert "port layanan 80 tertutup" in result.reason
    assert "Errno 111" not in result.reason


