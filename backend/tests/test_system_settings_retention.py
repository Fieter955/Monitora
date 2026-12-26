"""Pengujian pengaturan retensi Thanos, preview konsekuensi, validasi live, Telegram, & AI Co-Pilot."""

from pathlib import Path
from unittest.mock import MagicMock, patch

from db.session import SessionLocal
from models.device import Device
from models.network import NetworkPort
from models.user import User
from services.ai_actions import cancel_pending_action, confirm_pending_action
from services.ai_system_tools import build_system_settings_tools
from services.ai_telemetry_tools import AgentTurnCollector
from tests.conftest import seed_test_host


def test_system_settings_rbac(client):
    assert client.get("/api/v1/system/settings").status_code == 401
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert login.status_code == 200
    assert client.get("/api/v1/system/settings").status_code == 403
    assert client.post("/api/v1/system/settings/verify").status_code == 403
    assert client.get("/api/v1/system/ip-tracking-ports").status_code == 403


def test_retention_preview_extend_and_shorten_confirmation(admin_client, tmp_path: Path):
    with patch("services.system_runtime.settings") as mock_settings:
        mock_settings.runtime_config_dir = str(tmp_path)
        mock_settings.prometheus_template_path = str(tmp_path / "prometheus.yml")
        mock_settings.prometheus_admin_url = "http://prom-test:9090"
        mock_settings.thanos_compact_url = "http://thanos-test:10902"

        (tmp_path / "prometheus.yml").write_text(
            "global:\n  scrape_interval: 15s\n  evaluation_interval: 15s\n",
            encoding="utf-8",
        )

        # Preview perpanjangan RAW=90d dan 1h=0d (selamanya)
        res_ext = admin_client.post(
            "/api/v1/system/settings/preview",
            json={
                "scrape_interval_seconds": 15,
                "retention_raw": "90d",
                "retention_5m": "1y",
                "retention_1h": "0d",
                "db_event_retention_days": 0,
            },
        )
        assert res_ext.status_code == 200
        body_ext = res_ext.json()
        assert body_ext["direction"] == "extended"
        assert body_ext["requires_destructive_confirm"] is False
        assert any("diperpanjang" in n["title"].lower() for n in body_ext["notices"])

        # Simpan perpanjangan
        saved = admin_client.put(
            "/api/v1/system/settings",
            json={
                "scrape_interval_seconds": 30,
                "retention_raw": "90d",
                "retention_5m": "1y",
                "retention_1h": "0d",
                "db_event_retention_days": 0,
            },
        )
        assert saved.status_code == 200
        assert (tmp_path / "thanos-retention.env").is_file()
        env_content = (tmp_path / "thanos-retention.env").read_text(encoding="utf-8")
        assert "THANOS_RETENTION_RAW=90d" in env_content
        assert "THANOS_RETENTION_1H=0d" in env_content
        prom_content = (tmp_path / "prometheus.yml").read_text(encoding="utf-8")
        assert "scrape_interval: 30s" in prom_content

        # Coba perpendek tanpa confirm_destructive_shorten -> wajib ditolak 400
        blocked = admin_client.put(
            "/api/v1/system/settings",
            json={
                "retention_raw": "14d",
                "confirm_destructive_shorten": False,
            },
        )
        assert blocked.status_code == 400
        assert "permanen" in blocked.json()["detail"].lower()

        # Dengan confirm_destructive_shorten=True -> diterima
        allowed = admin_client.put(
            "/api/v1/system/settings",
            json={
                "retention_raw": "14d",
                "confirm_destructive_shorten": True,
            },
        )
        assert allowed.status_code == 200
        assert allowed.json()["retention_raw"] == "14d"


