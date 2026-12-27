"""Pengujian integrasi untuk perbaikan hasil audit (P1, P2, P3, P4)."""

from datetime import UTC, datetime, timedelta

import httpx
from db.session import SessionLocal
from models.device import Device
from models.incident import IncidentRecord
from models.ip_discovery import ConnectivityOutageEvent
from schemas.monitoring import AlertRead
from services.probes import ProbeResult
from services.prometheus import _build_device_metric, prometheus_client
from services.telemetry_cards import _classify_service
from tests.conftest import seed_test_host


def test_p1_external_website_and_dual_layer_diagnosis(admin_client, monkeypatch):
    # 1. Buat Website Eksternal tanpa Server Fisik induk
    ext_res = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Portal Publik",
            "web_name": "Portal Publik",
            "kind": "website",
            "web_url": "https://portal.btp.go.id",
            "prometheus_job": "blackbox",
            "prometheus_target": "https://portal.btp.go.id",
            "is_active": True,
        },
    )
    assert ext_res.status_code == 201
    ext_data = ext_res.json()
    assert ext_data["kind"] == "website"
    assert ext_data["prometheus_job"] == "blackbox"
    assert ext_data["prometheus_target"] == "https://portal.btp.go.id"
    assert ext_data["address"] == "portal.btp.go.id"

    # 2. Buat VM Website dengan URL HTTP/SSL (2 lapis)
    infra = seed_test_host(admin_client, hypervisor_host="proxmox")
    vm_res = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "vm-simpeg",
            "web_name": "SIMPEG",
            "web_url": "https://simpeg.btp.go.id",
            "kind": "linux_server",
            "address": "10.10.0.50",
            "prometheus_job": "node",
            "prometheus_target": "10.10.0.50:9100",
            "parent_device_id": infra["host_id"],
            "is_active": True,
        },
    )
    assert vm_res.status_code == 201

    # 3. Keduanya wajib masuk ke Blackbox discovery
    bb = admin_client.get("/internal/prometheus/discovery/blackbox")
    assert bb.status_code == 200
    targets = {item["targets"][0] for item in bb.json()}
    assert "https://portal.btp.go.id" in targets
    assert "https://simpeg.btp.go.id" in targets

    # 4. Uji endpoint probe-web (mock http_blackbox_probe)
    monkeypatch.setattr(
        "api.routes.devices.http_blackbox_probe",
        lambda url: ProbeResult(
            reachable=True,
            status="online",
            reason="HTTP OK (status 200) · SSL berlaku 60.0 hari",
            latency_ms=42.5,
            http_status_code=200,
            ssl_expiry_days=60.0,
        ),
    )
    probe_res = admin_client.post(
        "/api/v1/devices/probe-web",
        json={"web_url": "https://simpeg.btp.go.id"},
    )
    assert probe_res.status_code == 200
    assert probe_res.json()["http_status_code"] == 200
    assert probe_res.json()["ssl_expiry_days"] == 60.0

    # 5. Klasifikasi diagnosis 2 lapis: VM hidup vs Web mati vs keduanya mati vs SSL vs maintenance
    level, _, scope, label = _classify_service(
        host_up=True,
        web_online=False,
        web_http_status=502,
        cpu=15.0,
        mem=30.0,
        storage_pct=40.0,
        web_latency_ms=None,
    )
    assert (level, scope, label) == ("down", "web_down_vm_ok", "Web Mati · VM Normal")

    level, _, scope, label = _classify_service(
        host_up=False,
        web_online=False,
        cpu=None,
        mem=None,
        storage_pct=None,
        web_latency_ms=None,
    )
    assert (level, scope, label) == ("down", "both_down", "VM & Web Mati")

    level, _, scope, label = _classify_service(
        host_up=False,
        web_online=True,
        cpu=None,
        mem=None,
        storage_pct=None,
        web_latency_ms=40.0,
    )
    assert (level, scope, label) == ("busy", "vm_down", "Agent VM Bermasalah")

    vm_device = Device(
        id=901,
        name="vm-aktif",
        kind="linux_server",
        address="10.10.0.99",
        prometheus_job="node",
        prometheus_target="10.10.0.99:9100",
        web_url="https://aktif.btp.go.id",
    )
    vm_metric = _build_device_metric(
        vm_device,
        {
            "up": {"10.10.0.99:9100": 0.0},
            "probe": {"https://aktif.btp.go.id": 1.0},
            "cpu": {},
            "memory": {},
            "disk": {},
            "uptime": {},
            "receive": {},
            "transmit": {},
        },
    )
    assert vm_metric.status == "online"
    assert vm_metric.diagnosis_scope == "vm_down"
    assert vm_metric.web_online is True
    assert vm_metric.vm_online is False

    level, _, scope, label = _classify_service(
        host_up=True,
        web_online=True,
        ssl_expiry_days=5.0,
        cpu=10.0,
        mem=20.0,
        storage_pct=30.0,
        web_latency_ms=30.0,
    )
    assert (level, scope, label) == ("busy", "ssl_expiring", "SSL Segera Berakhir")

    level, _, scope, label = _classify_service(
        in_maintenance=True,
        maintenance_reason="Update Nginx",
        host_up=False,
        web_online=False,
        cpu=None,
        mem=None,
        storage_pct=None,
        web_latency_ms=None,
    )
    assert (level, scope, label) == ("maintenance", "maintenance", "Pemeliharaan")


