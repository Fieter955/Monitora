"""Orkestrasi pipeline Hybrid RAG + Live Context Monitora menggunakan LangGraph."""

from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from ai.live_context import build_live_monitora_context
from ai.llm import get_chat_llm
from ai.prompts import build_rag_messages
from ai.vectorstore import embed_query, search_similar_chunks_sync
from core.config import settings
from core.exceptions import ServiceUnavailableError
from schemas.ai_rag import SourceChunk


class MonitoraRAGState(TypedDict):
    question: str
    history: list[dict]
    live_context: str
    retrieved_chunks: list[SourceChunk]
    answer: str


async def run_monitora_rag_pipeline(
    db: Session,
    question: str,
    history: list[dict] | None = None,
) -> tuple[str, list[SourceChunk]]:
    """Menjalankan graf LangGraph (live_context -> retrieve_rag -> generate) untuk satu pertanyaan."""

    async def fetch_live_node(_state: MonitoraRAGState) -> dict:
        live_text = build_live_monitora_context(db)
        return {"live_context": live_text}

    async def retrieve_node(state: MonitoraRAGState) -> dict:
        query_vector = await embed_query(state["question"])
        chunks = search_similar_chunks_sync(db, query_vector, top_k=settings.rag_top_k)
        return {"retrieved_chunks": chunks}

    async def generate_node(state: MonitoraRAGState) -> dict:
        messages = build_rag_messages(
            question=state["question"],
            chunks=state.get("retrieved_chunks", []),
            live_context=state.get("live_context", ""),
            history=state.get("history", []),
        )
        try:
            llm = get_chat_llm()
            response = await llm.ainvoke(messages)
            content = response.content if isinstance(response.content, str) else str(response.content)
            return {"answer": content.strip()}
        except ServiceUnavailableError:
            raise
        except Exception as exc:
            raise ServiceUnavailableError(f"Gagal menghasilkan jawaban dari OpenRouter: {exc}") from exc

    workflow = StateGraph(MonitoraRAGState)
    workflow.add_node("fetch_live", fetch_live_node)
    workflow.add_node("retrieve", retrieve_node)
    workflow.add_node("generate", generate_node)
    workflow.add_edge(START, "fetch_live")
    workflow.add_edge("fetch_live", "retrieve")
    workflow.add_edge("retrieve", "generate")
    workflow.add_edge("generate", END)

    graph = workflow.compile()
    final_state = await graph.ainvoke(
        {
            "question": question,
            "history": history or [],
            "live_context": "",
            "retrieved_chunks": [],
            "answer": "",
        }
    )
    return final_state["answer"], final_state["retrieved_chunks"]
