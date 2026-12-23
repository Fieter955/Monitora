import json
from unittest.mock import AsyncMock, MagicMock, patch

from langchain_core.messages import AIMessage
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from core.security import encrypt_credentials
from db.session import SessionLocal
from models.alert_playbook import AlertProblemType
from models.credential import CredentialProfile
from models.device import Device
from models.location import Location, LocationKind
from models.network import NetworkPort, PortExpectation
from models.user import User
from schemas.monitoring import AlertRead, InternetHealth, MonitoringSummary
from schemas.telemetry import (
    DiskPartitionBarRead,
    TelemetryDashboardRead,
    TelemetryServiceCardRead,
)
from services.ai_diagnostics import build_diagnostic_tools
from services.ai_playbook_tools import build_playbook_proposal_tools
from services.ai_rca import analyze_incident_clusters, build_rca_tools
from services.ai_reporting import build_reporting_tools
from services.ai_telemetry_tools import AgentTurnCollector
from services.probes import ProbeResult


def _seed_btp_topology(db):
    site = Location(name="Kompleks BTP", kind=LocationKind.SITE.value, sort_order=1)
    db.add(site)
    db.flush()
    bldg = Location(
        name="Gedung Utama", kind=LocationKind.BUILDING.value, parent_id=site.id, sort_order=1
    )
    db.add(bldg)
    db.flush()
    fl1 = Location(name="Lantai 1", kind=LocationKind.FLOOR.value, parent_id=bldg.id, sort_order=1)
    fl2 = Location(name="Lantai 2", kind=LocationKind.FLOOR.value, parent_id=bldg.id, sort_order=2)
    db.add_all([fl1, fl2])
    db.flush()
    room_server = Location(
        name="Ruang Server", kind=LocationKind.ROOM.value, parent_id=fl1.id, sort_order=1
    )
    room_rapat = Location(
        name="Ruang Rapat", kind=LocationKind.ROOM.value, parent_id=fl2.id, sort_order=1
    )
    room_lorong = Location(
        name="Lorong Lt.2", kind=LocationKind.ROOM.value, parent_id=fl2.id, sort_order=2
    )
    db.add_all([room_server, room_rapat, room_lorong])
    db.flush()

    router = Device(
        name="Router Core",
        kind="router",
        address="10.10.0.1",
        room_id=room_server.id,
        port_count=8,
        uplink_type="isp",
        network_role="gateway",
        prometheus_job="snmp",
        prometheus_target="10.10.0.1",
        is_active=True,
    )
    hv = Device(
        name="Host ESXi 01",
        kind="hypervisor",
        address="10.10.0.10",
        room_id=room_server.id,
        port_count=4,
        hypervisor_host="",
        prometheus_job="none",
        prometheus_target="not-monitored",
        is_active=True,
    )
    db.add_all([router, hv])
    db.flush()

    sw_lt2 = Device(
        name="Switch Lt.2",
        kind="switch",
        address="10.10.0.2",
        room_id=room_lorong.id,
        port_count=24,
        uplink_type="device",
        uplink_device_id=router.id,
        uplink_port_number=2,
        uplink_media="fiber",
        prometheus_job="snmp",
        prometheus_target="10.10.0.2",
        is_active=True,
    )
    hv.uplink_type = "device"
    hv.uplink_device_id = router.id
    hv.uplink_port_number = 1
    stock_sw = Device(
        name="Switch Cadangan 8P",
        kind="switch",
        address="",
        room_id=None,
        port_count=8,
        prometheus_job="none",
        prometheus_target="not-monitored",
        is_active=False,
    )
    db.add_all([sw_lt2, stock_sw])
    db.flush()

    ap_rapat = Device(
        name="AP Rapat",
        kind="access_point",
        address="10.10.2.10",
        room_id=room_rapat.id,
        port_count=1,
        uplink_type="device",
        uplink_device_id=sw_lt2.id,
        uplink_port_number=3,
        prometheus_job="icmp",
        prometheus_target="10.10.2.10",
        is_active=True,
    )
    cred_rtsp = CredentialProfile(
        name="RTSP Lorong",
        kind="rtsp",
        encrypted_payload=encrypt_credentials({"username": "camadmin", "password": "SuperSecretCamPassword!"}),
    )
    db.add(cred_rtsp)
    db.flush()

    cctv_lorong = Device(
        name="CCTV Lorong",
        kind="cctv",
        address="10.10.2.20",
        room_id=room_lorong.id,
        uplink_type="device",
        uplink_device_id=sw_lt2.id,
        uplink_port_number=4,
        prometheus_job="none",
        prometheus_target="not-monitored",
        stream_url="rtsp://10.10.2.20:554/stream1",
        credential_profile_id=cred_rtsp.id,
        is_active=True,
    )
    vm_portal = Device(
        name="VM Portal",
        web_name="Portal Pantai",
        web_url="https://portal.btp.local",
        kind="linux_server",
        address="10.10.1.50",
        parent_device_id=hv.id,
        prometheus_job="node",
        prometheus_target="10.10.1.50:9100",
        is_active=True,
    )
    db.add_all([ap_rapat, cctv_lorong, vm_portal])
    db.commit()
    return {
        "router_id": router.id,
        "hv_id": hv.id,
        "sw_lt2_id": sw_lt2.id,
        "ap_rapat_id": ap_rapat.id,
        "cctv_id": cctv_lorong.id,
        "vm_id": vm_portal.id,
    }


