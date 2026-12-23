from tests.conftest import seed_test_host

DEVICE = {
    "name": "Server Aplikasi",
    "kind": "linux_server",
    "address": "10.10.0.12",
    "location": "Ruang Server",
    "prometheus_job": "node",
    "prometheus_target": "10.10.0.12:9100",
    "notes": "Server layanan internal",
    "is_active": True,
}



def test_admin_can_create_update_and_delete_device(admin_client):
    infra = seed_test_host(admin_client)
    created = admin_client.post(
        "/api/v1/devices", json={**DEVICE, "parent_device_id": infra["host_id"]}
    )
    assert created.status_code == 201
    device_id = created.json()["id"]

    updated = admin_client.patch(
        f"/api/v1/devices/{device_id}",
        json={"location": "Ruang Server Utama"},
    )
    assert updated.status_code == 200
    assert updated.json()["location"] == "Ruang Server Utama"

    deleted = admin_client.delete(f"/api/v1/devices/{device_id}")
    assert deleted.status_code == 204
    assert admin_client.get(f"/api/v1/devices/{device_id}").status_code == 404
    remaining_ids = {d["id"] for d in admin_client.get("/api/v1/devices").json()}
    assert device_id not in remaining_ids


def test_viewer_cannot_change_inventory(viewer_client):
    response = viewer_client.post("/api/v1/devices", json=DEVICE)
    assert response.status_code == 403


def test_duplicate_device_name_is_allowed(admin_client):
    infra = seed_test_host(admin_client)
    payload = {**DEVICE, "parent_device_id": infra["host_id"]}
    first = admin_client.post("/api/v1/devices", json=payload)
    assert first.status_code == 201
    second = admin_client.post(
        "/api/v1/devices",
        json={**payload, "address": "10.10.0.13", "prometheus_target": "10.10.0.13:9100"},
    )
    assert second.status_code == 201
    assert first.json()["id"] != second.json()["id"]
    assert first.json()["name"] == second.json()["name"]


def test_http_discovery_exposes_active_devices_only(admin_client):
    infra = seed_test_host(admin_client)
    payload = {**DEVICE, "parent_device_id": infra["host_id"]}
    assert admin_client.post("/api/v1/devices", json=payload).status_code == 201
    inactive = {**payload, "name": "Server Nonaktif", "is_active": False}
    assert admin_client.post("/api/v1/devices", json=inactive).status_code == 201

    response = admin_client.get("/internal/prometheus/discovery/node")
    assert response.status_code == 200
    targets = {item["targets"][0] for item in response.json()}
    assert "10.10.0.12:9100" in targets
    assert all(item["labels"]["device_name"] != "Server Nonaktif" for item in response.json())


def test_admin_can_list_credential_profiles(admin_client):
    response = admin_client.get("/api/v1/devices/credentials/profiles")
    assert response.status_code == 200
    assert response.json() == []


def test_vm_web_metadata_and_blackbox_auto_discovery(admin_client):
    infra = seed_test_host(admin_client, hypervisor_host="esxi")
    vm_payload = {
        **DEVICE,
        "web_name": "SIMPEG",
        "web_url": "https://simpeg.kantor.go.id",
        "parent_device_id": infra["host_id"],
    }
    created = admin_client.post("/api/v1/devices", json=vm_payload)
    assert created.status_code == 201
    body = created.json()
    assert body["web_name"] == "SIMPEG"
    assert body["web_url"] == "https://simpeg.kantor.go.id"
    assert body["hypervisor_host"] == "esxi"

    blackbox = admin_client.get("/internal/prometheus/discovery/blackbox")
    assert blackbox.status_code == 200
    assert {item["targets"][0] for item in blackbox.json()} == {"https://simpeg.kantor.go.id"}

    for bad_url in (
        "http://localhost:8000",
        "http://127.0.0.1/admin",
        "ftp://simpeg.kantor.go.id",
        "https://user:pass@simpeg.kantor.go.id",
    ):
        rejected = admin_client.post(
            "/api/v1/devices",
            json={**vm_payload, "name": "VM Bad", "web_url": bad_url},
        )
        assert rejected.status_code == 422


