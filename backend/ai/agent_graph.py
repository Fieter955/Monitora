"""Orkestrasi Agentic AI berbasis LangGraph ReAct Tool-Calling Loop untuk Monitora."""

import logging
from collections.abc import Sequence
from typing import TypedDict

from langchain_core.messages import AIMessage, BaseMessage, ToolMessage
from langchain_core.tools import BaseTool
from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from ai.llm import get_chat_llm
from ai.prompts import build_agent_messages
from ai.vectorstore import embed_query, search_similar_chunks_sync
from core.config import settings
from core.exceptions import ServiceUnavailableError
from schemas.ai_rag import SourceChunk

logger = logging.getLogger(__name__)


class MonitoraAgentState(TypedDict):
    question: str
    history: list[dict]
    live_context: str
    retrieved_chunks: list[SourceChunk]
    messages: list[BaseMessage]
    iteration: int
    answer: str


def _extract_text_content(content: object) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("type") == "text":
                parts.append(str(item.get("text", "")))
        return "\n".join(p for p in parts if p).strip()
    return str(content).strip()


def _is_tool_unsupported_error(exc: Exception) -> bool:
    text = str(exc).lower()
    keywords = ("tool", "function call", "does not support", "unsupported")
    return any(k in text for k in keywords) and any(
        code in text for code in ("400", "404", "422", "not support", "invalid")
    )


async def run_monitora_agent(
    db: Session,
    question: str,
    live_context: str,
    history: list[dict] | None = None,
    tools: Sequence[BaseTool] | None = None,
    max_iterations: int = 6,
) -> tuple[str, list[SourceChunk]]:
    """Menjalankan graf LangGraph (retrieve_rag -> agent_reason <-> execute_tools)."""
    tool_list = list(tools or [])
    tool_map: dict[str, BaseTool] = {tool.name: tool for tool in tool_list}

    async def retrieve_rag_node(state: MonitoraAgentState) -> dict:
        query_vector = await embed_query(state["question"])
        chunks = await run_in_threadpool(
            search_similar_chunks_sync, db, query_vector, settings.rag_top_k
        )
        messages = build_agent_messages(
            question=state["question"],
            chunks=chunks,
            live_context=state["live_context"],
            history=state.get("history", []),
        )
        return {"retrieved_chunks": chunks, "messages": messages}

    async def agent_reason_node(state: MonitoraAgentState) -> dict:
        messages = list(state.get("messages", []))
        iteration = state.get("iteration", 0)
        can_use_tools = bool(tool_list) and iteration < max_iterations
        try:
            llm = get_chat_llm()
            if can_use_tools and hasattr(llm, "bind_tools"):
                try:
                    bound_llm = llm.bind_tools(tool_list)
                    response = await bound_llm.ainvoke(messages)
                except Exception as exc:
                    if _is_tool_unsupported_error(exc):
                        logger.warning(
                            "Model OpenRouter tidak mendukung tool calling, fallback ke RAG biasa: %s",
                            exc,
                        )
                        response = await llm.ainvoke(messages)
                    else:
                        raise
            else:
                response = await llm.ainvoke(messages)
        except ServiceUnavailableError:
            raise
        except Exception as exc:
            raise ServiceUnavailableError(
                f"Gagal menghasilkan jawaban dari OpenRouter: {exc}"
            ) from exc

        tool_calls = getattr(response, "tool_calls", None) or []
        ai_message = (
            response
            if isinstance(response, BaseMessage)
            else AIMessage(content=_extract_text_content(getattr(response, "content", response)))
        )
        updated_messages = [*messages, ai_message]
        next_iteration = iteration + 1

        if tool_calls and can_use_tools:
            return {"messages": updated_messages, "iteration": next_iteration}

        return {
            "messages": updated_messages,
            "iteration": next_iteration,
            "answer": _extract_text_content(getattr(response, "content", "")),
        }

    async def execute_tools_node(state: MonitoraAgentState) -> dict:
        messages = list(state.get("messages", []))
        last_msg = messages[-1] if messages else None
        tool_calls = getattr(last_msg, "tool_calls", None) or []
        new_tool_messages: list[BaseMessage] = []

        # Wajib dieksekusi sekuensial agar satu SQLAlchemy Session sinkron tetap aman.
        for call in tool_calls:
            name = str(call.get("name", ""))
            call_id = str(call.get("id", name))
            args = call.get("args") or {}
            tool = tool_map.get(name)
            if tool is None:
                new_tool_messages.append(
                    ToolMessage(
                        content=f"Error: tool '{name}' tidak dikenali.",
                        tool_call_id=call_id,
                    )
                )
                continue
            try:
                if getattr(tool, "coroutine", None) is not None:
                    result = await tool.ainvoke(args)
                else:
                    result = await run_in_threadpool(tool.invoke, args)
                content = result if isinstance(result, str) else str(result)
            except Exception as exc:
                logger.warning("Tool '%s' gagal dieksekusi: %s", name, exc)
                content = f"Error saat menjalankan tool '{name}': {exc}"
            new_tool_messages.append(ToolMessage(content=content, tool_call_id=call_id))

        return {"messages": [*messages, *new_tool_messages]}

    def route_after_agent(state: MonitoraAgentState) -> str:
        messages = state.get("messages", [])
        if not messages:
            return END
        last_msg = messages[-1]
        tool_calls = getattr(last_msg, "tool_calls", None) or []
        if tool_calls and state.get("iteration", 0) <= max_iterations and not state.get("answer"):
            return "execute_tools"
        return END

    workflow = StateGraph(MonitoraAgentState)
    workflow.add_node("retrieve_rag", retrieve_rag_node)
    workflow.add_node("agent_reason", agent_reason_node)
    workflow.add_node("execute_tools", execute_tools_node)

    workflow.add_edge(START, "retrieve_rag")
    workflow.add_edge("retrieve_rag", "agent_reason")
    workflow.add_conditional_edges(
        "agent_reason",
        route_after_agent,
        {"execute_tools": "execute_tools", END: END},
    )
    workflow.add_edge("execute_tools", "agent_reason")

    graph = workflow.compile()
    final_state = await graph.ainvoke(
        {
            "question": question,
            "history": history or [],
            "live_context": live_context,
            "retrieved_chunks": [],
            "messages": [],
            "iteration": 0,
            "answer": "",
        }
    )
    return final_state["answer"], final_state["retrieved_chunks"]
