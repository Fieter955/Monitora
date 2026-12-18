import subprocess
import sys
from pathlib import Path

import httpx
import pytest
from sqlalchemy import select

from core.security import decrypt_credentials, encrypt_credentials
from db.session import SessionLocal
from models.device import Device
from models.network import DeviceObservation, PortExpectation, PortExpectationMode
from services.librenms import LibreNMSClient, LibreNMSUnavailable
from services.network_sync import device_health, sync_all, sync_network_device
from services.probes import ProbeResult


def test_viewer_cannot_update_map_layout(viewer_client):
    response = viewer_client.put(
        "/api/v1/locations/1/layout",
        json={"elements": []},
    )
    assert response.status_code == 403


def test_location_hierarchy_and_map_layout_validation(admin_client):
    site = admin_client.post("/api/v1/locations", json={"name": "Kampus", "kind": "site"})
    assert site.status_code == 201
    building = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung A", "kind": "building", "parent_id": site.json()["id"]},
    )
    assert building.status_code == 201
    invalid_room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Salah", "kind": "room", "parent_id": site.json()["id"]},
    )
    assert invalid_room.status_code == 422
    floor = admin_client.post(
        "/api/v1/locations",
        json={
            "name": "Lantai 1",
            "kind": "floor",
            "parent_id": building.json()["id"],
        },
    )
    assert floor.status_code == 201
    room = admin_client.post(
        "/api/v1/locations",
        json={
            "name": "Ruang Server",
            "kind": "room",
            "parent_id": floor.json()["id"],
        },
    )
    assert room.status_code == 201

    invalid_bounds = admin_client.put(
        f"/api/v1/locations/{floor.json()['id']}/layout",
        json={
            "elements": [
                {
                    "id": "r1",
                    "kind": "room",
                    "label": "Ruang Server",
                    "x": 80,
                    "y": 10,
                    "width": 30,
                    "height": 20,
                }
            ]
        },
    )
    assert invalid_bounds.status_code == 422

    invalid_kind = admin_client.put(
        f"/api/v1/locations/{floor.json()['id']}/layout",
        json={
            "elements": [
                {
                    "id": "b1",
                    "kind": "building",
                    "label": "Gedung A",
                    "x": 10,
                    "y": 10,
                    "width": 30,
                    "height": 20,
                }
            ]
        },
    )
    assert invalid_kind.status_code == 422

    floor_layout = admin_client.put(
        f"/api/v1/locations/{floor.json()['id']}/layout",
        json={
            "canvas_width": 1600,
            "canvas_height": 1000,
            "grid_size": 2,
            "elements": [
                {
                    "id": "room-1",
                    "kind": "room",
                    "label": "Ruang Server",
                    "category": "server",
                    "shape": "rect",
                    "location_id": room.json()["id"],
                    "x": 10,
                    "y": 10,
                    "width": 40,
                    "height": 40,
                    "rotation": 0,
                },
                {
                    "id": "stairs-1",
                    "kind": "stairs",
                    "label": "Tangga Utama",
                    "x": 54,
                    "y": 10,
                    "width": 12,
                    "height": 16,
                    "rotation": 90,
                },
            ],
        },
    )
    assert floor_layout.status_code == 200
    assert len(floor_layout.json()["elements"]) == 2

    site_layout = admin_client.put(
        f"/api/v1/locations/{site.json()['id']}/layout",
        json={
            "elements": [
                {
                    "id": "bld-1",
                    "kind": "building",
                    "label": "Gedung A",
                    "shape": "l_top_right",
                    "location_id": building.json()["id"],
                    "x": 20,
                    "y": 30,
                    "width": 40,
                    "height": 30,
                    "rotation": 0,
                },
                {
                    "id": "road-1",
                    "kind": "road",
                    "label": "Jalan Masuk",
                    "x": 5,
                    "y": 70,
                    "width": 90,
                    "height": 10,
                    "rotation": 0,
                },
            ]
        },
    )
    assert site_layout.status_code == 200
    all_layouts = admin_client.get("/api/v1/locations/layouts")
    assert all_layouts.status_code == 200
    assert len(all_layouts.json()) == 2

    locations = admin_client.get("/api/v1/locations").json()
    synced_building = next(item for item in locations if item["id"] == building.json()["id"])
    assert synced_building["map_x"] == 40.0
    assert synced_building["map_y"] == 45.0

    invalid_target = admin_client.put(
        f"/api/v1/locations/{building.json()['id']}/layout",
        json={"elements": []},
    )
    assert invalid_target.status_code == 422

    deleted_layout = admin_client.delete(f"/api/v1/locations/{floor.json()['id']}/layout")
    assert deleted_layout.status_code == 204