def test_viewer_devices_and_reports_redact_sensitive_infra(admin_client):
    infra = seed_test_host(admin_client)
    vm_res = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "web_name": "Portal Balai",
            "web_url": "https://portal.kantor.go.id",
            "parent_device_id": infra["host_id"],
        },
    )
    assert vm_res.status_code == 201

    sw_res = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Inti",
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
    assert sw_res.status_code == 201
    switch_id = sw_res.json()["id"]

    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200

    viewer_list = admin_client.get("/api/v1/devices")
    assert viewer_list.status_code == 200
    items = viewer_list.json()
    assert len(items) == 1
    assert items[0]["name"] == "Portal Balai"
    assert items[0]["kind"] == "website"
    assert items[0]["address"] == ""
    assert items[0]["hypervisor_host"] == ""
    assert items[0]["prometheus_target"] == ""

    assert admin_client.get(f"/api/v1/devices/{switch_id}").status_code == 403

    csv_res = admin_client.get("/api/v1/reports/status.csv")
    assert csv_res.status_code == 200
    csv_text = csv_res.text
    assert "Portal Balai" in csv_text
    assert "10.10.0.12" not in csv_text
    assert "linux_server" not in csv_text
    assert "Switch Inti" not in csv_text


def test_exporter_targets_are_normalized_on_create_and_update(admin_client):
    infra = seed_test_host(admin_client)
    linux = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "Server Linux Bare IP",
            "address": "192.168.0.50",
            "prometheus_target": "http://192.168.0.50/metrics",
            "parent_device_id": infra["host_id"],
        },
    )
    assert linux.status_code == 201
    assert linux.json()["prometheus_target"] == "192.168.0.50:9100"

    linux_updated = admin_client.patch(
        f"/api/v1/devices/{linux.json()['id']}",
        json={"address": "192.168.0.51", "prometheus_target": "192.168.0.51"},
    )
    assert linux_updated.status_code == 200
    assert linux_updated.json()["prometheus_target"] == "192.168.0.51:9100"

    windows = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "Server Windows Bare IP",
            "kind": "windows_server",
            "address": "192.168.0.60",
            "prometheus_job": "windows",
            "prometheus_target": "192.168.0.60",
            "parent_device_id": infra["host_id"],
        },
    )
    assert windows.status_code == 201
    assert windows.json()["prometheus_target"] == "192.168.0.60:9182"

    windows_custom = admin_client.patch(
        f"/api/v1/devices/{windows.json()['id']}",
        json={"prometheus_target": "192.168.0.61:9200"},
    )
    assert windows_custom.status_code == 200
    assert windows_custom.json()["prometheus_target"] == "192.168.0.61:9200"


def test_exporter_targets_auto_derived_when_omitted_for_linux_and_windows(admin_client):
    infra = seed_test_host(admin_client)
    linux_payload = {
        k: v for k, v in DEVICE.items() if k != "prometheus_target"
    }
    linux = admin_client.post(
        "/api/v1/devices",
        json={
            **linux_payload,
            "name": "Website Linux Auto",
            "kind": "linux_server",
            "address": "10.10.2.10",
            "prometheus_job": "node",
            "parent_device_id": infra["host_id"],
        },
    )
    assert linux.status_code == 201
    assert linux.json()["prometheus_target"] == "10.10.2.10:9100"

    windows = admin_client.post(
        "/api/v1/devices",
        json={
            **linux_payload,
            "name": "Website Windows Auto",
            "kind": "windows_server",
            "address": "10.10.2.20",
            "prometheus_job": "windows",
            "parent_device_id": infra["host_id"],
        },
    )
    assert windows.status_code == 201
    assert windows.json()["prometheus_target"] == "10.10.2.20:9182"

    # Ubah alamat IP dan OS tanpa mengirim prometheus_target
    switched = admin_client.patch(
        f"/api/v1/devices/{linux.json()['id']}",
        json={
            "kind": "windows_server",
            "prometheus_job": "windows",
            "address": "10.10.2.15",
        },
    )
    assert switched.status_code == 200
    assert switched.json()["prometheus_target"] == "10.10.2.15:9182"


