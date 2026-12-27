import httpx
from test_devices import DEVICE

from services.prometheus import prometheus_client
from services.telemetry import (
    build_aligned_panel,
    clear_telemetry_cache,
    resolve_time_window,
)
from services.telemetry_queries import PanelQuerySpec, QueryTargetSpec, build_category_specs
from tests.conftest import seed_test_host


def test_resolve_time_window_bounds_point_count_and_supports_delta():
    for preset in ("15m", "1h", "6h", "24h", "7d", "30d"):
        start, end, step, rate_window = resolve_time_window(preset, now_unix=1_700_000_000)
        assert step >= 15
        assert end > start
        assert (end - start) // step <= 360
        assert rate_window.endswith(("s", "m", "h"))

    delta_start, delta_end, delta_step, _ = resolve_time_window(
        "15m", since_unix=1_699_999_940, now_unix=1_700_000_000
    )
    assert delta_step == 15
    assert delta_end - delta_start <= 90


def test_build_aligned_panel_inserts_null_gaps_and_drops_non_finite():
    spec = PanelQuerySpec(
        panel_id="cpu",
        title="CPU",
        subtitle="Test",
        unit="percent",
        min_value=0.0,
        max_value=100.0,
        targets=(QueryTargetSpec("up"),),
    )
    raw = [
        (
            "",
            [
                {
                    "metric": {"instance": "10.0.0.10:9100", "device_name": "Web 01"},
                    "values": [[1000, "20"], [1015, "NaN"], [1030, "40"]],
                },
                {
                    "metric": {"instance": "10.0.0.11:9100", "device_name": "DB 01"},
                    "values": [[1000, "10"], [1015, "30"], [1030, "+Inf"]],
                },
            ],
        )
    ]

    panel = build_aligned_panel(spec, raw, {})

    assert panel.timestamps == [1000, 1015, 1030]
    assert len(panel.series) == 2
    assert panel.series[0].values == [20.0, None, 40.0]
    assert panel.series[0].last == 40.0
    assert panel.series[0].mean == 30.0
    assert panel.series[0].max == 40.0
    assert panel.series[1].values == [10.0, 30.0, None]


def test_telemetry_endpoint_requires_session(client):
    response = client.get("/api/v1/monitoring/telemetry")
    assert response.status_code == 401


def test_telemetry_endpoint_returns_aligned_overview_and_network_top_n(admin_client, monkeypatch):
    clear_telemetry_cache()
    infra = seed_test_host(admin_client)
    created = admin_client.post(
        "/api/v1/devices", json={**DEVICE, "parent_device_id": infra["host_id"]}
    )
    assert created.status_code == 201
    device_id = created.json()["id"]

    def fake_query_range(expression, start, end, step):
        if "node_cpu_seconds_total" in expression:
            return [
                {
                    "metric": {
                        "instance": DEVICE["prometheus_target"],
                        "device_name": DEVICE["name"],
                    },
                    "values": [[start, "25.5"], [start + step, "35.5"]],
                }
            ]
        return []

    monkeypatch.setattr(prometheus_client, "query_range", fake_query_range)
    monkeypatch.setattr(prometheus_client, "query", lambda _expr: [])

    res = admin_client.get("/api/v1/monitoring/telemetry?category=overview&range_key=15m")
    assert res.status_code == 200
    payload = res.json()
    assert payload["available"] is True
    assert payload["step_seconds"] == 15
    assert payload["panels"][0]["series"][0]["label"] == DEVICE["name"]
    assert payload["panels"][0]["series"][0]["last"] == 35.5

    dev_res = admin_client.get(f"/api/v1/monitoring/devices/{device_id}/telemetry?range_key=1h")
    assert dev_res.status_code == 200
    assert dev_res.json()["available"] is True


def test_telemetry_endpoint_degrades_gracefully_when_prometheus_down(admin_client, monkeypatch):
    clear_telemetry_cache()

    def broken_range(_expr, _start, _end, _step):
        raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(prometheus_client, "query_range", broken_range)

    res = admin_client.get("/api/v1/monitoring/telemetry?category=linux&range_key=6h")
    assert res.status_code == 200
    body = res.json()
    assert body["available"] is False
    assert body["panels"] == []
    assert "Prometheus belum dapat dihubungi" in body["message"]


