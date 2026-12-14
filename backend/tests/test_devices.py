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
    created = admin_client.post("/api/v1/devices", json=DEVICE)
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
    assert admin_client.get("/api/v1/devices").json() == []


def test_viewer_cannot_change_inventory(viewer_client):
    response = viewer_client.post("/api/v1/devices", json=DEVICE)
    assert response.status_code == 403


def test_duplicate_device_name_is_rejected(admin_client):
    assert admin_client.post("/api/v1/devices", json=DEVICE).status_code == 201
    response = admin_client.post("/api/v1/devices", json=DEVICE)
    assert response.status_code == 409


def test_http_discovery_exposes_active_devices_only(admin_client):
    assert admin_client.post("/api/v1/devices", json=DEVICE).status_code == 201
    inactive = {**DEVICE, "name": "Server Nonaktif", "is_active": False}
    assert admin_client.post("/api/v1/devices", json=inactive).status_code == 201

    response = admin_client.get("/internal/prometheus/discovery/node")
    assert response.status_code == 200
    assert response.json() == [
        {
            "targets": ["10.10.0.12:9100"],
            "labels": {
                "device_id": "1",
                "device_name": "Server Aplikasi",
                "location": "Ruang Server",
            },
        }
    ]


def test_admin_can_list_credential_profiles(admin_client):
    response = admin_client.get("/api/v1/devices/credentials/profiles")
    assert response.status_code == 200
    assert response.json() == []


def test_vm_web_metadata_and_blackbox_auto_discovery(admin_client):
    vm_payload = {
        **DEVICE,
        "web_name": "SIMPEG",
        "web_url": "https://simpeg.kantor.go.id",
        "hypervisor_host": "esxi",
    }
    created = admin_client.post("/api/v1/devices", json=vm_payload)
    assert created.status_code == 201
    body = created.json()
    assert body["web_name"] == "SIMPEG"
    assert body["web_url"] == "https://simpeg.kantor.go.id"
    assert body["hypervisor_host"] == "esxi"

    blackbox = admin_client.get("/internal/prometheus/discovery/blackbox")
    assert blackbox.status_code == 200
    assert blackbox.json() == [
        {
            "targets": ["https://simpeg.kantor.go.id"],
            "labels": {
                "device_id": str(body["id"]),
                "device_name": "SIMPEG",
                "location": "Ruang Server",
            },
        }
    ]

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
    vm_res = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "web_name": "Portal Balai",
            "web_url": "https://portal.kantor.go.id",
            "hypervisor_host": "proxmox",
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
    linux = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "Server Linux Bare IP",
            "address": "192.168.0.50",
            "prometheus_target": "http://192.168.0.50/metrics",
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