def test_credentials_are_encrypted_and_authenticated():
    encrypted = encrypt_credentials({"community": "rahasia", "username": "monitor"})

    assert "rahasia" not in encrypted
    assert decrypt_credentials(encrypted) == {
        "community": "rahasia",
        "username": "monitor",
    }


class FakeLibreNMS:
    configured = True

    def add_device(self, hostname, display_name, location, credentials):
        assert hostname == "10.20.0.2"
        return 72

    def get_device(self, device_id):
        assert device_id == 72
        return {
            "status": 1,
            "snmp_disable": 0,
            "os": "ios",
            "hardware": "Switch Uji",
            "serial": "ABC123",
        }

    def get_ports(self, device_id):
        return [
            {
                "port_id": 901,
                "ifIndex": 1,
                "ifName": "Gi0/1",
                "ifDescr": "GigabitEthernet0/1",
                "ifAlias": "Kamera depan",
                "ifAdminStatus": "up",
                "ifOperStatus": "down",
                "ifSpeed": 1_000_000_000,
                "ifInOctets_rate": 0,
                "ifOutOctets_rate": 0,
            },
            {
                "port_id": 902,
                "ifIndex": 2,
                "ifName": "Gi0/2",
                "ifAdminStatus": "up",
                "ifOperStatus": "up",
                "ifSpeed": 1_000_000_000,
                "ifInOctets_rate": 12_500_000,
                "ifOutOctets_rate": 2_000_000,
            },
        ]


class OfflineLibreNMS(FakeLibreNMS):
    def get_device(self, device_id):
        result = super().get_device(device_id)
        result["status"] = 0
        return result


def test_port_expectations_require_two_consecutive_mismatches():
    with SessionLocal() as db:
        device = Device(
            name="Switch Uji",
            kind="switch",
            address="10.20.0.2",
            location="Ruang Server",
            prometheus_job="snmp",
            prometheus_target="10.20.0.2",
        )
        db.add(device)
        db.commit()
        db.refresh(device)

        ports = sync_network_device(device, db, FakeLibreNMS())
        db.flush()
        db.add_all(
            [
                PortExpectation(
                    port_id=ports[0].id,
                    mode=PortExpectationMode.REQUIRED.value,
                    label="CCTV depan",
                ),
                PortExpectation(
                    port_id=ports[1].id,
                    mode=PortExpectationMode.SPARE.value,
                ),
            ]
        )
        db.commit()

        sync_network_device(device, db, FakeLibreNMS())
        db.commit()
        first = device_health(device, db)
        assert {item.condition for item in first.ports} >= {"normal_empty", "healthy"}

        sync_network_device(device, db, FakeLibreNMS())
        db.commit()
        second = device_health(device, db)
        assert {issue.code for issue in second.issues} >= {
            "required_port_down",
            "unexpected_port_active",
        }
        active_port = next(item for item in second.ports if item.name == "Gi0/2")
        assert active_port.utilization_percent == 10.0


def test_archived_device_is_hidden_from_inventory(admin_client):
    site = admin_client.post(
        "/api/v1/locations", json={"name": "Kampus Uji", "kind": "site"}
    ).json()
    building = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Uji", "kind": "building", "parent_id": site["id"]},
    ).json()
    floor = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building["id"]},
    ).json()
    room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Server", "kind": "room", "parent_id": floor["id"]},
    ).json()
    payload = {
        "name": "Router Arsip",
        "kind": "router",
        "address": "10.10.10.10",
        "prometheus_job": "snmp",
        "prometheus_target": "10.10.10.10",
        "room_id": room["id"],
        "port_count": 8,
        "uplink_type": "isp",
    }
    created = admin_client.post("/api/v1/devices", json=payload)
    assert created.status_code == 201
    assert admin_client.delete(f"/api/v1/devices/{created.json()['id']}").status_code == 204
    assert admin_client.get("/api/v1/devices").json() == []

    with SessionLocal() as db:
        stored = db.scalar(select(Device).where(Device.name == "Router Arsip"))
        assert stored is not None
        assert stored.archived_at is not None