def test_p2_user_management_password_change_and_anti_lockout(admin_client, client):
    # Admin lists users (admin + viewer seeded in conftest)
    listing = admin_client.get("/api/v1/users")
    assert listing.status_code == 200
    users_by_name = {u["username"]: u for u in listing.json()}
    assert {"admin", "viewer"} <= set(users_by_name)
    admin_id = users_by_name["admin"]["id"]

    # Anti-lockout: admin cannot deactivate or demote self
    assert (
        admin_client.patch(f"/api/v1/users/{admin_id}", json={"is_active": False}).status_code
        == 422
    )
    assert (
        admin_client.patch(f"/api/v1/users/{admin_id}", json={"role": "viewer"}).status_code
        == 422
    )

    # Create new viewer account
    created = admin_client.post(
        "/api/v1/users",
        json={
            "username": "pimpinan.btp",
            "full_name": "Kepala Balai",
            "password": "InitialPassword123",
            "role": "viewer",
        },
    )
    assert created.status_code == 201
    new_id = created.json()["id"]

    # Duplicate username rejected (case-insensitive)
    dup = admin_client.post(
        "/api/v1/users",
        json={
            "username": "PIMPINAN.BTP",
            "full_name": "Duplikat",
            "password": "AnotherPassword123",
            "role": "viewer",
        },
    )
    assert dup.status_code == 409

    # Admin resets password
    reset_res = admin_client.post(
        f"/api/v1/users/{new_id}/reset-password",
        json={"new_password": "ResetPassword456"},
    )
    assert reset_res.status_code == 200

    # Login as new user -> blocked from /users -> can change own password
    login_new = client.post(
        "/api/v1/auth/login",
        json={"username": "pimpinan.btp", "password": "ResetPassword456"},
    )
    assert login_new.status_code == 200
    assert client.get("/api/v1/users").status_code == 403

    bad_pw = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "wrong-password", "new_password": "FinalPassword789"},
    )
    assert bad_pw.status_code == 401

    ok_pw = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "ResetPassword456", "new_password": "FinalPassword789"},
    )
    assert ok_pw.status_code == 200

    client.post("/api/v1/auth/logout")
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"username": "pimpinan.btp", "password": "FinalPassword789"},
        ).status_code
        == 200
    )