def test_runtime_verification_matches_and_mismatches():
    from services.system_runtime import verify_runtime_values

    def _mock_get(url, **_kwargs):
        resp = MagicMock()
        resp.raise_for_status.return_value = None
        if "status/config" in url:
            resp.json.return_value = {"data": {"yaml": "global:\n  scrape_interval: 15s\n"}}
        else:
            resp.json.return_value = {
                "data": {
                    "retention.resolution-raw": "90d",
                    "retention.resolution-5m": "1y",
                    "retention.resolution-1h": "0d",
                }
            }
        return resp

    with patch("services.system_runtime._runtime_http.get", side_effect=_mock_get):
        ok = verify_runtime_values(
            scrape_interval_seconds=15,
            retention_raw="90d",
            retention_5m="1y",
            retention_1h="0d",
        )
        assert ok.verified is True
        assert len(ok.manual_validation_steps) >= 3

        bad = verify_runtime_values(
            scrape_interval_seconds=60,
            retention_raw="90d",
            retention_5m="1y",
            retention_1h="0d",
        )
        assert bad.verified is False
        assert any(not c.matched for c in bad.checks)


def test_telegram_token_encrypted_and_not_leaked(admin_client):
    res = admin_client.put(
        "/api/v1/system/settings",
        json={
            "telegram_enabled": True,
            "telegram_bot_token": "123456:SECRET-BOT-TOKEN",
            "telegram_chat_id": "-100999888",
            "telegram_notify_ip_changes": True,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["telegram_token_configured"] is True
    assert body["telegram_token_source"] == "database"
    assert "SECRET-BOT-TOKEN" not in str(body)

    with patch("services.ai_telegram._telegram_client.post") as mock_post:
        mock_resp = MagicMock()
        mock_resp.is_error = False
        mock_post.return_value = mock_resp
        test_res = admin_client.post(
            "/api/v1/system/settings/telegram/test",
            json={"message": "Halo BTP"},
        )
        assert test_res.status_code == 200
        assert test_res.json()["sent"] is True


def test_ai_system_tools_propose_and_confirm(admin_client, tmp_path: Path):
    ids = seed_test_host(admin_client)
    with SessionLocal() as db:
        router = db.get(Device, ids["router_id"])
        router.prometheus_job = "snmp"
        db.add(
            NetworkPort(
                device_id=router.id,
                source_port_id=1,
                if_index=1,
                name="ether1-ISP",
                oper_status="up",
            )
        )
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

        admin = db.query(User).filter(User.username == "admin").first()
        from models.ai_rag import ChatSession

        sess = ChatSession(user_id=admin.id, title="Tes Pengaturan AI")
        db.add(sess)
        db.flush()
        collector = AgentTurnCollector()
        tools = {t.name: t for t in build_system_settings_tools(db, admin, sess.id, collector)}

        inspect_ports_out = tools["inspect_ip_tracking_ports"].invoke({})
        assert "ether3-Staff" in inspect_ports_out
        assert "Wi-Fi tamu" in inspect_ports_out

        tools["propose_update_retention_settings"].invoke(
            {"retention_raw": "90d", "retention_1h": "0d", "reason": "Laporan 3 bulan"}
        )
        assert len(collector.pending_actions) == 1
        action_id = collector.pending_actions[0].id
        db.commit()

        with patch("services.system_runtime.settings") as mock_settings:
            mock_settings.runtime_config_dir = str(tmp_path)
            mock_settings.prometheus_template_path = str(tmp_path / "none.yml")
            mock_settings.prometheus_admin_url = "http://prom-test:9090"
            mock_settings.thanos_compact_url = "http://thanos-test:10902"
            decision = confirm_pending_action(db, admin, action_id)
            assert decision.mutated is True
            assert decision.action.status == "approved"

        # Proposal kedua untuk uji batal
        tools["propose_update_retention_settings"].invoke({"retention_raw": "7d"})
        cancel_id = collector.pending_actions[-1].id
        db.commit()
        cancelled = cancel_pending_action(db, admin, cancel_id)
        assert cancelled.mutated is False
        assert cancelled.action.status == "cancelled"