def test_prometheus_internal_metrics_expose_port_issue(admin_client):
    response = admin_client.get("/internal/prometheus/network-metrics")

    assert response.status_code == 200
    assert "pantau_device_issue" in response.text


def test_icmp_discovery_exposes_lan_devices_but_not_unmanaged_hub(admin_client):
    from bootstrap import seed_demo_network

    with SessionLocal() as db:
        seed_demo_network(db)
        db.commit()

    response = admin_client.get("/internal/prometheus/discovery/icmp")

    assert response.status_code == 200
    targets = response.json()
    assert {item["targets"][0] for item in targets} == {
        "192.168.1.1",
        "192.168.1.2",
        "192.168.1.20",
    }
    assert all(item["targets"][0] != "not-monitored" for item in targets)


def test_network_devices_are_discovered_only_by_their_selected_job(admin_client):
    site = admin_client.post(
        "/api/v1/locations", json={"name": "Kampus Uji", "kind": "site"}
    ).json()
    building = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Uji", "kind": "building", "parent_id": site["id"]},
    ).json()
    floor = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building["id"]},
    ).json()
    room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Server", "kind": "room", "parent_id": floor["id"]},
    ).json()
    r1 = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Router ICMP",
            "kind": "router",
            "address": "10.30.0.1",
            "prometheus_job": "icmp",
            "prometheus_target": "10.30.0.1",
            "room_id": room["id"],
            "port_count": 8,
            "uplink_type": "isp",
        },
    )
    assert r1.status_code == 201
    r1_id = r1.json()["id"]
    for idx, (name, kind, job, target) in enumerate(
        (
            ("Switch ICMP", "switch", "icmp", "10.30.0.2"),
            ("Router SNMP", "router", "snmp", "10.30.0.3"),
        ),
        start=1,
    ):
        response = admin_client.post(
            "/api/v1/devices",
            json={
                "name": name,
                "kind": kind,
                "address": target,
                "prometheus_job": job,
                "prometheus_target": target,
                "room_id": room["id"],
                "port_count": 8,
                "uplink_type": "device",
                "uplink_device_id": r1_id,
                "uplink_port_number": idx,
            },
        )
        assert response.status_code == 201

    icmp_targets = {
        item["targets"][0]
        for item in admin_client.get("/internal/prometheus/discovery/icmp").json()
    }
    snmp_targets = {
        item["targets"][0]
        for item in admin_client.get("/internal/prometheus/discovery/snmp").json()
    }
    assert icmp_targets == {"10.30.0.1", "10.30.0.2"}
    assert snmp_targets == {"10.30.0.3"}


def test_icmp_router_discovery_skips_librenms(admin_client):
    site = admin_client.post(
        "/api/v1/locations", json={"name": "Kampus Uji", "kind": "site"}
    ).json()
    admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Uji", "kind": "building", "parent_id": site["id"]},
    )
    created = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Router Tanpa SNMP",
            "kind": "router",
            "address": "10.40.0.1",
            "prometheus_job": "icmp",
            "prometheus_target": "10.40.0.1",
            "port_count": 4,
            "uplink_type": "isp",
        },
    )
    device_id = created.json()["id"]

    discovered = admin_client.post(f"/api/v1/devices/{device_id}/discover")

    assert discovered.status_code == 200
    assert discovered.json()["state"] == "ready"
    assert discovered.json()["capabilities"] == ["icmp"]
    assert discovered.json()["ports"] == []


def test_icmp_connection_test_uses_blackbox_probe(admin_client, monkeypatch):
    monkeypatch.setattr(
        "services.network.icmp_probe",
        lambda address: ProbeResult(True, "online", "Ping ICMP berhasil", 1.25),
    )

    response = admin_client.post(
        "/api/v1/devices/test-connection",
        json={
            "address": "10.40.0.1",
            "kind": "router",
            "prometheus_job": "icmp",
        },
    )

    assert response.status_code == 200
    assert response.json()["reachable"] is True
    assert response.json()["capabilities"] == ["icmp"]