def test_rca_clusters_root_cause_vs_downstream_and_blast_radius(admin_client):
    with SessionLocal() as db:
        ids = _seed_btp_topology(db)
        alerts = [
            AlertRead(
                name="Perangkat jaringan tidak terjangkau",
                alert_code="PerangkatJaringanTidakTerjangkau",
                severity="critical",
                state="firing",
                instance="10.10.0.2",
                summary="Switch Lt.2 mati",
                device_id=ids["sw_lt2_id"],
                device_name="Switch Lt.2",
            ),
            AlertRead(
                name="Perangkat LAN offline",
                alert_code="PerangkatLANOffline",
                severity="critical",
                state="firing",
                instance="10.10.2.10",
                summary="AP Rapat tidak jawab ping",
                device_id=ids["ap_rapat_id"],
                device_name="AP Rapat",
            ),
            AlertRead(
                name="Stream CCTV terputus",
                alert_code="StreamCCTVTerputus",
                severity="critical",
                state="firing",
                instance="10.10.2.20",
                summary="RTSP gagal",
                device_id=ids["cctv_id"],
                device_name="CCTV Lorong",
            ),
            AlertRead(
                name="Ruang disk menipis",
                alert_code="RuangDiskMenipis",
                severity="warning",
                state="firing",
                instance="10.10.1.50:9100",
                summary="Sisa disk < 15%",
                device_id=ids["vm_id"],
                device_name="VM Portal",
            ),
        ]

        with (
            patch("services.ai_rca.get_alerts", return_value=alerts),
            patch("services.ai_rca.list_problems", return_value=[]),
        ):
            rca = analyze_incident_clusters(db)
            assert len(rca["clusters"]) == 1
            cluster = rca["clusters"][0]
            assert cluster["root_device"]["device_id"] == ids["sw_lt2_id"]
            assert cluster["downstream_count"] == 2
            downstream_names = {d["name"] for d in cluster["downstream_impacts"]}
            assert downstream_names == {"AP Rapat", "CCTV Lorong"}
            assert any("Ruang Rapat" in r for r in cluster["affected_rooms"])
            assert len(rca["independent_alerts"]) == 1
            assert rca["independent_alerts"][0]["alert_code"] == "RuangDiskMenipis"

            collector = AgentTurnCollector()
            rca_tool = build_rca_tools(db, collector)[0]
            raw = rca_tool.invoke({"device_id": ids["hv_id"]})
            payload = json.loads(raw)
            assert payload["ok"] is True
            trace = payload["device_trace"]
            assert [hop["name"] for hop in trace["upstream_path"]] == ["Router Core", "Host ESXi 01"]
            assert [s["name"] for s in trace["downstream_blast_radius"]["services_and_vms"]] == [
                "Portal Pantai"
            ]


