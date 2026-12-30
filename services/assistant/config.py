"""Configuration of the assistant service: environment variables only (nothing hard-coded, no secret in code).

Secrets come from files when NAME_FILE is set (secret_env.py): GEMINI_API_KEY, JWT_SECRET.

    PORT                      HTTP port (8000)
    JWT_SECRET                the secret the identity service signs tokens with (the assistant checks every token itself)
    PLATFORM_API_URL          base URL of the platform's gateway, e.g. http://gateway:8080 (the tools call it with the user's token)
    DATA_DIR                  writable directory: sessions database, vector index, embedding cache (/data)
    CORPUS_PATH               knowledge snapshots (JSON lines, comma-separated): corpus/knowledge.jsonl (scripts/build_corpus.py) and corpus/papers.jsonl (scripts/ingest_papers.py)
    GEMINI_API_KEY            key from Google AI Studio; without it the assistant answers from the knowledge base only
    GEMINI_BASE_URL           https://generativelanguage.googleapis.com/v1beta
    LLM_MODEL_FAST / _MAIN / _STRONG     model IDs for classification and planning / ordinary answers / hard questions
    LLM_MODEL_FALLBACKS       comma-separated model IDs tried when the chosen one fails
    LLM_PRICES                optional JSON {"model-id": {"input": usd_per_million_tokens, "output": usd_per_million_tokens}};
                              without it the cost metric stays at zero (no price is assumed)
    EMBEDDING_BACKEND         local (offline LSA, default) | gemini
    EMBEDDING_MODEL, EMBEDDING_DIM      for the gemini backend
    QDRANT_URL                optional: a Qdrant server; without it the embedded (local) mode stores the index in DATA_DIR
    RATE_PER_MINUTE, DAILY_TOKEN_BUDGET, MAX_CONCURRENT    abuse and cost limits per user / for the service
    MAX_IMAGE_BYTES           maximum decoded size of an image attached to a chat message (2,000,000 = 2 MB)
    RETENTION_DAYS            conversations not touched for this many days are deleted at start (90)
    LOG_CONTENT               1 = write message text into the log (debugging only; default 0: metadata and digests only)
    OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_SERVICE_NAME, LOKI_URL, LOG_LEVEL   observability (observability.py)
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from typing import Mapping, Tuple

DEFAULT_GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"
# Model IDs as listed on https://ai.google.dev/gemini-api/docs/models (a stored copy of 1-2 November 2026, not re-read on the
# day of writing: check them with scripts/check_models.py and your key before the first real run).
DEFAULT_FAST = "gemini-3.5-flash-lite"
DEFAULT_MAIN = "gemini-3-flash-preview"
DEFAULT_STRONG = "gemini-3-flash-preview"
DEFAULT_FALLBACKS = "gemini-3.1-flash-lite"


class ConfigError(ValueError):
    pass


def _number(env: Mapping[str, str], name: str, default, cast, low=None, high=None):
    raw = env.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = cast(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be a number, got {raw!r}") from exc
    if (low is not None and value < low) or (high is not None and value > high):
        raise ConfigError(f"{name} must be between {low} and {high}, got {value}")
    return value


def _prices(raw: str) -> dict:
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return {str(model): (float(p["input"]), float(p["output"])) for model, p in data.items()}
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise ConfigError('LLM_PRICES must be JSON like {"model": {"input": 0.1, "output": 0.4}}') from exc


@dataclass(frozen=True)
class Config:
    port: int = 8000
    jwt_secret: str = ""
    platform_api_url: str = "http://gateway:8080"
    data_dir: str = "/data"
    corpus_path: str = "corpus/knowledge.jsonl,corpus/papers.jsonl"
    gemini_api_key: str = ""
    gemini_base_url: str = DEFAULT_GEMINI_BASE
    model_fast: str = DEFAULT_FAST
    model_main: str = DEFAULT_MAIN
    model_strong: str = DEFAULT_STRONG
    model_fallbacks: Tuple[str, ...] = tuple(DEFAULT_FALLBACKS.split(","))
    prices: dict = field(default_factory=dict)  # model -> (usd per 1M input tokens, usd per 1M output tokens)
    embedding_backend: str = "local"
    embedding_model: str = "gemini-embedding-001"
    embedding_dim: int = 768
    qdrant_url: str = ""
    llm_timeout_s: float = 25.0
    llm_attempts: int = 2           # tries per model for a transient error before the next model is used
    model_rpm: int = 10             # client-side requests per minute per model (a cautious default: check the quota of your own key in AI Studio)
    breaker_failures: int = 3       # consecutive failures that open the breaker of a model
    breaker_cooldown_s: float = 60.0
    max_message_chars: int = 4000
    max_output_tokens: int = 2048
    thinking_level: str = ""        # "" = the model's own default; minimal | low | medium | high (LLM_THINKING_LEVEL)
    history_turns: int = 8          # last turns sent verbatim; older ones are summarised
    context_budget_chars: int = 9000
    top_k: int = 6
    min_relevance: float = 0.45     # chosen on 22 December 2026 on the labelled and off-topic question sets, papers included; later runs can choose a slightly different value (docs/ai-assistant/evidence/retrieval-eval-local.md)
    rate_per_minute: int = 20
    daily_token_budget: int = 200_000
    max_concurrent: int = 16
    tool_timeout_s: float = 6.0
    cache_ttl_s: int = 3600
    cache_size: int = 256
    max_upload_bytes: int = 2_000_000
    max_image_bytes: int = 2_000_000
    retention_days: int = 90
    log_content: bool = False
    staff_roles: Tuple[str, ...] = ("curator", "admin")

    @property
    def llm_enabled(self) -> bool:
        return bool(self.gemini_api_key)

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "Config":
        env = os.environ if env is None else env
        backend = env.get("EMBEDDING_BACKEND", "local")
        if backend not in ("local", "gemini"):
            raise ConfigError(f"EMBEDDING_BACKEND must be 'local' or 'gemini', got {backend!r}")
        fallbacks = tuple(m.strip() for m in env.get("LLM_MODEL_FALLBACKS", DEFAULT_FALLBACKS).split(",") if m.strip())
        return cls(
            port=_number(env, "PORT", 8000, int, 1, 65535),
            jwt_secret=env.get("JWT_SECRET", ""),
            platform_api_url=env.get("PLATFORM_API_URL", "http://gateway:8080").rstrip("/"),
            data_dir=env.get("DATA_DIR", "/data"),
            corpus_path=env.get("CORPUS_PATH", "corpus/knowledge.jsonl,corpus/papers.jsonl"),
            gemini_api_key=env.get("GEMINI_API_KEY", "").strip(),
            gemini_base_url=env.get("GEMINI_BASE_URL", DEFAULT_GEMINI_BASE).rstrip("/"),
            model_fast=env.get("LLM_MODEL_FAST", DEFAULT_FAST),
            model_main=env.get("LLM_MODEL_MAIN", DEFAULT_MAIN),
            model_strong=env.get("LLM_MODEL_STRONG", DEFAULT_STRONG),
            model_fallbacks=fallbacks,
            prices=_prices(env.get("LLM_PRICES", "")),
            embedding_backend=backend,
            embedding_model=env.get("EMBEDDING_MODEL", "gemini-embedding-001"),
            embedding_dim=_number(env, "EMBEDDING_DIM", 768, int, 128, 3072),
            qdrant_url=env.get("QDRANT_URL", ""),
            llm_timeout_s=_number(env, "LLM_TIMEOUT_S", 25.0, float, 1, 120),
            llm_attempts=_number(env, "LLM_ATTEMPTS", 2, int, 1, 5),
            model_rpm=_number(env, "MODEL_RPM", 10, int, 1, 10_000),
            breaker_failures=_number(env, "BREAKER_FAILURES", 3, int, 1, 100),
            breaker_cooldown_s=_number(env, "BREAKER_COOLDOWN_S", 60.0, float, 1, 3600),
            max_message_chars=_number(env, "MAX_MESSAGE_CHARS", 4000, int, 50, 20_000),
            max_output_tokens=_number(env, "MAX_OUTPUT_TOKENS", 2048, int, 64, 8192),
            thinking_level=env.get("LLM_THINKING_LEVEL", "").strip().lower() if env.get("LLM_THINKING_LEVEL", "").strip().lower() in ("minimal", "low", "medium", "high") else "",
            history_turns=_number(env, "HISTORY_TURNS", 8, int, 1, 50),
            context_budget_chars=_number(env, "CONTEXT_BUDGET_CHARS", 9000, int, 1000, 100_000),
            top_k=_number(env, "TOP_K", 6, int, 1, 20),
            min_relevance=_number(env, "MIN_RELEVANCE", 0.45, float, 0, 1),
            rate_per_minute=_number(env, "RATE_PER_MINUTE", 20, int, 1, 10_000),
            daily_token_budget=_number(env, "DAILY_TOKEN_BUDGET", 200_000, int, 1000, 100_000_000),
            max_concurrent=_number(env, "MAX_CONCURRENT", 16, int, 1, 1000),
            tool_timeout_s=_number(env, "TOOL_TIMEOUT_S", 6.0, float, 0.5, 60),
            cache_ttl_s=_number(env, "CACHE_TTL_S", 3600, int, 0, 86_400),
            cache_size=_number(env, "CACHE_SIZE", 256, int, 0, 100_000),
            max_upload_bytes=_number(env, "MAX_UPLOAD_BYTES", 2_000_000, int, 1000, 50_000_000),
            max_image_bytes=_number(env, "MAX_IMAGE_BYTES", 2_000_000, int, 1000, 10_000_000),
            retention_days=_number(env, "RETENTION_DAYS", 90, int, 1, 3650),
            log_content=env.get("LOG_CONTENT", "0") == "1",
        )
