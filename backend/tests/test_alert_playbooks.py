from datetime import UTC, datetime

from test_devices import DEVICE

from schemas.monitoring import AlertRead
from services.alert_playbook import DEFAULT_ALERT_PLAYBOOKS
from services.prometheus import prometheus_client


def test_default_playbooks_are_seeded_with_options(admin_client):
    res = admin_client.get("/api/v1/alerts/playbooks")
    assert res.status_code == 200
    items = res.json()
    assert len(items) == len(DEFAULT_ALERT_PLAYBOOKS)
    codes = {item["alert_code"] for item in items}
    assert "WebsiteTidakTersedia" in codes
    assert "PerangkatJaringanTidakTerjangkau" in codes
    assert "StreamCCTVTerputus" in codes
    assert all(len(item["options"]) >= 3 for item in items)


def test_admin_can_crud_playbooks_and_options(admin_client):
    # Ensure initial seed exists
    assert admin_client.get("/api/v1/alerts/playbooks").status_code == 200

    # Create
    created_res = admin_client.post(
        "/api/v1/alerts/playbooks",
        json={
            "alert_code": "SwitchOverheat",
            "title": "Suhu switch terlalu tinggi",
            "category": "network",
            "default_severity": "critical",
            "description": "Sensor suhu switch melewati ambang aman.",
            "is_active": True,
            "sort_order": 250,
            "options": [
                {
                    "title": "Periksa kipas pendingin dan ventilasi rack",
                    "steps": "Pastikan fan switch berputar normal dan debu tidak menyumbat.",
                    "sort_order": 10,
                    "is_active": True,
                },
                {
                    "title": "Periksa suhu AC ruang server",
                    "steps": "Pastikan AC ruang server berada di suhu 18-24 C.",
                    "sort_order": 20,
                    "is_active": True,
                },
            ],
        },
    )
    assert created_res.status_code == 201
    created = created_res.json()
    assert created["alert_code"] == "SwitchOverheat"
    assert len(created["options"]) == 2
    first_opt_id = created["options"][0]["id"]

    # Duplicate alert_code rejected
    dup_res = admin_client.post(
        "/api/v1/alerts/playbooks",
        json={
            "alert_code": "switchoverheat",
            "title": "Duplikat",
            "category": "network",
            "default_severity": "warning",
            "options": [],
        },
    )
    assert dup_res.status_code == 409

    # Update: keep first option edited, remove second, add new
    upd_res = admin_client.put(
        f"/api/v1/alerts/playbooks/{created['id']}",
        json={
            "alert_code": "SwitchOverheat",
            "title": "Suhu switch kritis",
            "category": "network",
            "default_severity": "critical",
            "description": "Suhu melewati batas.",
            "is_active": True,
            "sort_order": 250,
            "options": [
                {
                    "id": first_opt_id,
                    "title": "Bersihkan filter dan cek kipas switch",
                    "steps": "Ganti unit fan bila macet.",
                    "sort_order": 10,
                    "is_active": True,
                },
                {
                    "title": "Kurangi beban PoE sementara",
                    "steps": "Matikan port PoE cadangan.",
                    "sort_order": 20,
                    "is_active": True,
                },
            ],
        },
    )
    assert upd_res.status_code == 200
    updated = upd_res.json()
    assert updated["title"] == "Suhu switch kritis"
    assert [opt["title"] for opt in updated["options"]] == [
        "Bersihkan filter dan cek kipas switch",
        "Kurangi beban PoE sementara",
    ]

    # Delete
    del_res = admin_client.delete(f"/api/v1/alerts/playbooks/{created['id']}")
    assert del_res.status_code == 204
    after = admin_client.get("/api/v1/alerts/playbooks").json()
    assert all(item["id"] != created["id"] for item in after)