def test_live_diagnostic_probe_verdicts_redaction_and_anti_ssrf(admin_client):
    with SessionLocal() as db:
        ids = _seed_btp_topology(db)
        port = NetworkPort(
            device_id=ids["sw_lt2_id"],
            source_port_id=101,
            if_index=1,
            name="ether1-uplink",
            oper_status="down",
            admin_status="up",
            errors_in=12,
            errors_out=0,
        )
        db.add(port)
        db.flush()
        db.add(PortExpectation(port_id=port.id, mode="required", consecutive_mismatches=2))
        db.commit()

        collector = AgentTurnCollector()
        probe_tool = build_diagnostic_tools(db, collector)[0]

        # 1. Anti-SSRF: target tidak terdaftar harus ditolak
        denied = json.loads(probe_tool.invoke({"name_or_ip": "http://169.254.169.254/latest"}))
        assert denied["ok"] is False

        # 2. VM hidup & exporter hidup, namun HTTP 502
        with (
            patch(
                "services.ai_diagnostics.icmp_probe",
                return_value=ProbeResult(True, "online", "Ping OK", 1.2),
            ),
            patch(
                "services.ai_diagnostics.exporter_probe",
                return_value=ProbeResult(True, "online", "Exporter OK", 4.5),
            ),
            patch(
                "services.ai_diagnostics.http_blackbox_probe",
                return_value=ProbeResult(
                    False, "offline", "HTTP gagal (status 502)", 15.0, http_status_code=502
                ),
            ),
        ):
            vm_res = json.loads(probe_tool.invoke({"device_id": ids["vm_id"]}))
            assert vm_res["ok"] is True
            assert "HTTP 502" in vm_res["diagnosis_verdict"]
            assert "web server" in vm_res["diagnosis_verdict"].lower()

        # 3. CCTV hidup, tetapi RTSP 401 — password wajib tidak bocor
        with (
            patch(
                "services.ai_diagnostics.icmp_probe",
                return_value=ProbeResult(True, "online", "Ping OK", 2.0),
            ),
            patch(
                "services.ai_diagnostics.rtsp_probe",
                return_value=ProbeResult(True, "auth_failed", "Autentikasi ditolak", 8.0),
            ),
        ):
            raw_cctv = probe_tool.invoke({"device_id": ids["cctv_id"]})
            assert "SuperSecretCamPassword!" not in raw_cctv
            assert "camadmin" not in raw_cctv
            cctv_res = json.loads(raw_cctv)
            assert cctv_res["ok"] is True
            assert "401" in cctv_res["diagnosis_verdict"]

        # 4. Switch SNMP dengan port wajib down & error paket
        with patch(
            "services.ai_diagnostics.icmp_probe",
            return_value=ProbeResult(True, "online", "Ping OK", 1.0),
        ):
            sw_res = json.loads(probe_tool.invoke({"device_id": ids["sw_lt2_id"]}))
            assert sw_res["ok"] is True
            assert "ether1-uplink" in sw_res["checks"]["snmp_ports_summary"]["required_down"]
            assert sw_res["checks"]["snmp_ports_summary"]["ports_with_errors"][0]["errors_in"] == 12


def test_operational_report_and_page_context_validation(admin_client):
    with SessionLocal() as db:
        _seed_btp_topology(db)
        fake_summary = MonitoringSummary(
            available=True,
            checked_at="2026-12-23T01:00:00Z",
            total_devices=6,
            online_devices=5,
            offline_devices=1,
            unknown_devices=0,
            firing_alerts=1,
            devices=[],
            internet_health=InternetHealth(
                status="healthy",
                cause="none",
                summary="Internet normal",
                checked_at="2026-12-23T01:00:00Z",
            ),
        )
        fake_dash = TelemetryDashboardRead(
            available=True,
            category="services",
            range_key="24h",
            step_seconds=60,
            start_unix=1700000000,
            end_unix=1700086400,
            checked_at="2026-12-23T01:00:00Z",
            panels=[],
            services=[
                TelemetryServiceCardRead(
                    device_id=1,
                    service_name="Portal Pantai",
                    load_level="busy",
                    status_summary="Beban sedang",
                    cpu_percent=42.5,
                    memory_percent=61.0,
                    storage_used_percent=82.0,
                    web_online=True,
                    web_latency_ms=38.0,
                    partitions=[
                        DiskPartitionBarRead(
                            label="/",
                            device_name="Portal Pantai",
                            mount_or_volume="/",
                            used_percent=82.0,
                        )
                    ],
                )
            ],
            disk_bars=[],
            available_interfaces=[],
        )
        collector = AgentTurnCollector()
        report_tool = build_reporting_tools(db, collector)[0]
        with (
            patch("services.ai_reporting.get_monitoring_summary", return_value=fake_summary),
            patch("services.ai_reporting.get_telemetry_dashboard", return_value=fake_dash),
            patch("services.ai_reporting.analyze_incident_clusters", return_value={"clusters": [], "common_upstreams": [], "independent_alerts": [], "isp_outage_active": False, "total_active_alerts": 0}),
            patch("services.ai_reporting.list_alert_validations", return_value=[]),
        ):
            report = json.loads(report_tool.invoke({"period": "24h"}))
            assert report["ok"] is True
            assert "WITA" in report["generated_at_wita"]
            assert report["stock_inventory"]["total_stock_units"] == 1
            assert report["high_disk_partitions_ge_75pct"][0]["used_percent"] == 82.0

    # Validasi page_context ketat (extra="forbid")
    bad_resp = admin_client.post(
        "/api/v1/ai/chat/ask",
        json={
            "question": "Diagnosa perangkat ini",
            "page_context": {"page": "/alert", "unexpected_field": "x"},
        },
    )
    assert bad_resp.status_code == 422

    fake_vector = [0.01] * 1536
    fake_llm = MagicMock()
    fake_llm.bind_tools = MagicMock(return_value=fake_llm)
    fake_llm.ainvoke = AsyncMock(return_value=AIMessage(content="Diagnosa diterima."))
    with (
        patch(
            "ai.vectorstore.embed_texts",
            AsyncMock(side_effect=lambda texts: [fake_vector for _ in texts]),
        ),
        patch(
            "services.ai_rag.embed_texts",
            AsyncMock(side_effect=lambda texts: [fake_vector for _ in texts]),
        ),
        patch("ai.agent_graph.embed_query", AsyncMock(return_value=fake_vector)),
        patch("ai.agent_graph.get_chat_llm", return_value=fake_llm),
        patch("services.ai_live_context.get_alerts", return_value=[]),
        patch(
            "services.ai_live_context.get_monitoring_summary",
            side_effect=RuntimeError("prometheus off"),
        ),
    ):
        ok_resp = admin_client.post(
            "/api/v1/ai/chat/ask",
            json={
                "question": "Diagnosa alert ini",
                "page_context": {
                    "page": "/alert",
                    "alert_code": "LinkWANPutus",
                    "device_name": "Router Core",
                },
            },
        )
    assert ok_resp.status_code == 200
    assert "Diagnosa diterima" in ok_resp.json()["answer"]


