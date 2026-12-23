import json
from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock, patch

from langchain_core.messages import AIMessage
from sqlalchemy import select

from db.session import SessionLocal
from models.ai_rag import AiPendingAction
from models.device import Device
from models.location import Location, LocationKind
from models.user import User
from schemas.telemetry import (
    TelemetryDashboardRead,
    TelemetryPanelRead,
    TelemetrySeriesRead,
)


def _seed_topology(db):
    site = Location(name="Kompleks Utama", kind=LocationKind.SITE.value, sort_order=1)
    db.add(site)
    db.flush()
    building = Location(
        name="Gedung Utama", kind=LocationKind.BUILDING.value, parent_id=site.id, sort_order=1
    )
    db.add(building)
    db.flush()
    floor = Location(
        name="Lantai 1", kind=LocationKind.FLOOR.value, parent_id=building.id, sort_order=1
    )
    db.add(floor)
    db.flush()
    room = Location(
        name="Ruang Server", kind=LocationKind.ROOM.value, parent_id=floor.id, sort_order=1
    )
    db.add(room)
    db.flush()

    router = Device(
        name="Router Core",
        kind="router",
        address="10.0.0.1",
        room_id=room.id,
        port_count=8,
        uplink_type="isp",
        prometheus_job="snmp",
        prometheus_target="10.0.0.1",
        is_active=True,
    )
    hv = Device(
        name="Host ESXi 01",
        kind="hypervisor",
        address="10.0.0.10",
        room_id=room.id,
        port_count=4,
        hypervisor_host="",
        prometheus_job="none",
        prometheus_target="not-monitored",
        is_active=True,
    )
    db.add_all([router, hv])
    db.flush()
    hv.uplink_type = "device"
    hv.uplink_device_id = router.id
    hv.uplink_port_number = 1
    db.commit()
    return room.id, router.id, hv.id


def _run_ask_with_tool_calls(admin_client, question: str, tool_calls: list[dict], final_text: str):
    fake_vector = [0.01] * 1536
    first_msg = AIMessage(content="", tool_calls=tool_calls)
    second_msg = AIMessage(content=final_text)

    fake_llm = MagicMock()
    fake_llm.bind_tools = MagicMock(return_value=fake_llm)
    fake_llm.ainvoke = AsyncMock(side_effect=[first_msg, second_msg])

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
        return admin_client.post("/api/v1/ai/chat/ask", json={"question": question})