def test_physical_hypervisor_hosts_and_parent_vm_linking(admin_client):
    site = admin_client.post(
        "/api/v1/locations", json={"name": "Kampus Utama", "kind": "site"}
    ).json()
    building = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Utama", "kind": "building", "parent_id": site["id"]},
    ).json()
    floor = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building["id"]},
    ).json()
    room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Server", "kind": "room", "parent_id": floor["id"]},
    ).json()

    # Physical devices on map require at least one building in Peta
    no_building_room_id = room["id"]

    router = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "MikroTik Utama",
            "kind": "router",
            "address": "192.168.0.1",
            "prometheus_job": "icmp",
            "prometheus_target": "192.168.0.1",
            "room_id": no_building_room_id,
            "port_count": 5,
            "uplink_type": "isp",
        },
    )
    assert router.status_code == 201
    router_id = router.json()["id"]

    proxmox = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Server Fisik 01",
            "kind": "hypervisor",
            "hypervisor_host": "proxmox",
            "address": "192.168.0.11",
            "prometheus_job": "node",
            "prometheus_target": "192.168.0.11",
            "room_id": no_building_room_id,
            "uplink_type": "device",
            "uplink_device_id": router_id,
            "uplink_port_number": 1,
        },
    )
    assert proxmox.status_code == 201
    # Konfigurasi monitoring Server Fisik (Hypervisor) kini dipertahankan sesuai pilihan Admin
    assert proxmox.json()["prometheus_job"] == "node"
    assert proxmox.json()["prometheus_target"] == "192.168.0.11:9100"
    assert proxmox.json()["hypervisor_host"] == "proxmox"
    proxmox_id = proxmox.json()["id"]

    node_targets = {
        item["targets"][0]
        for item in admin_client.get("/internal/prometheus/discovery/node").json()
    }
    snmp_targets = {
        item["targets"][0]
        for item in admin_client.get("/internal/prometheus/discovery/snmp").json()
    }
    assert "192.168.0.11:9100" in node_targets
    assert "192.168.0.11" not in snmp_targets

    vm = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "vm-pantai-01",
            "web_name": "Portal Pantai",
            "parent_device_id": proxmox_id,
        },
    )
    assert vm.status_code == 201
    assert vm.json()["parent_device_id"] == proxmox_id
    assert vm.json()["hypervisor_host"] == "proxmox"

    # Non-hypervisor cannot be set as parent_device_id
    bad_parent = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "vm-salah",
            "parent_device_id": router_id,
        },
    )
    assert bad_parent.status_code == 422

    # Viewer must never see hypervisor physical hosts
    admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    viewer_devices = admin_client.get("/api/v1/devices").json()
    assert {item["name"] for item in viewer_devices} == {"Portal Pantai"}
    assert admin_client.get(f"/api/v1/devices/{proxmox_id}").status_code == 403