def test_device_telemetry_returns_404_for_missing_device(admin_client):
    res = admin_client.get("/api/v1/monitoring/devices/99999/telemetry")
    assert res.status_code == 404


def test_service_cards_unified_storage_and_hypervisor_filter(admin_client, monkeypatch):
    clear_telemetry_cache()
    infra_esxi = seed_test_host(admin_client, hypervisor_host="esxi")
    infra_proxmox = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Server Proxmox Test",
            "kind": "hypervisor",
            "hypervisor_host": "proxmox",
            "address": "10.250.0.3",
            "prometheus_job": "node",
            "prometheus_target": "10.250.0.3:9100",
            "room_id": infra_esxi["room_id"],
            "uplink_type": "device",
            "uplink_device_id": infra_esxi["router_id"],
            "uplink_port_number": 2,
        },
    ).json()
    vm1 = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "vm-linux-01",
            "web_name": "SIMPEG",
            "web_url": "https://simpeg.kantor.go.id",
            "parent_device_id": infra_esxi["host_id"],
            "address": "10.10.0.11",
            "prometheus_target": "10.10.0.11:9100",
        },
    )
    assert vm1.status_code == 201
    vm2 = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "vm-win-01",
            "kind": "windows_server",
            "address": "10.10.0.12",
            "location": "Ruang Server",
            "prometheus_job": "windows",
            "prometheus_target": "10.10.0.12:9182",
            "web_name": "E-Arsip",
            "parent_device_id": infra_proxmox["id"],
        },
    )
    assert vm2.status_code == 201

    gib = 1024**3

    def fake_query(expression):
        if expression == "up":
            return [
                {"metric": {"instance": "10.10.0.11:9100"}, "value": [0, "1"]},
                {"metric": {"instance": "10.10.0.12:9182"}, "value": [0, "1"]},
            ]
        if expression == "probe_success":
            return [
                {"metric": {"instance": "https://simpeg.kantor.go.id"}, "value": [0, "1"]},
            ]
        if "probe_duration_seconds" in expression:
            return [
                {"metric": {"instance": "https://simpeg.kantor.go.id"}, "value": [0, "85.2"]},
            ]
        if "node_cpu_seconds_total" in expression:
            return [
                {"metric": {"instance": "10.10.0.11:9100"}, "value": [0, "92.0"]},
                {"metric": {"instance": "10.10.0.12:9182"}, "value": [0, "25.0"]},
            ]
        if "node_memory_MemAvailable_bytes" in expression:
            return [
                {"metric": {"instance": "10.10.0.11:9100"}, "value": [0, "55.0"]},
                {"metric": {"instance": "10.10.0.12:9182"}, "value": [0, "40.0"]},
            ]
        if (
            "node_filesystem_size_bytes" in expression
            and "node_filesystem_avail_bytes" in expression
        ):
            return [{"metric": {"instance": "10.10.0.11:9100"}, "value": [0, str(72 * gib)]}]
        if "node_filesystem_size_bytes" in expression and "sum by(instance)" in expression:
            return [{"metric": {"instance": "10.10.0.11:9100"}, "value": [0, str(80 * gib)]}]
        if (
            "windows_logical_disk_size_bytes" in expression
            and "windows_logical_disk_free_bytes" in expression
        ):
            return [{"metric": {"instance": "10.10.0.12:9182"}, "value": [0, str(50 * gib)]}]
        if "windows_logical_disk_size_bytes" in expression and "sum by(instance)" in expression:
            return [{"metric": {"instance": "10.10.0.12:9182"}, "value": [0, str(100 * gib)]}]
        return []

    monkeypatch.setattr(prometheus_client, "query_range", lambda *_args: [])
    monkeypatch.setattr(prometheus_client, "query", fake_query)

    res = admin_client.get("/api/v1/monitoring/telemetry?category=services&range_key=6h")
    assert res.status_code == 200
    cards = res.json()["services"]
    assert [c["service_name"] for c in cards] == ["SIMPEG", "E-Arsip"]
    assert cards[0]["load_level"] == "full"
    assert cards[0]["storage_used_percent"] == 90.0
    assert cards[0]["storage_used_gb"] == 72.0
    assert cards[0]["storage_total_gb"] == 80.0
    assert cards[0]["web_online"] is True
    assert cards[0]["web_latency_ms"] == 85.2
    assert cards[0]["os_kind"] == "linux_server"
    assert cards[0]["parent_device_id"] == infra_esxi["host_id"]
    assert cards[1]["load_level"] == "normal"
    assert cards[1]["storage_used_percent"] == 50.0
    assert cards[1]["storage_used_gb"] == 50.0
    assert cards[1]["storage_total_gb"] == 100.0
    assert cards[1]["os_kind"] == "windows_server"
    assert cards[1]["parent_device_id"] == infra_proxmox["id"]

    esxi_res = admin_client.get(
        f"/api/v1/monitoring/telemetry?category=services&range_key=6h&parent_device_id={infra_esxi['host_id']}"
    )
    assert esxi_res.status_code == 200
    assert [c["service_name"] for c in esxi_res.json()["services"]] == ["SIMPEG"]


