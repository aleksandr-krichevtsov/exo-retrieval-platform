"""Integration with the language model, kept apart from the business logic (orchestrator.py).

    GeminiClient   one HTTP client for the Gemini API (generateContent, streamGenerateContent, embedContent, models list);
                   the key travels in the x-goog-api-key header, never in a URL, a log line or an error message
    ModelRouter    picks a model for a tier (fast / main / strong), applies a client-side rate limit per model, retries a
                   transient failure with backoff, opens a circuit breaker after repeated failures and falls back to the
                   next model of the chain; raises LlmUnavailable when the whole chain failed

Wire format (REST, v1beta): POST {base}/models/{model}:generateContent with {systemInstruction, contents[{role, parts[{text}|{inlineData}]}],
generationConfig{temperature, maxOutputTokens, responseMimeType}}; the answer is read from candidates[0].content.parts[].text,
the usage from usageMetadata, a refusal from promptFeedback.blockReason or finishReason. The documentation pages of the
function-calling feature available when this was written describe a different API (Interactions), so tools are NOT called through
the model's native function calling: the planner returns JSON that tools.py validates (see docs/ai-assistant/README.md).
This module was tested against a fake server built from the documented shape, not against the live API.
"""
from __future__ import annotations

import asyncio
import json
import random
import time
from dataclasses import dataclass
from typing import AsyncIterator, Callable, Dict, List, Optional, Sequence, Tuple, Union

import httpx

from observability import log


@dataclass
class LlmRequest:
    system: str
    turns: List[Tuple[str, str]]          # ("user" | "model", text); the last one is the user's
    max_output_tokens: int = 1024
    temperature: float = 0.2
    json_mode: bool = False
    images: Tuple[Tuple[str, str], ...] = ()  # optional (mime_type, base64_data) parts attached to the last user turn


@dataclass
class LlmResponse:
    text: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    finish_reason: str = "STOP"
    thought_tokens: int = 0               # usageMetadata.thoughtsTokenCount: tokens spent thinking, not shown (0 when the API does not report it)
    fallback_from: Optional[str] = None   # the model that failed first, when a fallback answered


class LlmError(Exception):
    pass


class LlmTransient(LlmError):
    """Timeout, network error, 5xx, empty answer: worth a retry and, after that, the next model."""


class LlmTimeout(LlmTransient):
    """The model did not answer within the time limit: the same model is not asked again, the next one is (a slow model is usually an overloaded one)."""


class LlmRateLimited(LlmError):
    def __init__(self, message: str, retry_after: Optional[float] = None):
        super().__init__(message)
        self.retry_after = retry_after


class LlmModelUnavailable(LlmError):
    """The model does not exist for this key (404), the request is refused for it (400, 403): try the next model, do not retry."""


class LlmAuth(LlmError):
    """The key is missing or rejected: no model will work."""


class LlmBlocked(LlmError):
    """The model's safety system refused the request or the answer."""


class LlmUnavailable(Exception):
    def __init__(self, reasons: Dict[str, str]):
        super().__init__("; ".join(f"{m}: {r}" for m, r in reasons.items()) or "no model configured")
        self.reasons = reasons


def _merge_turns(turns: Sequence[Tuple[str, str]]) -> List[dict]:
    """The API wants alternating roles starting with the user: consecutive turns of one role are joined."""
    merged: List[List] = []
    for role, text in turns:
        role = "model" if role in ("model", "assistant") else "user"
        if merged and merged[-1][0] == role:
            merged[-1][1] += "\n\n" + text
        else:
            merged.append([role, text])
    while merged and merged[0][0] != "user":
        merged.pop(0)
    return [{"role": r, "parts": [{"text": t}]} for r, t in merged]


def build_body(req: LlmRequest, thinking_level: str = "") -> dict:
    config = {"temperature": req.temperature, "maxOutputTokens": req.max_output_tokens}
    if thinking_level:  # only when LLM_THINKING_LEVEL is set; the field name is checked live by scripts/diagnose_generation.py
        config["thinkingConfig"] = {"thinkingLevel": thinking_level}
    if req.json_mode:
        config["responseMimeType"] = "application/json"
    contents = _merge_turns(req.turns)
    if req.images and contents and contents[-1]["role"] == "user":
        for mime_type, b64_data in req.images:
            contents[-1]["parts"].append({"inlineData": {"mimeType": mime_type, "data": b64_data}})
    return {"systemInstruction": {"parts": [{"text": req.system}]}, "contents": contents, "generationConfig": config}


def _error_message(response: httpx.Response) -> str:
    try:
        error = response.json().get("error", {})
        return f"{error.get('status', response.status_code)}: {str(error.get('message', ''))[:200]}"
    except (ValueError, AttributeError):
        return f"HTTP {response.status_code}"


