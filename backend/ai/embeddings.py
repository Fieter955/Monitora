"""Konfigurasi klien embedding melalui endpoint OpenRouter yang kompatibel dengan OpenAI."""

from functools import lru_cache
import threading

import httpx
from langchain_openai import OpenAIEmbeddings

from core.config import settings
from core.exceptions import ServiceUnavailableError

_embeddings_http_lock = threading.Lock()
_embeddings_http_client: httpx.AsyncClient | None = None


def _get_embeddings_http_client() -> httpx.AsyncClient:
    global _embeddings_http_client
    with _embeddings_http_lock:
        if _embeddings_http_client is None or _embeddings_http_client.is_closed:
            _embeddings_http_client = httpx.AsyncClient(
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
        return _embeddings_http_client


def validate_openrouter_key() -> str:
    key = settings.openrouter_api_key.strip()
    if not key or key.startswith("replace-"):
        raise ServiceUnavailableError(
            "OPENROUTER_API_KEY belum dikonfigurasi pada environment backend."
        )
    return key


@lru_cache(maxsize=4)
def _build_embeddings(api_key: str, model: str, base_url: str) -> OpenAIEmbeddings:
    return OpenAIEmbeddings(
        api_key=api_key,
        model=model,
        base_url=base_url,
        http_async_client=_get_embeddings_http_client(),
        default_headers={
            "HTTP-Referer": "http://localhost:8080",
            "X-Title": "Monitora AI Assistant",
        },
    )


def get_embeddings_client() -> OpenAIEmbeddings:
    api_key = validate_openrouter_key()
    return _build_embeddings(
        api_key=api_key,
        model=settings.openrouter_embedding_model,
        base_url=settings.openrouter_base_url,
    )