def test_agent_reads_web_and_network_charts_and_persists_artifacts(admin_client):
    with SessionLocal() as db:
        _, router_id, hv_id = _seed_topology(db)
        web = Device(
            name="Portal Pantai",
            web_name="Portal Pantai",
            kind="linux_server",
            address="10.0.1.20",
            parent_device_id=hv_id,
            prometheus_job="node",
            prometheus_target="10.0.1.20:9100",
            is_active=True,
        )
        db.add(web)
        db.commit()
        web_id = web.id

    base_ts = [1700000000 + i * 60 for i in range(10)]
    cpu_panel = TelemetryPanelRead(
        id="linux-cpu",
        title="Penggunaan CPU (Linux)",
        subtitle="Node Exporter",
        unit="percent",
        min_value=0.0,
        max_value=100.0,
        timestamps=base_ts,
        series=[
            TelemetrySeriesRead(
                key="cpu|1",
                label="Portal Pantai",
                device_id=web_id,
                unit="percent",
                last=45.0,
                mean=32.0,
                max=92.0,
                values=[20.0, 22.0, 25.0, 28.0, 30.0, 31.0, 33.0, 92.0, 42.0, 45.0],
            )
        ],
    )
    net_panel = TelemetryPanelRead(
        id="network-snmp-traffic",
        title="Trafik SNMP per Port",
        subtitle="Rx/Tx",
        unit="bps",
        min_value=0.0,
        max_value=None,
        timestamps=base_ts,
        series=[
            TelemetrySeriesRead(
                key="net|1",
                label="Masuk · Router Core ether1",
                device_id=router_id,
                unit="bps",
                last=12_000_000.0,
                mean=8_000_000.0,
                max=25_000_000.0,
                values=[5e6, 6e6, 7e6, 8e6, 9e6, 10e6, 25e6, 11e6, 12e6, 12e6],
            )
        ],
    )
    web_dash = TelemetryDashboardRead(
        available=True,
        category="linux",
        range_key="6h",
        step_seconds=60,
        start_unix=base_ts[0],
        end_unix=base_ts[-1],
        checked_at=datetime.now(UTC),
        panels=[cpu_panel],
    )
    net_dash = TelemetryDashboardRead(
        available=True,
        category="network",
        range_key="6h",
        step_seconds=60,
        start_unix=base_ts[0],
        end_unix=base_ts[-1],
        checked_at=datetime.now(UTC),
        panels=[net_panel],
        available_interfaces=["ether1", "ether2"],
    )

    with (
        patch("services.ai_telemetry_tools.get_device_telemetry", return_value=web_dash),
        patch("services.ai_telemetry_tools.get_telemetry_dashboard", return_value=net_dash),
    ):
        res = _run_ask_with_tool_calls(
            admin_client,
            "Baca grafik CPU Portal Pantai dan trafik Router Core 6 jam terakhir",
            [
                {
                    "id": "call_web",
                    "name": "read_web_telemetry_chart",
                    "args": {"device_id": web_id, "range_key": "6h"},
                },
                {
                    "id": "call_net",
                    "name": "read_network_telemetry_chart",
                    "args": {"device_id": router_id, "range_key": "6h"},
                },
            ],
            "CPU Portal Pantai sempat memuncak ke 92% dan trafik Router Core stabil.",
        )

    assert res.status_code == 200
    body = res.json()
    assert len(body["tool_steps"]) == 2
    assert len(body["charts"]) == 2
    assert body["charts"][0]["link_href"] == f"/website?device={web_id}"
    assert body["charts"][1]["link_href"] == f"/telemetri?device={router_id}&range=6h"

    detail = admin_client.get(f"/api/v1/ai/chat/sessions/{body['session_id']}").json()
    assistant_msg = detail["messages"][-1]
    assert len(assistant_msg["tool_steps"]) == 2
    assert len(assistant_msg["charts"]) == 2