def test_viewer_telemetry_blocks_admin_tabs_and_redacts_sensitive_fields(
    admin_client, monkeypatch
):
    clear_telemetry_cache()
    infra = seed_test_host(admin_client, hypervisor_host="esxi")
    admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "vm-secret-linux",
            "web_name": "SIMPEG",
            "web_url": "https://simpeg.kantor.go.id",
            "parent_device_id": infra["host_id"],
            "address": "10.10.0.11",
            "prometheus_target": "10.10.0.11:9100",
        },
    )
    sw = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Core",
            "kind": "switch",
            "address": "10.10.0.2",
            "location": "Rack 1",
            "prometheus_job": "snmp",
            "prometheus_target": "10.10.0.2",
            "room_id": infra["room_id"],
            "port_count": 8,
            "uplink_type": "device",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
        },
    )
    assert sw.status_code == 201
    switch_id = sw.json()["id"]

    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200

    assert admin_client.get("/api/v1/monitoring/telemetry?category=network").status_code == 403
    assert admin_client.get("/api/v1/monitoring/telemetry?category=linux").status_code == 403
    assert admin_client.get("/api/v1/monitoring/telemetry?category=windows").status_code == 403
    assert (
        admin_client.get(
            "/api/v1/monitoring/telemetry?category=services&hypervisor=esxi"
        ).status_code
        == 403
    )
    assert admin_client.get(f"/api/v1/monitoring/devices/{switch_id}/telemetry").status_code == 403

    monkeypatch.setattr(
        prometheus_client,
        "query_range",
        lambda expr, start, end, step: [
            {
                "metric": {"instance": "10.10.0.11:9100", "device_name": "vm-secret-linux"},
                "values": [[start, "40.0"]],
            }
        ]
        if "node_cpu_seconds_total" in expr
        else [],
    )
    monkeypatch.setattr(prometheus_client, "query", lambda _expr: [])

    res = admin_client.get("/api/v1/monitoring/telemetry?category=services&range_key=6h")
    assert res.status_code == 200
    raw_text = res.text
    for forbidden in ("linux_server", "windows_server", "esxi", "proxmox", "10.10.0.11"):
        assert forbidden not in raw_text
    payload = res.json()
    assert payload["services"][0]["service_name"] == "SIMPEG"
    assert payload["services"][0]["vm_name"] is None
    assert payload["services"][0]["os_kind"] is None
    assert payload["services"][0]["hypervisor_host"] is None
    assert payload["services"][0]["address"] is None
    assert payload["services"][0]["web_url"] == "https://simpeg.kantor.go.id"
    assert payload["services"][0]["partitions"] == []
    assert payload["panels"][0]["series"][0]["label"] == "SIMPEG"


