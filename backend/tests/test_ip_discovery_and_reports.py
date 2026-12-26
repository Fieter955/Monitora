"""Pengujian sinkronisasi port SNMP MikroTik, deteksi IP di balik Hub, outage ISP/perangkat, & 3 laporan."""

from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from db.session import SessionLocal
from models.device import Device
from models.ip_discovery import ConnectivityOutageEvent
from models.network import NetworkPort
from services.ip_discovery import parse_snmp_arp_metrics, process_gateway_arp_entries
from services.probes import ProbeResult
from tests.conftest import seed_test_host


def test_port_occupancy_syncs_snmp_with_map(admin_client):
    ids = seed_test_host(admin_client)
    with SessionLocal() as db:
        router = db.get(Device, ids["router_id"])
        router.prometheus_job = "snmp"
        router.wan_if_name = "ether1-ISP"
        router.wan_if_index = 1
        db.add_all(
            [
                NetworkPort(
                    device_id=router.id,
                    source_port_id=1,
                    if_index=1,
                    name="ether1-ISP",
                    oper_status="up",
                ),
                NetworkPort(
                    device_id=router.id,
                    source_port_id=3,
                    if_index=3,
                    name="ether3-Staff",
                    oper_status="up",
                ),
                NetworkPort(
                    device_id=router.id,
                    source_port_id=4,
                    if_index=4,
                    name="ether4",
                    oper_status="down",
                ),
            ]
        )
        db.commit()

    res = admin_client.get(f"/api/v1/devices/{ids['router_id']}")
    assert res.status_code == 200
    data = res.json()
    slots = {s["port_number"]: s for s in data["port_occupancy"]}
    # Port 1 -> isp, Port 3 -> snmp_active (terdeteksi up di SNMP meski belum ditautkan di peta!)
    assert slots[1]["state"] == "isp"
    assert slots[1]["if_name"] == "ether1-ISP"
    assert slots[3]["state"] == "snmp_active"
    assert slots[3]["if_name"] == "ether3-Staff"
    assert slots[4]["state"] == "empty"
    assert data["active_port_count"] >= 2

    # Viewer tidak boleh mengakses laporan internal koneksi maupun IP activity
    admin_client.post("/api/v1/auth/logout")
    login = admin_client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login.status_code == 200
    assert admin_client.get("/api/v1/reports/connections").status_code == 403
    assert admin_client.get("/api/v1/reports/ip-activity").status_code == 403