def test_exporter_connection_test_probes_exporter_port(admin_client, monkeypatch):
    calls: list[tuple[str, int]] = []

    def fake_exporter_probe(target: str, default_port: int):
        calls.append((target, default_port))
        return ProbeResult(True, "online", f"Agent exporter aktif di {target}:{default_port}", 2.5)

    monkeypatch.setattr("services.network.exporter_probe", fake_exporter_probe)

    linux_res = admin_client.post(
        "/api/v1/devices/test-connection",
        json={
            "address": "192.168.0.50",
            "kind": "linux_server",
            "prometheus_job": "node",
            "prometheus_target": "192.168.0.50:9100",
        },
    )
    assert linux_res.status_code == 200
    assert linux_res.json()["reachable"] is True
    assert linux_res.json()["capabilities"] == ["exporter"]

    windows_res = admin_client.post(
        "/api/v1/devices/test-connection",
        json={
            "address": "192.168.0.60",
            "kind": "windows_server",
            "prometheus_job": "windows",
        },
    )
    assert windows_res.status_code == 200
    assert windows_res.json()["reachable"] is True
    assert windows_res.json()["capabilities"] == ["exporter"]
    assert calls == [("192.168.0.50:9100", 9100), ("192.168.0.60", 9182)]


def test_sync_all_does_not_send_icmp_router_to_librenms():
    class UnconfiguredLibreNMS:
        configured = False

        def add_device(self, *args, **kwargs):
            raise AssertionError("ICMP-only device must not be sent to LibreNMS")

    with SessionLocal() as db:
        device = Device(
            name="Router ICMP",
            kind="router",
            address="10.50.0.1",
            prometheus_job="icmp",
            prometheus_target="10.50.0.1",
        )
        db.add(device)
        db.flush()
        db.add(
            DeviceObservation(
                device_id=device.id,
                source="librenms",
                status="unknown",
                reason="Token API LibreNMS belum dikonfigurasi",
            )
        )
        db.commit()

        sync_all(db, UnconfiguredLibreNMS())
        db.refresh(device)

        assert device.monitoring_level == "basic"
        assert device.capabilities == {"icmp": True}
        assert device_health(device, db).issues == []
        assert db.scalar(
            select(DeviceObservation).where(DeviceObservation.device_id == device.id)
        ) is None


def test_network_device_down_is_critical():
    with SessionLocal() as db:
        device = Device(
            name="Switch Offline",
            kind="switch",
            address="10.20.0.2",
            location="Ruang Server",
            prometheus_job="snmp",
            prometheus_target="10.20.0.2",
        )
        db.add(device)
        db.commit()
        db.refresh(device)

        sync_network_device(device, db, OfflineLibreNMS())
        db.commit()
        health = device_health(device, db)

        assert health.status == "critical"
        assert "network_device_down" in {issue.code for issue in health.issues}


def test_rtsp_url_rejects_embedded_credentials(admin_client):
    response = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Kamera Depan",
            "kind": "cctv",
            "address": "10.30.0.5",
            "prometheus_job": "cctv",
            "prometheus_target": "10.30.0.5",
            "stream_url": "rtsp://admin:secret@10.30.0.5/live",
        },
    )

    assert response.status_code == 422


def test_librenms_get_ports_uses_valid_columns():
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["path"] = request.url.path
        captured["columns"] = request.url.params.get("columns", "")
        return httpx.Response(
            200,
            json={"status": "ok", "ports": [{"port_id": 1, "ifName": "eth0"}]},
        )

    client = LibreNMSClient(base_url="http://librenms.test", api_token="test-token")
    client._client = httpx.Client(transport=httpx.MockTransport(handler))

    ports = client.get_ports(1)

    assert ports == [{"port_id": 1, "ifName": "eth0"}]
    assert captured["path"] == "/api/v0/devices/1/ports"
    columns = str(captured["columns"]).split(",")
    assert columns == [
        "port_id",
        "device_id",
        "ifIndex",
        "ifName",
        "ifDescr",
        "ifAlias",
        "ifAdminStatus",
        "ifOperStatus",
        "ifSpeed",
        "ifPhysAddress",
        "ifInOctets_rate",
        "ifOutOctets_rate",
        "ifInErrors_delta",
        "ifOutErrors_delta",
    ]
    assert "ifHighSpeed" not in columns
    assert "ifInDiscards_delta" not in columns
    assert "ifOutDiscards_delta" not in columns