def test_hitl_playbook_append_and_create(admin_client):
    with SessionLocal() as db:
        admin = db.scalar(select(User).where(User.role == "admin"))
        assert admin is not None
        from models.ai_rag import ChatSession

        session = ChatSession(user_id=admin.id, title="Uji Playbook AI")
        db.add(session)
        db.flush()

        collector = AgentTurnCollector()
        pb_tool = build_playbook_proposal_tools(db, admin, session.id, collector)[0]

        # Proposal 1: tambah opsi ke alert bawaan LinkWANPutus
        raw_append = pb_tool.invoke(
            {
                "mode": "append_option",
                "alert_code": "LinkWANPutus",
                "option_title": "Cek konverter FO di panel utama",
                "option_steps": "Pastikan lampu FX/TX konverter media fiber menyala hijau stabil.",
            }
        )
        # Proposal 2: buat panduan alert baru
        raw_create = pb_tool.invoke(
            {
                "mode": "create_playbook",
                "alert_code": "SuhuRakTinggi",
                "title": "Suhu rak server melebihi batas",
                "category": "server",
                "default_severity": "warning",
                "description": "Sensor suhu rak menunjukkan kenaikan di atas 30C.",
                "option_title": "Periksa AC dan aliran udara ruang server",
                "option_steps": "Pastikan kipas exhaust dan unit AC ruang server berjalan normal.",
            }
        )
        db.commit()

        append_res = json.loads(raw_append)
        create_res = json.loads(raw_create)
        assert append_res["ok"] is True
        assert create_res["ok"] is True

        # Sebelum konfirmasi, database katalog belum berubah
        assert (
            db.scalar(
                select(AlertProblemType).where(AlertProblemType.alert_code == "SuhuRakTinggi")
            )
            is None
        )
        link_wan_before = db.scalar(
            select(AlertProblemType)
            .options(selectinload(AlertProblemType.options))
            .where(AlertProblemType.alert_code == "LinkWANPutus")
        )
        assert link_wan_before is not None
        before_count = len(link_wan_before.options)

    # Konfirmasi kedua proposal via API HITL
    c1 = admin_client.post(f"/api/v1/ai/actions/{append_res['action_id']}/confirm")
    c2 = admin_client.post(f"/api/v1/ai/actions/{create_res['action_id']}/confirm")
    assert c1.status_code == 200 and c1.json()["mutated"] is True
    assert c1.json()["entity"] == "playbook"
    assert c2.status_code == 200 and c2.json()["mutated"] is True

    with SessionLocal() as db:
        link_wan_after = db.scalar(
            select(AlertProblemType)
            .options(selectinload(AlertProblemType.options))
            .where(AlertProblemType.alert_code == "LinkWANPutus")
        )
        assert link_wan_after is not None
        assert len(link_wan_after.options) == before_count + 1
        assert any("konverter FO" in opt.title for opt in link_wan_after.options)

        created_pb = db.scalar(
            select(AlertProblemType)
            .options(selectinload(AlertProblemType.options))
            .where(func.lower(AlertProblemType.alert_code) == "suhuraktinggi")
        )
        assert created_pb is not None
        assert len(created_pb.options) == 1
