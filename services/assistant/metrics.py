"""Prometheus metrics of the assistant (scraped from /metrics; dashboard deploy/grafana/dashboards/exo-assistant.json, alerts in
deploy/prometheus/rules.yml). Labels are bounded sets (intent, topic, outcome, model ID, tool name): never user text or identifiers.
The cost metric counts only for models with a price in LLM_PRICES; without a configured price it stays at zero (no price is assumed).
"""
from __future__ import annotations

from prometheus_client import Counter, Gauge, Histogram

from llm import Hooks

REQUESTS = Counter("exo_assistant_requests_total", "Chat requests by intent and outcome", ["intent", "outcome"])
REQUEST_SECONDS = Histogram("exo_assistant_request_seconds", "Time from request to the end of the answer", ["intent"],
                            buckets=(0.05, 0.1, 0.25, 0.5, 1, 2, 4, 6, 10, 20, 30))
TOPICS = Counter("exo_assistant_topic_total", "Requests by topic", ["topic"])
LLM_CALLS = Counter("exo_assistant_llm_calls_total", "Model calls by model and outcome", ["model", "outcome"])
LLM_SECONDS = Histogram("exo_assistant_llm_seconds", "Duration of model calls", ["model"], buckets=(0.25, 0.5, 1, 2, 4, 8, 16, 30))
TOKENS = Counter("exo_assistant_tokens_total", "Tokens reported by the model API", ["model", "direction"])
COST = Counter("exo_assistant_cost_usd_total", "Estimated cost of model calls with the prices in LLM_PRICES", ["model"])
FALLBACKS = Counter("exo_assistant_llm_fallbacks_total", "Answers given by a fallback model", ["from_model", "to_model"])
BREAKERS_OPEN = Gauge("exo_assistant_models_unavailable", "Models whose circuit breaker is open")
DEGRADED = Counter("exo_assistant_degraded_answers_total", "Answers without a model (knowledge-base passages only)", ["reason"])
TOOL_CALLS = Counter("exo_assistant_tool_calls_total", "Tool calls by tool and outcome", ["tool", "outcome"])
RETRIEVAL_SECONDS = Histogram("exo_assistant_retrieval_seconds", "Knowledge-base search time", buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2))
RETRIEVED = Histogram("exo_assistant_retrieved_passages", "Passages above the relevance threshold per request", buckets=(0, 1, 2, 3, 4, 5, 6, 8, 10))
BLOCKED = Counter("exo_assistant_blocked_total", "Requests refused before a model call", ["reason"])
INJECTION = Counter("exo_assistant_injection_detected_total", "Prompt-injection signals by category and place", ["category", "where"])
CACHE = Counter("exo_assistant_cache_total", "Answer cache lookups", ["result"])
FEEDBACK = Counter("exo_assistant_feedback_total", "User ratings of answers", ["rating"])
ACTIVE = Gauge("exo_assistant_active_requests", "Chat requests in progress")
KNOWLEDGE_CHUNKS = Gauge("exo_assistant_knowledge_chunks", "Passages in the knowledge base")
IMAGE_REQUESTS = Counter("exo_assistant_image_requests_total", "Chat requests with an attached image by media type and outcome", ["media_type", "outcome"])


class MetricsHooks(Hooks):
    def __init__(self, prices: dict):
        self.prices = prices

    def call(self, model: str, outcome: str, seconds: float) -> None:
        LLM_CALLS.labels(model, outcome).inc()
        LLM_SECONDS.labels(model).observe(max(0.0, seconds))

    def tokens(self, model: str, input_tokens: int, output_tokens: int) -> None:
        TOKENS.labels(model, "input").inc(input_tokens)
        TOKENS.labels(model, "output").inc(output_tokens)
        if model in self.prices:
            price_in, price_out = self.prices[model]
            COST.labels(model).inc((input_tokens * price_in + output_tokens * price_out) / 1_000_000)

    def fallback(self, from_model: str, to_model: str) -> None:
        FALLBACKS.labels(from_model, to_model).inc()