def test_hitl_crud_web_and_device_with_secret_masking(admin_client):
    with SessionLocal() as db:
        room_id, router_id, hv_id = _seed_topology(db)

    # 1. Propose create web service (BELUM masuk tabel devices sampai disetujui)
    res_web = _run_ask_with_tool_calls(
        admin_client,
        "Tambahkan website Portal Data Linux IP 10.0.2.50",
        [
            {
                "id": "c_web",
                "name": "propose_create_web_service",
                "args": {
                    "web_name": "Portal Data",
                    "kind": "linux_server",
                    "parent_device_id": hv_id,
                    "address": "10.0.2.50",
                },
            }
        ],
        "Saya sudah menyiapkan kartu konfirmasi untuk menambahkan Portal Data.",
    )
    assert res_web.status_code == 200
    web_action = res_web.json()["pending_actions"][0]
    assert web_action["status"] == "pending"

    with SessionLocal() as db:
        assert db.scalar(select(Device).where(Device.name == "Portal Data")) is None

    # Setujui pembuatan website
    confirm_web = admin_client.post(f"/api/v1/ai/actions/{web_action['id']}/confirm")
    assert confirm_web.status_code == 200
    assert confirm_web.json()["mutated"] is True
    web_id = confirm_web.json()["device_id"]
    assert web_id is not None

    # Konfirmasi ulang harus ditolak 409
    assert admin_client.post(f"/api/v1/ai/actions/{web_action['id']}/confirm").status_code == 409

    # 2. Propose create switch dengan kredensial SNMP rahasia -> harus disamarkan di response
    res_sw = _run_ask_with_tool_calls(
        admin_client,
        "Tambah switch lantai 1 port 24 SNMP community Rahasia123",
        [
            {
                "id": "c_sw",
                "name": "propose_create_device",
                "args": {
                    "name": "Switch Lantai 1",
                    "kind": "switch",
                    "address": "10.0.0.25",
                    "room_id": room_id,
                    "port_count": 24,
                    "uplink_type": "device",
                    "uplink_device_id": router_id,
                    "uplink_port_number": 2,
                    "prometheus_job": "snmp",
                    "credential_kind": "snmp_v2c",
                    "credential_name": "SNMP Switch L1",
                    "snmp_community": "Rahasia123",
                },
            }
        ],
        "Kartu konfirmasi tambah Switch Lantai 1 sudah disiapkan.",
    )
    assert res_sw.status_code == 200
    sw_actions_text = json.dumps(res_sw.json()["pending_actions"], ensure_ascii=False)
    assert "Rahasia123" not in sw_actions_text
    assert "••••••••" in sw_actions_text

    sw_action_id = res_sw.json()["pending_actions"][0]["id"]
    with SessionLocal() as db:
        raw_pending = db.get(AiPendingAction, sw_action_id)
        assert raw_pending is not None
        assert "Rahasia123" not in raw_pending.payload_json
        assert "encrypted_credential" in raw_pending.payload_json

    confirm_sw = admin_client.post(f"/api/v1/ai/actions/{sw_action_id}/confirm")
    assert confirm_sw.status_code == 200
    assert confirm_sw.json()["mutated"] is True
    sw_id = confirm_sw.json()["device_id"]

    # 3. Propose update device lalu Batalkan -> DB tidak berubah
    res_upd = _run_ask_with_tool_calls(
        admin_client,
        "Ubah nama Switch Lantai 1 menjadi Switch L1 Baru",
        [
            {
                "id": "c_upd",
                "name": "propose_update_device",
                "args": {"device_id": sw_id, "name": "Switch L1 Baru"},
            }
        ],
        "Silakan konfirmasi perubahan nama switch.",
    )
    upd_action_id = res_upd.json()["pending_actions"][0]["id"]
    cancel_res = admin_client.post(f"/api/v1/ai/actions/{upd_action_id}/cancel")
    assert cancel_res.status_code == 200
    assert cancel_res.json()["mutated"] is False
    assert cancel_res.json()["action"]["status"] == "cancelled"

    with SessionLocal() as db:
        assert db.get(Device, sw_id).name == "Switch Lantai 1"

    # 4. Propose delete hypervisor yg masih punya VM aktif -> ditolak dry-run!
    res_del_hv = _run_ask_with_tool_calls(
        admin_client,
        "Hapus server fisik Host ESXi 01",
        [
            {
                "id": "c_del_hv",
                "name": "propose_delete_device_or_web",
                "args": {"device_id": hv_id},
            }
        ],
        "Tidak dapat menghapus karena masih ada VM aktif.",
    )
    assert res_del_hv.json()["pending_actions"] == []
    assert res_del_hv.json()["tool_steps"][0]["status"] == "failed"

    # 5. Propose delete website -> setujui -> terhapus
    res_del_web = _run_ask_with_tool_calls(
        admin_client,
        "Hapus website Portal Data",
        [
            {
                "id": "c_del_web",
                "name": "propose_delete_device_or_web",
                "args": {"device_id": web_id, "reason": "Uji selesai"},
            }
        ],
        "Silakan setujui penghapusan Portal Data.",
    )
    del_action_id = res_del_web.json()["pending_actions"][0]["id"]
    confirm_del = admin_client.post(f"/api/v1/ai/actions/{del_action_id}/confirm")
    assert confirm_del.status_code == 200
    assert confirm_del.json()["mutated"] is True
    with SessionLocal() as db:
        archived_web = db.get(Device, web_id)
        assert archived_web is not None
        assert archived_web.archived_at is not None
        assert archived_web.is_active is False
        assert db.scalar(select(User)) is not None


def test_dry_run_rejects_switch_without_port_count(admin_client):
    with SessionLocal() as db:
        room_id, router_id, _ = _seed_topology(db)

    res = _run_ask_with_tool_calls(
        admin_client,
        "Tambah switch tanpa jumlah port",
        [
            {
                "id": "bad_sw",
                "name": "propose_create_device",
                "args": {
                    "name": "Switch Invalid",
                    "kind": "switch",
                    "address": "10.0.0.99",
                    "room_id": room_id,
                    "uplink_type": "device",
                    "uplink_device_id": router_id,
                    "uplink_port_number": 3,
                },
            }
        ],
        "Jumlah port wajib diisi untuk perangkat jaringan.",
    )
    assert res.status_code == 200
    assert res.json()["pending_actions"] == []
    assert res.json()["tool_steps"][0]["status"] == "failed"
    with SessionLocal() as db:
        assert db.scalar(select(Device).where(Device.name == "Switch Invalid")) is None