def test_topology_rules_isp_uniqueness_port_capacity_and_unmonitored(admin_client):
    site = admin_client.post(
        "/api/v1/locations", json={"name": "Kampus A", "kind": "site"}
    ).json()
    building = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung A", "kind": "building", "parent_id": site["id"]},
    ).json()
    floor = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building["id"]},
    ).json()
    room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Server", "kind": "room", "parent_id": floor["id"]},
    ).json()
    room_id = room["id"]

    # Network device without port_count is rejected
    no_ports = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Router Tanpa Port",
            "kind": "router",
            "address": "10.0.0.1",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.1",
            "room_id": room_id,
            "uplink_type": "isp",
        },
    )
    assert no_ports.status_code == 422

    router = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Router ISP",
            "kind": "router",
            "address": "10.0.0.1",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.1",
            "room_id": room_id,
            "port_count": 2,
            "uplink_type": "isp",
        },
    )
    assert router.status_code == 201
    router_id = router.json()["id"]

    # Second device connecting to ISP is rejected
    second_isp = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Router Kedua",
            "kind": "router",
            "address": "10.0.0.2",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.2",
            "room_id": room_id,
            "port_count": 4,
            "uplink_type": "isp",
        },
    )
    assert second_isp.status_code == 422

    sw1 = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch A",
            "kind": "switch",
            "address": "10.0.0.10",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.10",
            "room_id": room_id,
            "port_count": 1,
            "uplink_type": "device",
            "uplink_device_id": router_id,
            "uplink_port_number": 1,
        },
    )
    assert sw1.status_code == 201
    sw1_id = sw1.json()["id"]

    # Occupied port 1 on Router ISP is rejected
    collision = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch B",
            "kind": "switch",
            "address": "10.0.0.11",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.11",
            "room_id": room_id,
            "port_count": 4,
            "uplink_type": "device",
            "uplink_device_id": router_id,
            "uplink_port_number": 1,
        },
    )
    assert collision.status_code == 422

    # Port 2 on Router ISP works
    sw2 = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch B",
            "kind": "switch",
            "address": "10.0.0.11",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.11",
            "room_id": room_id,
            "port_count": 4,
            "uplink_type": "device",
            "uplink_device_id": router_id,
            "uplink_port_number": 2,
        },
    )
    assert sw2.status_code == 201
    sw2_id = sw2.json()["id"]

    # Unmonitored hub plugged into Switch A port 1 (no IP required)
    hub = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Hub Pasif",
            "kind": "hub",
            "address": "",
            "prometheus_job": "none",
            "prometheus_target": "not-monitored",
            "room_id": room_id,
            "port_count": 4,
            "uplink_type": "device",
            "uplink_device_id": sw1_id,
            "uplink_port_number": 1,
        },
    )
    assert hub.status_code == 201
    hub_id = hub.json()["id"]

    # Switch A is now full (1/1): another device trying to connect to Switch A is rejected
    full_reject = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "AP Ditolak",
            "kind": "access_point",
            "address": "10.0.0.20",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.20",
            "room_id": room_id,
            "port_count": 1,
            "uplink_type": "device",
            "uplink_device_id": sw1_id,
            "uplink_port_number": 1,
        },
    )
    assert full_reject.status_code == 422

    # Move Hub Pasif cable from Switch A to Switch B Port 3 -> frees Switch A and updates topology
    moved_cable = admin_client.patch(
        f"/api/v1/devices/{hub_id}",
        json={
            "uplink_type": "device",
            "uplink_device_id": sw2_id,
            "uplink_port_number": 3,
        },
    )
    assert moved_cable.status_code == 200
    topo = admin_client.get("/api/v1/topology").json()
    hub_edge = next(
        edge for edge in topo["edges"] if edge["source_device_id"] == hub_id
    )
    assert hub_edge["target_device_id"] == sw2_id
    assert hub_edge["target_port"] == "Port 3"

    # Switch A Port 1 is free again
    now_ok = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "AP Diterima",
            "kind": "access_point",
            "address": "10.0.0.20",
            "prometheus_job": "icmp",
            "prometheus_target": "10.0.0.20",
            "room_id": room_id,
            "port_count": 1,
            "uplink_type": "device",
            "uplink_device_id": sw1_id,
            "uplink_port_number": 1,
        },
    )
    assert now_ok.status_code == 201