def test_viewer_cannot_modify_playbooks_or_resolve_alerts(viewer_client):
    res_list = viewer_client.get("/api/v1/alerts/playbooks")
    assert res_list.status_code == 200
    first_id = res_list.json()[0]["id"]

    assert (
        viewer_client.post(
            "/api/v1/alerts/playbooks",
            json={
                "alert_code": "TestViewer",
                "title": "Tidak boleh",
                "category": "other",
                "default_severity": "warning",
                "options": [],
            },
        ).status_code
        == 403
    )
    assert (
        viewer_client.put(
            f"/api/v1/alerts/playbooks/{first_id}",
            json={
                "alert_code": "PerangkatJaringanTidakTerjangkau",
                "title": "Edit",
                "category": "network",
                "default_severity": "critical",
                "options": [],
            },
        ).status_code
        == 403
    )
    assert viewer_client.delete(f"/api/v1/alerts/playbooks/{first_id}").status_code == 403
    assert (
        viewer_client.post(
            "/api/v1/alerts/resolutions",
            json={
                "alert_code": "WebsiteTidakTersedia",
                "alert_name": "Website tidak tersedia",
                "notes": "Viewer tidak boleh resolve",
            },
        ).status_code
        == 403
    )


def test_resolve_alert_requires_option_or_notes_and_attaches_to_active_alerts(
    admin_client, monkeypatch
):
    created_web = admin_client.post(
        "/api/v1/devices",
        json={
            **DEVICE,
            "name": "VM Portal BTP",
            "address": "192.168.0.55",
            "prometheus_target": "192.168.0.55:9100",
            "web_name": "Portal Informasi BTP",
            "web_url": "https://portal.btp.test",
        },
    )
    assert created_web.status_code == 201
    web_id = created_web.json()["id"]

    active_time = datetime(2026, 12, 14, 3, 0, tzinfo=UTC)
    monkeypatch.setattr(
        prometheus_client,
        "alerts",
        lambda: [
            AlertRead(
                name="Website tidak tersedia",
                alert_code="WebsiteTidakTersedia",
                severity="critical",
                state="firing",
                instance="https://portal.btp.test",
                summary="HTTP gagal",
                active_since=active_time,
                device_id=web_id,
            )
        ],
    )

    alerts_before = admin_client.get("/api/v1/monitoring/alerts").json()
    assert len(alerts_before) == 1
    target_alert = alerts_before[0]
    assert target_alert["alert_code"] == "WebsiteTidakTersedia"
    assert target_alert["fingerprint"]
    assert target_alert["latest_resolution"] is None

    # Empty resolution rejected
    empty_res = admin_client.post(
        "/api/v1/alerts/resolutions",
        json={
            "alert_fingerprint": target_alert["fingerprint"],
            "alert_code": target_alert["alert_code"],
            "alert_name": target_alert["name"],
            "severity": target_alert["severity"],
            "instance": target_alert["instance"],
            "target_label": "Portal Informasi BTP",
            "device_id": web_id,
            "selected_option_ids": [],
            "notes": "",
        },
    )
    assert empty_res.status_code == 400

    # Pick first option from WebsiteTidakTersedia playbook
    playbooks = admin_client.get("/api/v1/alerts/playbooks").json()
    web_pb = next(item for item in playbooks if item["alert_code"] == "WebsiteTidakTersedia")
    chosen_opt = web_pb["options"][0]

    resolve_res = admin_client.post(
        "/api/v1/alerts/resolutions",
        json={
            "alert_fingerprint": target_alert["fingerprint"],
            "alert_code": target_alert["alert_code"],
            "alert_name": target_alert["name"],
            "severity": target_alert["severity"],
            "instance": target_alert["instance"],
            "target_label": "Portal Informasi BTP",
            "device_id": web_id,
            "problem_type_id": web_pb["id"],
            "selected_option_ids": [chosen_opt["id"]],
            "notes": "Nginx direstart melalui systemctl",
        },
    )
    assert resolve_res.status_code == 201
    saved = resolve_res.json()
    assert saved["selected_options"][0]["title"] == chosen_opt["title"]

    # Active alert now includes latest_resolution
    alerts_after = admin_client.get("/api/v1/monitoring/alerts").json()
    assert alerts_after[0]["latest_resolution"] is not None
    assert alerts_after[0]["latest_resolution"]["selected_titles"] == [chosen_opt["title"]]
    assert alerts_after[0]["latest_resolution"]["notes"] == "Nginx direstart melalui systemctl"

    # History survives even if master playbook is deleted
    assert admin_client.delete(f"/api/v1/alerts/playbooks/{web_pb['id']}").status_code == 204
    history = admin_client.get("/api/v1/alerts/resolutions").json()
    assert len(history) == 1
    assert history[0]["selected_options"][0]["title"] == chosen_opt["title"]
