"""Konfigurasi klien model bahasa LLM pada OpenRouter."""

from functools import lru_cache
import threading

import httpx
from langchain_openai import ChatOpenAI

from ai.embeddings import validate_openrouter_key
from core.config import settings

_llm_http_lock = threading.Lock()
_llm_http_client: httpx.AsyncClient | None = None


def _get_llm_http_client() -> httpx.AsyncClient:
    global _llm_http_client
    with _llm_http_lock:
        if _llm_http_client is None or _llm_http_client.is_closed:
            _llm_http_client = httpx.AsyncClient(
                limits=httpx.Limits(
                    max_connections=100,
                    max_keepalive_connections=settings.openrouter_max_keepalive_connections,
                    keepalive_expiry=30.0,
                ),
                timeout=httpx.Timeout(
                    timeout=settings.external_http_timeout,
                    connect=10.0,
                    pool=15.0,
                ),
            )
        return _llm_http_client


@lru_cache(maxsize=4)
def _build_chat_llm(api_key: str, model: str, base_url: str) -> ChatOpenAI:
    return ChatOpenAI(
        api_key=api_key,
        model=model,
        base_url=base_url,
        temperature=0.2,
        http_async_client=_get_llm_http_client(),
        default_headers={
            "HTTP-Referer": "http://localhost:8080",
            "X-Title": "Monitora AI Assistant",
        },
    )


def get_chat_llm() -> ChatOpenAI:
    api_key = validate_openrouter_key()
    return _build_chat_llm(
        api_key=api_key,
        model=settings.openrouter_chat_model,
        base_url=settings.openrouter_base_url,
    )