def test_server_rules_block_orphan_vm_website_kind_and_host_delete_with_active_vms(admin_client):
    infra = seed_test_host(admin_client)

    # VM tanpa parent_device_id ditolak
    no_parent = admin_client.post("/api/v1/devices", json=DEVICE)
    assert no_parent.status_code == 422

    # Website eksternal tanpa URL wajib ditolak, sedangkan dengan URL valid diizinkan
    ext_web_bad = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Web Eksternal Tanpa URL",
            "kind": "website",
            "address": "",
            "prometheus_job": "blackbox",
            "prometheus_target": "not-monitored",
            "web_name": "Web Eksternal Tanpa URL",
            "web_url": "",
        },
    )
    assert ext_web_bad.status_code == 422

    ext_web = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Web Eksternal",
            "kind": "website",
            "address": "https://contoh.go.id",
            "prometheus_job": "blackbox",
            "prometheus_target": "https://contoh.go.id",
            "web_name": "Web Eksternal",
            "web_url": "https://contoh.go.id",
        },
    )
    assert ext_web.status_code == 201

    # Tambah VM valid ke Server Fisik
    vm = admin_client.post(
        "/api/v1/devices",
        json={**DEVICE, "web_name": "SIMPEG", "parent_device_id": infra["host_id"]},
    )
    assert vm.status_code == 201
    vm_id = vm.json()["id"]

    # Server Fisik yang masih punya VM aktif tidak boleh dihapus atau dijadikan stok
    blocked_delete = admin_client.delete(f"/api/v1/devices/{infra['host_id']}")
    assert blocked_delete.status_code == 422
    assert "SIMPEG" in blocked_delete.json()["detail"]

    blocked_stock = admin_client.patch(
        f"/api/v1/devices/{infra['host_id']}", json={"room_id": None}
    )
    assert blocked_stock.status_code == 422

    # Setelah VM dihapus, Server Fisik baru boleh dihapus
    assert admin_client.delete(f"/api/v1/devices/{vm_id}").status_code == 204
    assert admin_client.delete(f"/api/v1/devices/{infra['host_id']}").status_code == 204


def test_stock_vs_map_and_router_only_isp_and_replace_device_unplug_alert(admin_client):
    infra = seed_test_host(admin_client)
    room_id = infra["room_id"]

    # Switch tidak boleh memakai uplink_type="isp"
    switch_isp = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Mau ISP",
            "kind": "switch",
            "address": "10.50.0.1",
            "prometheus_job": "icmp",
            "prometheus_target": "10.50.0.1",
            "room_id": room_id,
            "port_count": 8,
            "uplink_type": "isp",
        },
    )
    assert switch_isp.status_code == 422

    # Perangkat stok boleh disimpan tanpa room_id dan tanpa koneksi kabel
    stock_sw = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Cadangan 2-Port",
            "kind": "switch",
            "model_name": "TP-Link SG102",
            "address": "",
            "prometheus_job": "none",
            "prometheus_target": "not-monitored",
            "port_count": 2,
        },
    )
    assert stock_sw.status_code == 201
    stock_sw_id = stock_sw.json()["id"]
    assert stock_sw.json()["room_id"] is None
    assert stock_sw.json()["is_active"] is False

    # Pasang Switch Lama 4-Port di Peta + 3 perangkat anak nyolok ke dia
    old_sw = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Lama 4P",
            "kind": "switch",
            "model_name": "TP-Link SG104",
            "address": "10.50.0.2",
            "prometheus_job": "icmp",
            "prometheus_target": "10.50.0.2",
            "room_id": room_id,
            "port_count": 4,
            "uplink_type": "device",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
        },
    ).json()

    children = []
    for port in (1, 2, 3):
        ap = admin_client.post(
            "/api/v1/devices",
            json={
                "name": f"AP Lantai {port}",
                "kind": "access_point",
                "model_name": "TP-Link EAP225",
                "address": f"10.50.0.{10 + port}",
                "prometheus_job": "icmp",
                "prometheus_target": f"10.50.0.{10 + port}",
                "room_id": room_id,
                "port_count": 1,
                "uplink_type": "device",
                "uplink_device_id": old_sw["id"],
                "uplink_port_number": port,
            },
        ).json()
        children.append(ap)

    # Ganti Switch Lama (4 port) dengan Switch Stok (2 port): 2 anak dicolok, 1 anak dicabut
    replace_res = admin_client.post(
        f"/api/v1/devices/{old_sw['id']}/replace",
        json={
            "replacement_source": "stock",
            "stock_device_id": stock_sw_id,
            "old_device_disposition": "stock",
            "uplink_type": "device",
            "uplink_media": "lan",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
            "downstream_assignments": [
                {"child_device_id": children[0]["id"], "action": "connect", "port_number": 1},
                {"child_device_id": children[1]["id"], "action": "connect", "port_number": 2},
                {"child_device_id": children[2]["id"], "action": "unplug"},
            ],
        },
    )
    assert replace_res.status_code == 200
    body = replace_res.json()
    assert body["replacement"]["id"] == stock_sw_id
    assert body["replacement"]["room_id"] == room_id
    assert set(body["reassigned_children"]) == {children[0]["id"], children[1]["id"]}
    assert body["unplugged_children"] == [children[2]["id"]]

    # Switch lama kembali menjadi stok (room_id=None, is_active=False)
    old_after = admin_client.get(f"/api/v1/devices/{old_sw['id']}").json()
    assert old_after["room_id"] is None
    assert old_after["is_active"] is False

    # AP ke-3 yang dicabut otomatis memicu alert PerangkatTidakTerhubung di /alerts & /health
    alerts = admin_client.get("/api/v1/monitoring/alerts").json()
    unplugged_alerts = [a for a in alerts if a["alert_code"] == "PerangkatTidakTerhubung"]
    assert len(unplugged_alerts) == 1
    assert unplugged_alerts[0]["device_id"] == children[2]["id"]

    health = admin_client.get(f"/api/v1/devices/{children[2]['id']}/health").json()
    assert any(issue["code"] == "unplugged_device" for issue in health["issues"])