def raise_for_status(response: httpx.Response) -> None:
    code = response.status_code
    if code < 400:
        return
    message = _error_message(response)
    if code == 429:
        header = response.headers.get("retry-after")
        raise LlmRateLimited(message, float(header) if header and header.replace(".", "", 1).isdigit() else None)
    if code in (401, 403) or (code == 400 and "api key" in message.lower()):
        raise LlmAuth(message)
    if code in (400, 404):
        raise LlmModelUnavailable(message)
    raise LlmTransient(message)  # 5xx, 408 and anything else unexpected


def parse_response(model: str, data: dict) -> LlmResponse:
    feedback = data.get("promptFeedback") or {}
    if feedback.get("blockReason"):
        raise LlmBlocked(f"prompt blocked: {feedback['blockReason']}")
    candidates = data.get("candidates") or []
    if not candidates:
        raise LlmTransient("the model returned no candidates")
    candidate = candidates[0]
    reason = candidate.get("finishReason", "STOP")
    if reason in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"):
        raise LlmBlocked(f"answer blocked: {reason}")
    text = "".join(part.get("text", "") for part in (candidate.get("content") or {}).get("parts", []))
    if not text.strip():
        raise LlmTransient(f"empty answer (finish reason {reason})")
    usage = data.get("usageMetadata") or {}
    return LlmResponse(text=text, model=model, input_tokens=int(usage.get("promptTokenCount", 0)),
                       output_tokens=int(usage.get("candidatesTokenCount", 0)), finish_reason=reason,
                       thought_tokens=int(usage.get("thoughtsTokenCount", 0)))


class GeminiClient:
    def __init__(self, api_key: str, base_url: str, timeout_s: float = 25.0, http: Optional[httpx.AsyncClient] = None, thinking_level: str = ""):
        self.thinking_level = thinking_level
        self.base = base_url.rstrip("/")
        self.timeout = timeout_s
        self._headers = {"x-goog-api-key": api_key, "content-type": "application/json"}
        self.http = http or httpx.AsyncClient(timeout=httpx.Timeout(timeout_s, connect=5.0))

    async def aclose(self) -> None:
        await self.http.aclose()

    async def _post(self, url: str, body: dict) -> dict:
        try:
            response = await self.http.post(url, json=body, headers=self._headers)
        except httpx.TimeoutException as exc:
            raise LlmTimeout("timeout") from exc
        except httpx.HTTPError as exc:
            raise LlmTransient(f"network error: {type(exc).__name__}") from exc
        raise_for_status(response)
        try:
            return response.json()
        except ValueError as exc:
            raise LlmTransient("the answer is not JSON") from exc

    async def generate(self, model: str, req: LlmRequest) -> LlmResponse:
        return parse_response(model, await self._post(f"{self.base}/models/{model}:generateContent", build_body(req, self.thinking_level)))

    async def stream(self, model: str, req: LlmRequest) -> AsyncIterator[Union[str, LlmResponse]]:
        """Yields text deltas, then one LlmResponse with the whole text and the usage."""
        url = f"{self.base}/models/{model}:streamGenerateContent?alt=sse"
        text, usage, reason = "", {}, "STOP"
        try:
            async with self.http.stream("POST", url, json=build_body(req, self.thinking_level), headers=self._headers) as response:
                if response.status_code >= 400:
                    await response.aread()
                    raise_for_status(response)
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    try:
                        chunk = json.loads(line[5:].strip())
                    except ValueError:
                        continue
                    if (chunk.get("promptFeedback") or {}).get("blockReason"):
                        raise LlmBlocked(f"prompt blocked: {chunk['promptFeedback']['blockReason']}")
                    for candidate in chunk.get("candidates") or []:
                        reason = candidate.get("finishReason", reason)
                        if reason in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"):
                            raise LlmBlocked(f"answer blocked: {reason}")
                        delta = "".join(p.get("text", "") for p in (candidate.get("content") or {}).get("parts", []))
                        if delta:
                            text += delta
                            yield delta
                    usage = chunk.get("usageMetadata") or usage
        except httpx.TimeoutException as exc:
            raise LlmTimeout("timeout") from exc
        except httpx.HTTPError as exc:
            raise LlmTransient(f"network error: {type(exc).__name__}") from exc
        if not text.strip():
            raise LlmTransient(f"empty answer (finish reason {reason})")
        yield LlmResponse(text=text, model=model, input_tokens=int(usage.get("promptTokenCount", 0)),
                          output_tokens=int(usage.get("candidatesTokenCount", 0)), finish_reason=reason,
                       thought_tokens=int(usage.get("thoughtsTokenCount", 0)))

    async def embed(self, model: str, texts: Sequence[str], task: str, dim: int) -> List[List[float]]:
        """task: "document" | "query". gemini-embedding-001 takes taskType; gemini-embedding-2 takes the task in the text
        (https://ai.google.dev/gemini-api/docs/embeddings, stored copy of 1 November 2026). Vectors are normalised here
        because only gemini-embedding-2 normalises shortened vectors itself."""
        import math
        requests = []
        for text in texts:
            item = {"model": f"models/{model}", "content": {"parts": [{"text": text}]}, "outputDimensionality": dim}
            if model.endswith("-001"):
                item["taskType"] = "RETRIEVAL_QUERY" if task == "query" else "RETRIEVAL_DOCUMENT"
            else:
                item["content"]["parts"][0]["text"] = (f"task: search result | query: {text}" if task == "query" else f"title: none | text: {text}")
            requests.append(item)
        data = await self._post(f"{self.base}/models/{model}:batchEmbedContents", {"requests": requests})
        vectors = []
        for entry in data.get("embeddings", []):
            values = [float(v) for v in entry.get("values", [])]
            norm = math.sqrt(sum(v * v for v in values)) or 1.0
            vectors.append([v / norm for v in values])
        if len(vectors) != len(texts):
            raise LlmTransient("the embedding answer has the wrong number of vectors")
        return vectors

    async def list_models(self) -> List[str]:
        try:
            response = await self.http.get(f"{self.base}/models?pageSize=200", headers=self._headers)
        except httpx.HTTPError as exc:
            raise LlmTransient(type(exc).__name__) from exc
        raise_for_status(response)
        return [m.get("name", "").removeprefix("models/") for m in response.json().get("models", [])]