def test_librenms_request_surfaces_error_message():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400,
            json={"status": "error", "message": "Invalid columns: ifHighSpeed"},
        )

    client = LibreNMSClient(base_url="http://librenms.test", api_token="test-token")
    client._client = httpx.Client(transport=httpx.MockTransport(handler))

    with pytest.raises(LibreNMSUnavailable) as exc_info:
        client.get_ports(1)

    message = str(exc_info.value)
    assert "HTTP 400" in message
    assert "Invalid columns: ifHighSpeed" in message


def test_librenms_add_device_reuses_existing_device_id():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.path == "/api/v0/devices/12.12.12.2":
            return httpx.Response(200, json={"status": "ok", "devices": [{"device_id": 1}]})
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    client = LibreNMSClient(base_url="http://librenms.test", api_token="test-token")
    client._client = httpx.Client(transport=httpx.MockTransport(handler))

    device_id = client.add_device(
        "12.12.12.2",
        "Mikrotik Staff",
        "Ruang Server",
        {"kind": "snmp_v2c", "community": "mikrotik_monitora"},
    )
    assert device_id == 1


def test_network_worker_import_registers_foreign_key_tables():
    backend_dir = Path(__file__).resolve().parents[1]
    script = (
        "import network_worker; "
        "from db.base import Base; "
        "tables = {t.name for t in Base.metadata.sorted_tables}; "
        "assert {'devices', 'locations', 'credential_profiles'} <= tables, tables"
    )
    subprocess.run(
        [sys.executable, "-c", script],
        cwd=backend_dir,
        check=True,
    )


def test_count_physical_ports_filters_mikrotik_virtual_interfaces():
    from models.network import NetworkPort
    from services.network import count_physical_ports

    ports = [
        NetworkPort(device_id=1, source_port_id=1, name="ether1"),
        NetworkPort(device_id=1, source_port_id=2, name="ether2"),
        NetworkPort(device_id=1, source_port_id=3, name="sfp-sfpplus1"),
        NetworkPort(device_id=1, source_port_id=4, name="bridge"),
        NetworkPort(device_id=1, source_port_id=5, name="vlan10"),
        NetworkPort(device_id=1, source_port_id=6, name="ether1.100"),
        NetworkPort(device_id=1, source_port_id=7, name="wlan1"),
    ]
    assert count_physical_ports(ports) == 3
    assert count_physical_ports([]) is None


def test_discover_snmp_network_refreshes_stock_device_after_librenms_discover(monkeypatch):
    from db.session import SessionLocal
    from models.device import Device, DeviceKind
    from models.network import NetworkPort
    from services import network as network_svc

    with SessionLocal() as db:
        device = Device(
            name="Mikrotik Stok",
            kind=DeviceKind.ROUTER.value,
            model_name="RB-Manual",
            address="10.10.10.2",
            prometheus_job="snmp",
            prometheus_target="10.10.10.2",
            is_active=False,
            room_id=None,
            port_count=4,
            librenms_device_id=42,
        )
        db.add(device)
        db.commit()
        db.refresh(device)

        sync_calls = 0
        discover_calls: list[int] = []

        def fake_sync(target_device: Device, session):
            nonlocal sync_calls
            sync_calls += 1
            if sync_calls == 1:
                target_device.capabilities = {"snmp": True}
                return []
            target_device.capabilities = {"snmp": True, "hardware": "RB4011iGS+"}
            created_ports = [
                NetworkPort(device_id=target_device.id, source_port_id=i, name=f"ether{i}")
                for i in range(1, 11)
            ]
            session.add_all(created_ports)
            session.flush()
            return created_ports

        monkeypatch.setattr(network_svc, "librenms_enabled", lambda: True)
        monkeypatch.setattr(network_svc, "sync_network_device", fake_sync)
        monkeypatch.setattr(
            network_svc.librenms_client,
            "discover_device",
            lambda device_id: discover_calls.append(device_id),
        )

        result = network_svc.discover_snmp_network(device, db)
        assert sync_calls == 2
        assert discover_calls == [42]
        assert result.detected_model == "RB4011iGS+"
        assert result.detected_port_count == 10