def test_edit_model_name_succeeds_when_unchanged_uplink_target_is_stock(admin_client):
    from db.session import SessionLocal
    from models.device import Device
    from tests.conftest import seed_test_host

    infra = seed_test_host(admin_client)
    room_id = infra["room_id"]

    sw = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Lama",
            "kind": "switch",
            "model_name": "TP-Link TL-SG108",
            "address": "10.60.0.2",
            "prometheus_job": "icmp",
            "prometheus_target": "10.60.0.2",
            "room_id": room_id,
            "port_count": 8,
            "uplink_type": "device",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
        },
    ).json()

    ap = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "AP Ruang Tamu",
            "kind": "access_point",
            "model_name": "",
            "address": "10.60.0.3",
            "prometheus_job": "icmp",
            "prometheus_target": "10.60.0.3",
            "room_id": room_id,
            "port_count": 1,
            "uplink_type": "device",
            "uplink_device_id": sw["id"],
            "uplink_port_number": 1,
        },
    ).json()

    stock_sw = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Cadangan Stok",
            "kind": "switch",
            "model_name": "MikroTik CSS326",
            "address": "10.60.0.4",
            "prometheus_job": "none",
            "room_id": None,
            "port_count": 24,
        },
    ).json()

    # Simulasikan state stale di DB di mana induk AP berstatus stok (room_id=None)
    with SessionLocal() as db:
        sw_row = db.get(Device, sw["id"])
        assert sw_row is not None
        sw_row.room_id = None
        db.commit()

    # Mengirim payload penuh seperti DeviceWizardDrawer dengan hanya mengubah model_name harus berhasil
    patch_ok = admin_client.patch(
        f"/api/v1/devices/{ap['id']}",
        json={
            "name": ap["name"],
            "kind": ap["kind"],
            "model_name": "TP-Link EAP225",
            "address": ap["address"],
            "room_id": room_id,
            "port_count": 1,
            "uplink_type": "device",
            "uplink_device_id": sw["id"],
            "uplink_port_number": 1,
        },
    )
    assert patch_ok.status_code == 200
    assert patch_ok.json()["model_name"] == "TP-Link EAP225"

    # Mengubah uplink_device_id secara eksplisit ke perangkat stok tetap harus ditolak
    patch_err = admin_client.patch(
        f"/api/v1/devices/{ap['id']}",
        json={
            "uplink_type": "device",
            "uplink_device_id": stock_sw["id"],
            "uplink_port_number": 1,
        },
    )
    assert patch_err.status_code == 422
    assert "stok" in patch_err.json()["detail"].lower()