# ---- routing, limits, breaker -----------------------------------------------------------------------------------

class TokenBucket:
    """Client-side limit of requests per minute for one model, so the service does not run into the provider's 429."""

    def __init__(self, per_minute: int, clock: Callable[[], float] = time.monotonic):
        self.capacity = float(per_minute)
        self.rate = per_minute / 60.0
        self.tokens = float(per_minute)
        self.clock = clock
        self.stamp = clock()

    def wait_time(self) -> float:
        now = self.clock()
        self.tokens = min(self.capacity, self.tokens + (now - self.stamp) * self.rate)
        self.stamp = now
        if self.tokens >= 1:
            self.tokens -= 1
            return 0.0
        return (1 - self.tokens) / self.rate


@dataclass
class ModelState:
    bucket: TokenBucket
    failures: int = 0
    open_until: float = 0.0
    last_error: str = ""


class Hooks:
    """Where the router reports what happened; the service plugs the Prometheus metrics in (metrics.py)."""

    def call(self, model: str, outcome: str, seconds: float) -> None: ...
    def tokens(self, model: str, input_tokens: int, output_tokens: int) -> None: ...
    def fallback(self, from_model: str, to_model: str) -> None: ...


class ModelRouter:
    MAX_LOCAL_WAIT_S = 2.0   # longer than this for the client-side limit: use the next model instead of waiting

    def __init__(self, client: GeminiClient, cfg, hooks: Optional[Hooks] = None, clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], "asyncio.Future"] = asyncio.sleep, rng: Optional[random.Random] = None):
        self.client, self.cfg, self.hooks = client, cfg, hooks or Hooks()
        self.clock, self.sleep, self.rng = clock, sleep, rng or random.Random()
        self.states: Dict[str, ModelState] = {}

    def state(self, model: str) -> ModelState:
        if model not in self.states:
            self.states[model] = ModelState(TokenBucket(self.cfg.model_rpm, self.clock))
        return self.states[model]

    def chain(self, tier: str) -> List[str]:
        c = self.cfg
        head = {"fast": [c.model_fast, c.model_main], "main": [c.model_main], "strong": [c.model_strong, c.model_main]}[tier]
        seen, out = set(), []
        for model in [*head, *c.model_fallbacks]:
            if model and model not in seen:
                seen.add(model)
                out.append(model)
        return out

    def snapshot(self) -> List[dict]:
        now = self.clock()
        names = dict.fromkeys(m for tier in ("fast", "main", "strong") for m in self.chain(tier))
        return [{"model": m, "breaker": "open" if self.state(m).open_until > now else "closed", "failures": self.state(m).failures,
                 "lastError": self.state(m).last_error or None} for m in names]

    def _usable(self, model: str, reasons: Dict[str, str]) -> bool:
        state = self.state(model)
        if state.open_until > self.clock():
            reasons[model] = f"circuit open ({state.last_error or 'repeated failures'})"
            return False
        wait = state.bucket.wait_time()
        if wait > self.MAX_LOCAL_WAIT_S:
            reasons[model] = "local rate limit"
            return False
        return True

    def _failed(self, model: str, error: Exception) -> None:
        state = self.state(model)
        state.failures += 1
        state.last_error = type(error).__name__ + ": " + str(error)[:120]
        if state.failures >= self.cfg.breaker_failures:
            state.open_until = self.clock() + self.cfg.breaker_cooldown_s
            log("warn", "model circuit opened", model=model, cooldownSeconds=self.cfg.breaker_cooldown_s, error=state.last_error)

    def _succeeded(self, model: str) -> None:
        state = self.state(model)
        state.failures, state.open_until, state.last_error = 0, 0.0, ""

    def _log_fallback(self, used: str, reasons: Dict[str, str]) -> None:
        log("warn", "answered by a fallback model", model=used, reasons={k: v[:160] for k, v in reasons.items()})

    async def _backoff(self, attempt: int, retry_after: Optional[float]) -> None:
        await self.sleep(min(retry_after, 3.0) if retry_after else min(0.4 * 2 ** attempt, 3.0) * (0.75 + 0.5 * self.rng.random()))

    async def generate(self, tier: str, req: LlmRequest) -> LlmResponse:
        reasons: Dict[str, str] = {}
        first_failed: Optional[str] = None
        for model in self.chain(tier):
            if not self._usable(model, reasons):
                first_failed = first_failed or model
                continue
            for attempt in range(self.cfg.llm_attempts):
                started = self.clock()
                try:
                    response = await self.client.generate(model, req)
                except LlmBlocked:
                    self.hooks.call(model, "blocked", self.clock() - started)
                    raise
                except LlmAuth as exc:
                    self.hooks.call(model, "auth", self.clock() - started)
                    raise LlmUnavailable({model: f"key rejected ({exc})"}) from exc
                except LlmModelUnavailable as exc:
                    self.hooks.call(model, "unavailable", self.clock() - started)
                    reasons[model] = str(exc)
                    break
                except (LlmTransient, LlmRateLimited) as exc:
                    self.hooks.call(model, "rate_limited" if isinstance(exc, LlmRateLimited) else "error", self.clock() - started)
                    reasons[model] = f"{type(exc).__name__}: {exc}"
                    self._failed(model, exc)
                    if self.state(model).open_until > self.clock() or attempt + 1 >= self.cfg.llm_attempts or isinstance(exc, LlmTimeout):
                        break
                    if isinstance(exc, LlmRateLimited) and (exc.retry_after or 0) > 3.0:
                        break
                    await self._backoff(attempt, getattr(exc, "retry_after", None))
                    continue
                self._succeeded(model)
                self.hooks.call(model, "ok", self.clock() - started)
                self.hooks.tokens(model, response.input_tokens, response.output_tokens)
                if first_failed or reasons:
                    response.fallback_from = first_failed or next(iter(reasons))
                    self.hooks.fallback(response.fallback_from, model)
                    self._log_fallback(model, reasons)
                return response
            first_failed = first_failed or model
        raise LlmUnavailable(reasons)

    async def stream(self, tier: str, req: LlmRequest) -> AsyncIterator[Union[str, LlmResponse]]:
        """Like generate(), with text deltas. A failure after the first delta cannot be hidden from the reader, so it is raised;
        a failure before it falls back to the next model."""
        reasons: Dict[str, str] = {}
        first_failed: Optional[str] = None
        for model in self.chain(tier):
            if not self._usable(model, reasons):
                first_failed = first_failed or model
                continue
            started, emitted = self.clock(), False
            try:
                async for item in self.client.stream(model, req):
                    if isinstance(item, LlmResponse):
                        self._succeeded(model)
                        self.hooks.call(model, "ok", self.clock() - started)
                        self.hooks.tokens(model, item.input_tokens, item.output_tokens)
                        if first_failed or reasons:
                            item.fallback_from = first_failed or next(iter(reasons))
                            self.hooks.fallback(item.fallback_from, model)
                            self._log_fallback(model, reasons)
                    else:
                        emitted = True
                    yield item
                return
            except LlmBlocked:
                self.hooks.call(model, "blocked", self.clock() - started)
                raise
            except LlmAuth as exc:
                raise LlmUnavailable({model: f"key rejected ({exc})"}) from exc
            except (LlmTransient, LlmRateLimited, LlmModelUnavailable) as exc:
                self.hooks.call(model, "error", self.clock() - started)
                reasons[model] = f"{type(exc).__name__}: {exc}"
                if not isinstance(exc, LlmModelUnavailable):
                    self._failed(model, exc)
                if emitted:
                    raise
                first_failed = first_failed or model
        raise LlmUnavailable(reasons)


def estimate_tokens(text: str) -> int:
    """A rough count for budgets and compression decisions (about 4 characters per token for English, 2.5 for Cyrillic);
    the provider's own count from usageMetadata is used for the metrics."""
    cyrillic = sum(1 for c in text if "Ѐ" <= c <= "ӿ")
    return int((len(text) - cyrillic) / 4 + cyrillic / 2.5) + 1