def test_viewer_receives_local_ip_web_url_while_address_stays_redacted(
    admin_client, monkeypatch
):
    clear_telemetry_cache()
    infra = seed_test_host(admin_client, hypervisor_host="proxmox")
    admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "vm-intranet-secret",
            "web_name": "Intranet BTP",
            "web_url": "http://192.168.10.50:8080/app",
            "parent_device_id": infra["host_id"],
            "address": "10.20.30.40",
            "prometheus_target": "10.20.30.40:9100",
        },
    )

    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200

    dev_res = admin_client.get("/api/v1/devices")
    assert dev_res.status_code == 200
    assert dev_res.json()[0]["web_url"] == "http://192.168.10.50:8080/app"
    assert dev_res.json()[0]["address"] == ""
    assert dev_res.json()[0]["prometheus_target"] == ""

    monkeypatch.setattr(prometheus_client, "query_range", lambda *_args: [])
    monkeypatch.setattr(prometheus_client, "query", lambda _expr: [])
    tel_res = admin_client.get("/api/v1/monitoring/telemetry?category=services&range_key=6h")
    assert tel_res.status_code == 200
    card = tel_res.json()["services"][0]
    assert card["web_url"] == "http://192.168.10.50:8080/app"
    assert card["address"] is None
    assert "10.20.30.40" not in tel_res.text


def test_build_aligned_panel_per_device_limit_keeps_every_router_series():
    from models.device import Device

    spec = PanelQuerySpec(
        panel_id="network-snmp-traffic",
        title="Trafik SNMP per Port",
        subtitle="Top 2 per device",
        unit="Bps",
        min_value=0.0,
        max_value=None,
        targets=(QueryTargetSpec("rate(ifHCInOctets[2m])"),),
        max_series=2,
        per_device_limit=True,
    )
    r1 = Device(id=10, name="MikroTik-1", kind="router", address="192.168.0.1", prometheus_target="192.168.0.1")
    r2 = Device(id=20, name="MikroTik-2", kind="router", address="192.168.0.2", prometheus_target="192.168.0.2")
    device_map = {"192.168.0.1": r1, "192.168.0.2": r2}

    raw = [
        (
            "Masuk · ",
            [
                {
                    "metric": {"instance": "192.168.0.1", "ifName": "ether1"},
                    "values": [[1000, "900"], [1015, "950"]],
                },
                {
                    "metric": {"instance": "192.168.0.1", "ifName": "ether2"},
                    "values": [[1000, "800"], [1015, "850"]],
                },
                {
                    "metric": {"instance": "192.168.0.1", "ifName": "ether3"},
                    "values": [[1000, "700"], [1015, "750"]],
                },
                {
                    "metric": {"instance": "192.168.0.2", "ifName": "ether1"},
                    "values": [[1000, "50"], [1015, "60"]],
                },
            ],
        )
    ]

    panel = build_aligned_panel(spec, raw, device_map)

    device_ids = [s.device_id for s in panel.series]
    assert device_ids.count(10) == 2
    assert device_ids.count(20) == 1
    assert [s.label for s in panel.series if s.device_id == 10] == [
        "Masuk · MikroTik-1 ether1",
        "Masuk · MikroTik-1 ether2",
    ]
    assert [s.label for s in panel.series if s.device_id == 20] == [
        "Masuk · MikroTik-2 ether1",
    ]


def test_network_specs_interface_modes():
    all_specs = {
        spec.panel_id: spec
        for spec in build_category_specs("network", "2m", None, None, is_admin=True)
    }
    assert all_specs["network-snmp-traffic"].subtitle == "Semua interface aktif"
    assert all_specs["network-snmp-traffic"].max_series is None
    assert "network-gateway-wan" not in all_specs
    assert all_specs["network-snmp-errors"].max_series is None
    assert 'ifName=' not in all_specs["network-snmp-traffic"].targets[0].expr

    top6_specs = {
        spec.panel_id: spec
        for spec in build_category_specs("network", "2m", None, "__top6__", is_admin=True)
    }
    assert top6_specs["network-snmp-traffic"].subtitle == "Top 6 interface tersibuk"
    assert top6_specs["network-snmp-traffic"].max_series == 12
    assert "network-gateway-wan" not in top6_specs
    assert top6_specs["network-snmp-errors"].max_series == 8
    assert 'ifName=' not in top6_specs["network-snmp-traffic"].targets[0].expr

    focused_specs = {
        spec.panel_id: spec
        for spec in build_category_specs("network", "2m", None, "ether1-ISP", is_admin=True)
    }
    assert focused_specs["network-snmp-traffic"].subtitle == "Fokus interface ether1-ISP"
    assert focused_specs["network-snmp-traffic"].max_series is None
    assert 'ifName="ether1-ISP"' in focused_specs["network-snmp-traffic"].targets[0].expr
