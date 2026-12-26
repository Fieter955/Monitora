from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from ai.chunker import split_document_by_subheadings
from ai.prompts import SYSTEM_PROMPT
from db.session import SessionLocal
from schemas.monitoring import AlertRead
from services.ai_live_context import build_live_monitora_context


def test_builtin_knowledge_chunks_are_natural_and_concise():
    kb_path = Path(__file__).resolve().parent.parent / "ai" / "knowledge" / "monitora_features.md"
    raw = kb_path.read_bytes()
    text = raw.decode("utf-8")

    assert "/topologi" not in text
    assert "Jalur Koneksi" not in text
    assert "Asisten AI Agentic" in text
    assert "Piter" in text

    chunks = split_document_by_subheadings(kb_path.name, raw)
    assert len(chunks) >= 9
    joined = "\n".join(str(c["content"]) for c in chunks)
    assert "**Apa:**" not in joined
    assert "**Gimana:**" not in joined
    assert "**Kenapa:**" not in joined


def test_system_prompt_piter_identity_and_concise_natural_rules():
    assert "Piter" in SYSTEM_PROMPT
    assert "Nama saya Piter" in SYSTEM_PROMPT
    assert "Saya adalah Piter" in SYSTEM_PROMPT
    assert "DILARANG" in SYSTEM_PROMPT
    assert "Pit" in SYSTEM_PROMPT
    assert "Ter" in SYSTEM_PROMPT
    assert "DILARANG KERAS** menyebut, memberi tahu, atau menawarkan panggilan" in SYSTEM_PROMPT
    assert "Aturan Rekomendasi Konsultatif" in SYSTEM_PROMPT
    assert "rencana perubahan/upgrade server" in SYSTEM_PROMPT
    assert "aplikasi Monitora" in SYSTEM_PROMPT
    assert "mencakup **Apa**, **Gimana**, dan **Kenapa**" not in SYSTEM_PROMPT
    assert "HANYA ketika pengguna bertanya" in SYSTEM_PROMPT
    assert "2–4 kalimat singkat" in SYSTEM_PROMPT


def test_ai_endpoints_require_admin(viewer_client):
    assert viewer_client.get("/api/v1/ai/chat/sessions").status_code == 403
    assert viewer_client.get("/api/v1/ai/documents").status_code == 403
    res = viewer_client.post("/api/v1/ai/chat/ask", json={"question": "Apa itu Monitora?"})
    assert res.status_code == 403
    assert viewer_client.post("/api/v1/ai/actions/1/confirm").status_code == 403
    assert viewer_client.post("/api/v1/ai/actions/1/cancel").status_code == 403


def test_live_context_includes_active_alert_and_playbook(admin_client):
    assert admin_client.get("/api/v1/alerts/playbooks").status_code == 200

    fake_alert = AlertRead(
        name="Perangkat jaringan tidak terjangkau",
        alert_code="PerangkatJaringanTidakTerjangkau",
        severity="critical",
        state="firing",
        instance="192.168.0.10",
        summary="Switch Core tidak merespons SNMP",
        active_since=datetime.now(UTC),
        device_id=None,
    )

    with (
        patch("services.ai_live_context.get_alerts", return_value=[fake_alert]),
        patch(
            "services.ai_live_context.get_monitoring_summary",
            side_effect=RuntimeError("prometheus off"),
        ),
    ):
        with SessionLocal() as db:
            context = build_live_monitora_context(db)

    assert "PerangkatJaringanTidakTerjangkau" in context
    assert "Opsi Penyelesaian:" in context
    assert "Periksa sumber daya listrik" in context


def test_admin_can_ask_assistant_and_persist_session(admin_client):
    fake_vector = [0.01] * 1536
    fake_llm_response = MagicMock()
    fake_llm_response.content = (
        "Untuk alert PerangkatJaringanTidakTerjangkau, ikuti Panduan & Opsi Penyelesaian di /alert."
    )
    fake_llm_response.tool_calls = []

    fake_llm = MagicMock()
    fake_llm.bind_tools = MagicMock(return_value=fake_llm)
    fake_llm.ainvoke = AsyncMock(return_value=fake_llm_response)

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
        ask_res = admin_client.post(
            "/api/v1/ai/chat/ask",
            json={"question": "Apa yang harus dilakukan terhadap alert aktif saat ini?"},
        )
        assert ask_res.status_code == 200
        body = ask_res.json()
        assert body["session_id"] > 0
        assert "Panduan & Opsi Penyelesaian" in body["answer"]
        assert len(body["sources"]) > 0
        assert body["tool_steps"] == []
        assert body["charts"] == []
        assert body["pending_actions"] == []

        sessions_res = admin_client.get("/api/v1/ai/chat/sessions")
        assert sessions_res.status_code == 200
        assert any(s["id"] == body["session_id"] for s in sessions_res.json())

        detail_res = admin_client.get(f"/api/v1/ai/chat/sessions/{body['session_id']}")
        assert detail_res.status_code == 200
        assert len(detail_res.json()["messages"]) == 2

        docs_res = admin_client.get("/api/v1/ai/documents")
        assert docs_res.status_code == 200
        builtin_docs = [d for d in docs_res.json() if d["source_type"] == "builtin"]
        assert len(builtin_docs) == 1
        assert builtin_docs[0]["filename"] == "Panduan Fitur Aplikasi Monitora"
        assert "Apa, Gimana, Kenapa" not in builtin_docs[0]["filename"]