def test_parse_snmp_arp_and_detect_appeared_disappeared_reconnected(admin_client):
    ids = seed_test_host(admin_client)
    hub = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Hub Ruang Staff",
            "kind": "hub",
            "address": "",
            "prometheus_job": "none",
            "prometheus_target": "not-monitored",
            "room_id": ids["room_id"],
            "port_count": 8,
            "uplink_type": "device",
            "uplink_device_id": ids["router_id"],
            "uplink_port_number": 3,
        },
    ).json()

    sample_metrics = """
# HELP ipNetToMediaPhysAddress Test
ipNetToMediaPhysAddress{ipNetToMediaIfIndex="3",ipNetToMediaNetAddress="192.168.30.55",ipNetToMediaPhysAddress="50:C7:BF:11:22:33"} 1
ipNetToMediaType{ipNetToMediaIfIndex="3",ipNetToMediaNetAddress="192.168.30.55"} 3
ipNetToMediaPhysAddress{ipNetToMediaIfIndex="3",ipNetToMediaNetAddress="192.168.30.99",ipNetToMediaPhysAddress="AA:BB:CC:11:22:33"} 1
ipNetToMediaType{ipNetToMediaIfIndex="3",ipNetToMediaNetAddress="192.168.30.99"} 2
"""
    entries = parse_snmp_arp_metrics(sample_metrics)
    assert len(entries) == 1
    assert entries[0]["ip_address"] == "192.168.30.55"

    t0 = datetime.now(UTC) - timedelta(minutes=15)
    with SessionLocal() as db:
        router = db.get(Device, ids["router_id"])
        router.prometheus_job = "snmp"
        db.add(
            NetworkPort(
                device_id=router.id,
                source_port_id=3,
                if_index=3,
                name="ether3-Staff",
                oper_status="up",
            )
        )
        db.commit()

        # Siklus 1: IP baru muncul
        c1 = process_gateway_arp_entries(db, router, entries, now=t0, notify_telegram=False)
        db.commit()
        assert c1 == {"appeared": 1, "disappeared": 0, "reconnected": 0}

        # Siklus 2 & 3: IP hilang dari ARP dan ping gagal -> status disconnected di siklus ke-2
        unreachable = ProbeResult(reachable=False, status="offline", reason="timeout", latency_ms=None)
        with patch("services.ip_discovery.icmp_probe", return_value=unreachable):
            c2 = process_gateway_arp_entries(
                db, router, [], now=t0 + timedelta(minutes=2), notify_telegram=False
            )
            c3 = process_gateway_arp_entries(
                db, router, [], now=t0 + timedelta(minutes=4), notify_telegram=False
            )
            db.commit()
        assert c2["disappeared"] == 0
        assert c3["disappeared"] == 1

        # Siklus 4: IP nyambung kembali
        c4 = process_gateway_arp_entries(
            db, router, entries, now=t0 + timedelta(minutes=10), notify_telegram=False
        )
        db.commit()
        assert c4["reconnected"] == 1

    # Cek laporan JSON & CSV
    rep = admin_client.get("/api/v1/reports/ip-activity?period=24h")
    assert rep.status_code == 200
    body = rep.json()
    assert body["appeared_count"] == 1
    assert body["disappeared_count"] == 1
    assert body["reconnected_count"] == 1
    assert body["events"][0]["downstream_device_name"] == hub["name"]
    assert body["events"][0]["mac_vendor"] == "TP-Link"

    csv_ip = admin_client.get("/api/v1/reports/ip-activity.csv?period=24h")
    assert csv_ip.status_code == 200
    assert "192.168.30.55" in csv_ip.text
    assert "Hub Ruang Staff" in csv_ip.text

    csv_conn = admin_client.get("/api/v1/reports/connections.csv")
    assert csv_conn.status_code == 200
    assert "Hub Ruang Staff" in csv_conn.text


def test_reports_90d_custom_and_outage_separation(admin_client):
    ids = seed_test_host(admin_client)
    now = datetime.now(UTC)
    with SessionLocal() as db:
        db.add(
            ConnectivityOutageEvent(
                scope="isp",
                device_id=ids["router_id"],
                device_name="Router Test ISP",
                interface_name="ether1-ISP",
                cause_code="isp_upstream",
                summary="ISP putus 5 menit",
                status="resolved",
                started_at=now - timedelta(days=2),
                resolved_at=now - timedelta(days=2) + timedelta(minutes=5),
                duration_seconds=300,
            )
        )
        db.add(
            ConnectivityOutageEvent(
                scope="device",
                device_id=ids["host_id"],
                device_name="Server Fisik Test",
                cause_code="device_offline",
                summary="Server restart",
                status="resolved",
                started_at=now - timedelta(days=1),
                resolved_at=now - timedelta(days=1) + timedelta(minutes=2),
                duration_seconds=120,
            )
        )
        db.commit()

    with patch("services.reports.prometheus_client.query", return_value=[]):
        res_90 = admin_client.get("/api/v1/reports/summary?period=90d")
        assert res_90.status_code == 200
        body_90 = res_90.json()
        assert body_90["resolution_used"] == "5m"
        assert len(body_90["isp_outages"]) == 1
        assert len(body_90["device_outages"]) == 1

        s_unix = int((now - timedelta(days=5)).timestamp())
        e_unix = int(now.timestamp())
        res_custom = admin_client.get(
            f"/api/v1/reports/summary?period=custom&start_unix={s_unix}&end_unix={e_unix}"
        )
        assert res_custom.status_code == 200
        assert res_custom.json()["period"] == "custom"