def test_p3_period_sla_reports_and_csv(admin_client, monkeypatch):
    infra = seed_test_host(admin_client)
    vm = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "vm-portal",
            "web_name": "Portal Layanan",
            "web_url": "https://layanan.btp.go.id",
            "kind": "linux_server",
            "address": "10.20.0.10",
            "prometheus_job": "node",
            "prometheus_target": "10.20.0.10:9100",
            "parent_device_id": infra["host_id"],
        },
    ).json()

    now = datetime.now(UTC)
    with SessionLocal() as db:
        db.add(
            IncidentRecord(
                fingerprint=f"root:{vm['id']}",
                status="resolved",
                severity="critical",
                title="Portal Layanan — Website tidak tersedia",
                root_device_id=vm["id"],
                root_device_name="Portal Layanan",
                root_device_kind="linux_server",
                location_path="Ruang Server",
                root_cause_category="software",
                resolution_notes="Restart Nginx selesai",
                started_at=now - timedelta(hours=2),
                last_seen_at=now - timedelta(hours=1, minutes=40),
                resolved_at=now - timedelta(hours=1, minutes=40),
                duration_seconds=1200,
            )
        )
        db.commit()

    def fake_query(expr):
        if "avg_over_time(up[" in expr:
            return [{"metric": {"instance": "10.20.0.10:9100"}, "value": [0, "99.5"]}]
        if "avg_over_time(probe_success[" in expr:
            return [{"metric": {"instance": "https://layanan.btp.go.id"}, "value": [0, "98.0"]}]
        if "avg_over_time(probe_duration_seconds" in expr:
            return [{"metric": {"instance": "https://layanan.btp.go.id"}, "value": [0, "85.0"]}]
        return []

    monkeypatch.setattr(prometheus_client, "query", fake_query)

    res = admin_client.get("/api/v1/reports/summary?period=7d")
    assert res.status_code == 200
    body = res.json()
    assert body["prometheus_available"] is True
    assert body["total_incidents"] == 1
    assert body["resolved_incidents"] == 1
    assert body["mttr_seconds"] == 1200
    row = next(d for d in body["devices"] if d["device_id"] == vm["id"])
    assert row["vm_uptime_percent"] == 99.5
    assert row["web_uptime_percent"] == 98.0
    assert row["uptime_percent"] == 98.0
    assert row["avg_web_latency_ms"] == 85.0
    assert row["incident_count"] == 1

    csv_res = admin_client.get("/api/v1/reports/status.csv?period=7d")
    assert csv_res.status_code == 200
    assert "Uptime SLA 7d (%)" in csv_res.text
    assert "SLA VM 7d (%)" in csv_res.text
    assert "SLA Web 7d (%)" in csv_res.text

    # Graceful fallback when Prometheus is unreachable
    def broken_query(_expr):
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(prometheus_client, "query", broken_query)
    fallback = admin_client.get("/api/v1/reports/summary?period=30d")
    assert fallback.status_code == 200
    assert fallback.json()["prometheus_available"] is False
    assert fallback.json()["total_incidents"] == 1


def test_viewer_reports_keep_service_name_and_use_layperson_csv(admin_client, monkeypatch):
    infra = seed_test_host(admin_client)
    vm = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "vm-rahasia-01",
            "web_name": "Portal Layanan Publik",
            "web_url": "https://publik.btp.go.id",
            "kind": "linux_server",
            "address": "10.99.0.10",
            "prometheus_job": "node",
            "prometheus_target": "10.99.0.10:9100",
            "parent_device_id": infra["host_id"],
        },
    ).json()

    now = datetime.now(UTC)
    with SessionLocal() as db:
        db.add(
            ConnectivityOutageEvent(
                scope="device",
                device_id=vm["id"],
                device_name="vm-rahasia-01",
                cause_code="web_down",
                summary="HTTP 502 pada 10.99.0.10",
                status="resolved",
                started_at=now - timedelta(hours=3),
                resolved_at=now - timedelta(hours=2, minutes=50),
                duration_seconds=600,
            )
        )
        db.commit()

    monkeypatch.setattr(prometheus_client, "query", lambda _expr: [])
    login_viewer = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login_viewer.status_code == 200

    res = admin_client.get("/api/v1/reports/summary?period=7d")
    assert res.status_code == 200
    outages = res.json()["device_outages"]
    assert len(outages) == 1
    assert outages[0]["device_name"] == "Portal Layanan Publik"
    assert "10.99.0.10" not in outages[0]["summary"]
    assert "Portal Layanan Publik" in outages[0]["summary"]

    csv_res = admin_client.get("/api/v1/reports/status.csv?period=7d")
    assert csv_res.status_code == 200
    decoded = csv_res.content.decode("utf-8-sig")
    assert "Nama Layanan Website" in decoded
    assert "Kategori Stabilitas" in decoded
    assert "Portal Layanan Publik" in decoded
    assert "Download Maks (bps)" not in decoded
    assert "10.99.0.10" not in decoded


