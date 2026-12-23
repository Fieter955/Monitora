"""Pengujian otomatis untuk Auto-Triage Proaktif, Memori Insiden & Post-Mortem, Telegram, & Setup Doctor."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock

from alembic import command
from alembic.config import Config

from core.config import settings
from db.session import SessionLocal
from models.incident import IncidentRecord
from models.user import User
from schemas.ai_ops import TelegramNotifyRequest
from schemas.monitoring import AlertRead
from services.ai_actions import confirm_pending_action
from services.ai_auto_triage import get_active_triage_snapshot, sync_active_incidents_and_triage
from services.ai_incident_memory import (
    build_incident_memory_tools,
    find_similar_past_incidents,
)
from services.ai_live_context import build_live_monitora_context
from services.ai_telegram import send_manual_telegram_brief
from services.ai_telemetry_tools import AgentTurnCollector
from services.probes import ProbeResult
from tests.conftest import seed_test_host


def test_auto_triage_lifecycle_stock_and_past_recall(admin_client, monkeypatch):
    seeded = seed_test_host(admin_client)
    # Tambahkan 1 switch aktif terhubung ke router dan 1 switch cadangan di Stok
    sw_resp = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Gedung Utama",
            "kind": "switch",
            "address": "10.250.0.10",
            "prometheus_job": "icmp",
            "prometheus_target": "10.250.0.10",
            "room_id": seeded["room_id"],
            "port_count": 16,
            "uplink_type": "device",
            "uplink_device_id": seeded["router_id"],
            "uplink_port_number": 2,
        },
    )
    assert sw_resp.status_code == 201
    sw_id = sw_resp.json()["id"]

    stock_resp = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Cadangan Gudang",
            "kind": "switch",
            "address": "",
            "prometheus_job": "none",
            "prometheus_target": "not-monitored",
            "room_id": None,
            "port_count": 24,
        },
    )
    assert stock_resp.status_code == 201

    ap_resp = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "AP Ruang Rapat",
            "kind": "access_point",
            "address": "10.250.0.20",
            "prometheus_job": "icmp",
            "prometheus_target": "10.250.0.20",
            "room_id": seeded["room_id"],
            "port_count": 1,
            "uplink_type": "device",
            "uplink_device_id": sw_id,
            "uplink_port_number": 1,
        },
    )
    assert ap_resp.status_code == 201, ap_resp.text
    ap_id = ap_resp.json()["id"]

    # Seed 1 insiden lampau yang sudah selesai dengan catatan solusi
    with SessionLocal() as db:
        old_inc = IncidentRecord(
            fingerprint=f"root:{sw_id}",
            status="resolved",
            severity="critical",
            title="Switch Gedung Utama — Perangkat tidak terjangkau",
            root_device_id=sw_id,
            root_device_name="Switch Gedung Utama",
            root_device_kind="switch",
            location_path="Kampus Test / Gedung Test / Lantai 1 / Ruang Server",
            alert_codes_json='["PerangkatLANOffline"]',
            root_cause_category="power",
            resolution_notes="Adaptor PoE di rak Lantai 1 longgar, sudah diganti baru.",
            resolved_by_username="admin",
            started_at=datetime.now(UTC) - timedelta(days=5),
            last_seen_at=datetime.now(UTC) - timedelta(days=5),
            resolved_at=datetime.now(UTC) - timedelta(days=5) + timedelta(minutes=12),
            duration_seconds=720,
        )
        db.add(old_inc)
        db.commit()

    # Simulasi badai 2 alert (Switch down + AP hilir down)
    fake_alerts = [
        AlertRead(
            name="Perangkat LAN offline",
            alert_code="PerangkatLANOffline",
            severity="critical",
            state="firing",
            instance="10.250.0.10",
            summary="Switch tidak menjawab ping",
            active_since=datetime.now(UTC).isoformat(),
            device_id=sw_id,
            device_name="Switch Gedung Utama",
            device_kind="switch",
        ),
        AlertRead(
            name="Perangkat LAN offline",
            alert_code="PerangkatLANOffline",
            severity="critical",
            state="firing",
            instance="10.250.0.20",
            summary="AP tidak menjawab ping",
            active_since=datetime.now(UTC).isoformat(),
            device_id=ap_id,
            device_name="AP Ruang Rapat",
            device_kind="access_point",
        ),
    ]
    monkeypatch.setattr("services.ai_auto_triage.get_alerts", lambda db, state=None, is_admin=True: fake_alerts)
    monkeypatch.setattr("services.ai_live_context.get_alerts", lambda db, state=None, is_admin=True: fake_alerts)
    monkeypatch.setattr("services.ai_rca.list_problems", lambda db, is_admin=True: [])
    monkeypatch.setattr(
        "services.ai_diagnostics.icmp_probe",
        lambda address, timeout=6.0: ProbeResult(False, "offline", "Timeout ICMP", 10.0),
    )

    with SessionLocal() as db:
        snap = sync_active_incidents_and_triage(db, run_probes=True, notify_telegram=False)
        assert snap.raw_active_alerts == 2
        assert snap.active_incident_count == 1
        assert snap.compressed_downstream_alerts == 1
        card = snap.incidents[0]
        assert card.root_device_id == sw_id
        assert card.stock_hint is not None
        assert card.stock_hint.available_count == 1
        assert card.stock_hint.sufficient_ports is True
        assert card.past_occurrences_30d == 2
        assert card.similar_past_incidents[0].resolution_notes.startswith("Adaptor PoE")

        # Pastikan konteks live Agent AI juga menerima memori kasus lampau
        live_ctx = build_live_monitora_context(db)
        assert "Riwayat Insiden Serupa" in live_ctx
        assert "Adaptor PoE" in live_ctx

        # Panggil ulang -> tidak boleh menduplikasi baris open
        snap2 = sync_active_incidents_and_triage(db, run_probes=True, notify_telegram=False)
        assert snap2.incidents[0].incident_id == card.incident_id

    # Simulasi seluruh alert pulih -> insiden otomatis tertutup (resolved)
    monkeypatch.setattr("services.ai_auto_triage.get_alerts", lambda db, state=None, is_admin=True: [])
    with SessionLocal() as db:
        snap_clear = sync_active_incidents_and_triage(db, run_probes=False, notify_telegram=False)
        assert snap_clear.active_incident_count == 0
        rec = db.get(IncidentRecord, card.incident_id)
        assert rec is not None
        assert rec.status == "resolved"
        assert rec.duration_seconds is not None and rec.duration_seconds >= 0


def test_incident_postmortem_api_auth_unauthenticated(client):
    assert client.get("/api/v1/ai/triage/active").status_code in {401, 403}


def test_incident_postmortem_api_auth_viewer_forbidden(viewer_client):
    assert viewer_client.get("/api/v1/ai/incidents").status_code == 403
    assert (
        viewer_client.patch(
            "/api/v1/ai/incidents/1/postmortem",
            json={"root_cause_category": "power", "resolution_notes": "Cek UPS"},
        ).status_code
        == 403
    )


def test_incident_postmortem_api_hitl_and_recall(admin_client):
    with SessionLocal() as db:
        rec = IncidentRecord(
            fingerprint="root:999",
            status="resolved",
            severity="critical",
            title="Router Lab Offline",
            root_device_name="Router Lab",
            location_path="Gedung Lab / Lt 2",
            alert_codes_json='["PerangkatLANOffline"]',
            started_at=datetime.now(UTC) - timedelta(hours=2),
            last_seen_at=datetime.now(UTC) - timedelta(hours=1),
            resolved_at=datetime.now(UTC) - timedelta(hours=1),
            duration_seconds=3600,
        )
        db.add(rec)
        db.commit()
        db.refresh(rec)
        inc_id = rec.id

    # Admin update langsung via PATCH
    patch_resp = admin_client.patch(
        f"/api/v1/ai/incidents/{inc_id}/postmortem",
        json={"root_cause_category": "cable_port", "resolution_notes": "Ganti patch cord port 3."},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["root_cause_category"] == "cable_port"
    assert patch_resp.json()["resolution_notes"] == "Ganti patch cord port 3."

    # Admin via HITL tool propose_record_incident_postmortem -> approve
    with SessionLocal() as db:
        admin_user = db.query(User).filter(User.username == "admin").one()
        from models.ai_rag import ChatSession

        session = ChatSession(user_id=admin_user.id, title="Test Post-Mortem")
        db.add(session)
        db.flush()
        collector = AgentTurnCollector()
        tools = {t.name: t for t in build_incident_memory_tools(db, admin_user, session.id, collector)}
        res_json = tools["propose_record_incident_postmortem"].invoke(
            {
                "incident_id": inc_id,
                "root_cause_category": "hardware_fault",
                "resolution_notes": "Port SFP rusak, sudah diganti SFP baru.",
            }
        )
        assert "pending_confirmation" in res_json
        assert len(collector.pending_actions) == 1
        action_id = collector.pending_actions[0].id
        db.commit()

        # Pastikan belum berubah sebelum disetujui
        before = db.get(IncidentRecord, inc_id)
        assert before is not None and before.root_cause_category == "cable_port"

        decision = confirm_pending_action(db, admin_user, action_id)
        assert decision.mutated is True
        assert decision.entity == "incident"
        db.refresh(before)
        assert before.root_cause_category == "hardware_fault"
        assert "SFP baru" in before.resolution_notes

        # Past-Case Recall menemukan insiden tersebut
        occ, matches = find_similar_past_incidents(
            db,
            root_device_id=None,
            location_path="Gedung Lab / Lt 2",
            alert_codes=["PerangkatLANOffline"],
        )
        assert occ >= 1
        assert matches and "SFP baru" in matches[0].resolution_notes


def test_setup_doctor_detects_mikrotik_snmp_nat_and_redacts_secrets(admin_client, monkeypatch):
    seeded = seed_test_host(admin_client)
    # Buat router MikroTik memakai job icmp saja (untuk memicu peringatan mismatch job & SNMP failure)
    mt_resp = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "MikroTik Staff",
            "model_name": "RB1100AHx4",
            "kind": "router",
            "address": "12.12.12.2",
            "prometheus_job": "icmp",
            "prometheus_target": "12.12.12.2",
            "room_id": seeded["room_id"],
            "port_count": 13,
            "uplink_type": "device",
            "uplink_device_id": seeded["router_id"],
            "uplink_port_number": 2,
        },
    )
    assert mt_resp.status_code == 201, mt_resp.text
    mt_id = mt_resp.json()["id"]

    # Secret dummy untuk memastikan TIDAK bocor ke output report / snippet
    monkeypatch.setattr(settings, "monitora_server_ip", "192.168.0.231")
    monkeypatch.setattr(
        "services.ai_setup_doctor.icmp_probe",
        lambda address, timeout=6.0: ProbeResult(True, "online", "Ping OK", 2.5),
    )
    monkeypatch.setattr(
        "services.ai_setup_doctor._probe_snmp_exporter",
        lambda address, timeout=5.0: (
            False,
            "snmp-exporter mengembalikan HTTP 500 (kemungkinan SRC-NAT/community).",
            500,
        ),
    )
    monkeypatch.setattr("services.ai_setup_doctor.settings.enable_librenms", False)
    monkeypatch.setattr(
        "services.ai_setup_doctor.prometheus_client.query",
        lambda expr: [{"value": [0, "1"]}],
    )

    resp = admin_client.get(f"/api/v1/ai/doctor/devices/{mt_id}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["overall_status"] == "broken"
    assert any(c["layer"] == "job_alignment" and c["status"] == "warn" for c in body["checks"])
    assert any(c["layer"] == "collector_probe" and c["status"] == "fail" for c in body["checks"])
    all_cmds = "\n".join(s["command"] for s in body["cli_snippets"])
    assert "/tool sniffer quick ip-protocol=udp port=161" in all_cmds
    assert "192.168.0.231/32" in all_cmds
    assert "<SNMP_COMMUNITY>" in all_cmds

    # 404 untuk ID perangkat tidak terdaftar (anti-SSRF)
    assert admin_client.get("/api/v1/ai/doctor/devices/99999").status_code == 404


def test_telegram_dispatcher_and_cooldown(admin_client, monkeypatch, tmp_path: Path):
    token_file = tmp_path / "telegram_bot_token"
    token_file.write_text("123456:TEST_TOKEN_SECRET\n", encoding="utf-8")

    monkeypatch.setattr(settings, "ai_telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_token", "")
    monkeypatch.setattr(settings, "telegram_bot_token_file", str(token_file))
    monkeypatch.setattr(settings, "telegram_chat_id", "-100123456789")
    monkeypatch.setattr(settings, "ai_telegram_cooldown_minutes", 15)

    sent_payloads: list[dict] = []

    def fake_post(url: str, json: dict):
        sent_payloads.append({"url": url, "json": json})
        mock_resp = MagicMock()
        mock_resp.is_error = False
        mock_resp.status_code = 200
        return mock_resp

    monkeypatch.setattr("services.ai_telegram._telegram_client.post", fake_post)

    fake_alerts = [
        AlertRead(
            name="Gangguan ISP terindikasi",
            alert_code="GangguanISP",
            severity="critical",
            state="firing",
            instance="1.1.1.1",
            summary="Internet publik putus",
            active_since=datetime.now(UTC).isoformat(),
        )
    ]
    monkeypatch.setattr("services.ai_auto_triage.get_alerts", lambda db, state=None, is_admin=True: fake_alerts)
    monkeypatch.setattr("services.ai_rca.list_problems", lambda db, is_admin=True: [])

    with SessionLocal() as db:
        # Siklus 1 mengirim pesan Telegram
        sync_active_incidents_and_triage(db, run_probes=False, notify_telegram=True)
        assert len(sent_payloads) == 1
        assert "AUTO-TRIAGE MONITORA" in sent_payloads[0]["json"]["text"]

        # Siklus 2 dalam masa cooldown -> tidak mengirim duplikat
        sync_active_incidents_and_triage(db, run_probes=False, notify_telegram=True)
        assert len(sent_payloads) == 1

        # UI snapshot tidak pernah mengirim Telegram
        snap = get_active_triage_snapshot(db, refresh=False)
        assert len(sent_payloads) == 1

        # Manual brief kirim ulang berhasil dan tidak membocorkan token pada detail
        res = send_manual_telegram_brief(db, TelegramNotifyRequest(mode="triage"), snap)
        assert res.sent is True
        assert "TEST_TOKEN_SECRET" not in res.detail
        assert len(sent_payloads) == 2


def test_alembic_migration_0016_roundtrip(tmp_path: Path, monkeypatch):
    from sqlalchemy import create_engine, inspect

    from db.base import Base

    db_file = tmp_path / "migration_0016.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr(settings, "database_url", db_url)

    # Migrasi lama 0009 tidak mendukung SQLite ALTER FK; siapkan skema dasar di revisi 0015 lalu uji 0016 bolak-balik.
    temp_engine = create_engine(db_url)
    Base.metadata.create_all(bind=temp_engine)
    IncidentRecord.__table__.drop(bind=temp_engine)
    temp_engine.dispose()

    backend_dir = Path(__file__).resolve().parent.parent
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.stamp(cfg, "0015")
    command.upgrade(cfg, "0016")
    temp_engine = create_engine(db_url)
    assert "incident_records" in inspect(temp_engine).get_table_names()
    temp_engine.dispose()

    command.downgrade(cfg, "0015")
    temp_engine = create_engine(db_url)
    assert "incident_records" not in inspect(temp_engine).get_table_names()
    temp_engine.dispose()

    command.upgrade(cfg, "0016")
    temp_engine = create_engine(db_url)
    assert "incident_records" in inspect(temp_engine).get_table_names()
    temp_engine.dispose()