def test_p4_soft_archive_restore_permanent_delete_and_maintenance(admin_client, monkeypatch):
    infra = seed_test_host(admin_client)
    sw = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Lt 2",
            "kind": "switch",
            "address": "10.250.0.22",
            "prometheus_job": "icmp",
            "prometheus_target": "10.250.0.22",
            "room_id": infra["room_id"],
            "port_count": 8,
            "uplink_type": "device",
            "uplink_device_id": infra["router_id"],
            "uplink_port_number": 2,
        },
    ).json()
    sw_id = sw["id"]

    # 1. Maintenance window suppresses active alerts
    monkeypatch.setattr(
        prometheus_client,
        "alerts",
        lambda: [
            AlertRead(
                name="Perangkat LAN offline",
                alert_code="PerangkatLANOffline",
                severity="critical",
                state="firing",
                instance="10.250.0.22",
                summary="Switch tidak merespons",
                device_id=sw_id,
            )
        ],
    )
    assert len(admin_client.get("/api/v1/monitoring/alerts").json()) == 1

    maint_on = admin_client.post(
        f"/api/v1/devices/{sw_id}/maintenance",
        json={"duration_minutes": 60, "reason": "Upgrade firmware"},
    )
    assert maint_on.status_code == 200
    assert maint_on.json()["maintenance_until"] is not None
    assert admin_client.get("/api/v1/monitoring/alerts").json() == []

    maint_off = admin_client.post(
        f"/api/v1/devices/{sw_id}/maintenance",
        json={"duration_minutes": 0, "reason": ""},
    )
    assert maint_off.status_code == 200
    assert maint_off.json()["maintenance_until"] is None
    assert len(admin_client.get("/api/v1/monitoring/alerts").json()) == 1

    # 2. Cannot permanently delete before soft-archiving
    assert admin_client.delete(f"/api/v1/devices/{sw_id}/permanent").status_code == 422

    # 3. Soft-archive hides from default list but keeps in include_archived=true
    assert admin_client.delete(f"/api/v1/devices/{sw_id}").status_code == 204
    assert all(d["id"] != sw_id for d in admin_client.get("/api/v1/devices").json())
    archived = admin_client.get("/api/v1/devices?include_archived=true").json()
    archived_sw = next(d for d in archived if d["id"] == sw_id)
    assert archived_sw["archived_at"] is not None

    # 4. Restore physical switch returns it to Stok (room_id=None, is_active=False)
    restored = admin_client.post(f"/api/v1/devices/{sw_id}/restore")
    assert restored.status_code == 200
    assert restored.json()["archived_at"] is None
    assert restored.json()["room_id"] is None
    assert restored.json()["is_active"] is False

    # 5. Archive again then permanent delete removes it completely
    assert admin_client.delete(f"/api/v1/devices/{sw_id}").status_code == 204
    assert admin_client.delete(f"/api/v1/devices/{sw_id}/permanent").status_code == 204
    assert all(
        d["id"] != sw_id
        for d in admin_client.get("/api/v1/devices?include_archived=true").json()
    )
