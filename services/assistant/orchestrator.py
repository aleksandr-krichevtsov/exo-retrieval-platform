"""Business logic of the assistant: one chat request from the user's text to a checked answer. It does not know HTTP (api.py) and
does not know Gemini's wire format (llm.py); it uses the router, the knowledge base, the tools and the session store.

Pipeline (each step can end the request early with a fixed answer that costs no model call):

  limits -> validate/normalise -> session -> toxicity -> injection scan -> "remember ..." command -> greeting
  -> typo correction -> answer cache -> plan tools (fast model, JSON; rules as fallback) -> run tools (parallel, user's token)
  -> knowledge-base search (hybrid, relevance threshold) -> prompt (template by intent, style from the user's settings)
  -> model (tier by complexity, fallback chain; or passages only when no model answers) -> checks on the answer
  (system-prompt canary, citations exist, numbers come from the evidence, JSON valid) -> save -> metrics

The answer is built from evidence the service itself fetched (passages S1.., tool results T1..). A request with neither evidence nor
a general-conversation intent is declined, not answered from the model's memory.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import re
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, AsyncIterator, Dict, List, Optional, Sequence, Tuple

import metrics as m
import prompts
from config import Config
from limits import ConcurrencyGate, UserLimiter
from llm import (LlmBlocked, LlmError, LlmRequest, LlmResponse, LlmUnavailable, ModelRouter, estimate_tokens)
from observability import log
from preprocess import (ImageError, InputError, Intent, TypoCorrector, UUID, ValidatedImage, check_toxicity, classify_intent, detect_language, neutralise,
                        retrieval_query, normalise, sanitize_untrusted, scan_injection, validate_image)
from retrieval import Hit, KnowledgeBase
from sessions import SETTING_VALUES, SessionStore, SettingsError
from tools import (PlatformClient, ToolContext, ToolError, catalogue, rule_based_plan, run_tool, validate_call)


@dataclass(frozen=True)
class User:
    id: str
    roles: Tuple[str, ...]
    token: str


class ChatError(Exception):
    def __init__(self, status: int, code: str, message: str, retry_after: Optional[int] = None):
        super().__init__(message)
        self.status, self.code, self.message, self.retry_after = status, code, message, retry_after


_REMEMBER = re.compile(r"^\s*(?:remember|запомни)(?:\s+that|\s+что)?[\s:,\-]+(.{3,200}?)\s*$", re.I | re.S)
_CITATION = re.compile(r"\[([STI]\d{1,2})\]")
_CITATION_GROUP = re.compile(r"\[([STI]\d{1,2}(?:\s*[,;]\s*[STI]\d{1,2})+)\]")   # [S1, S2]: the model's habit, the prompt asks for [S1]
_NUMBER = re.compile(r"(?<![\w.])-?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?(?![\w])")
_EXPRESSION = re.compile(r"(?:\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|[+\-*/^().%\s]){3,}")
_COMPLEX = re.compile(r"\b(compare|difference|differences|why|trade-?off|derive|explain how|contrast)\b|сравни\w*|чем отлича\w*|почему|объясни как", re.I)


class ResponseCache:
    def __init__(self, size: int, ttl_s: int, clock=time.monotonic):
        self.size, self.ttl, self.clock = size, ttl_s, clock
        self.items: "OrderedDict[str, Tuple[float, dict]]" = OrderedDict()

    def get(self, key: str) -> Optional[dict]:
        if not self.size or not self.ttl:
            return None
        entry = self.items.get(key)
        if not entry or self.clock() - entry[0] > self.ttl:
            self.items.pop(key, None)
            return None
        self.items.move_to_end(key)
        return entry[1]

    def put(self, key: str, value: dict) -> None:
        if not self.size or not self.ttl:
            return
        self.items[key] = (self.clock(), value)
        self.items.move_to_end(key)
        while len(self.items) > self.size:
            self.items.popitem(last=False)


def choose_tier(intent_label: str, text: str, n_sources: int, n_tools: int, length: str) -> str:
    """Cost control: the strong model only where depth pays (comparisons, 'why' questions, detailed answers over much evidence)."""
    if length == "detailed" and (n_sources + n_tools) >= 3:
        return "strong"
    if _COMPLEX.search(text) and (n_sources >= 3 or n_tools >= 2):
        return "strong"
    return "main"


def _label_items(prefix: str, items: Sequence[Any]) -> List[str]:
    return [f"{prefix}{i}" for i in range(1, len(items) + 1)]


class Orchestrator:
    def __init__(self, cfg: Config, kb: KnowledgeBase, sessions: SessionStore, router: Optional[ModelRouter], platform: PlatformClient):
        self.cfg, self.kb, self.sessions, self.router, self.platform = cfg, kb, sessions, router, platform
        self.limiter = UserLimiter(cfg.rate_per_minute)
        self.gate = ConcurrencyGate(cfg.max_concurrent)
        self.cache = ResponseCache(cfg.cache_size, cfg.cache_ttl_s)
        self._typo: Optional[TypoCorrector] = None
        self._typo_version = ""
        self.background: set = set()

    # -- helpers ----------------------------------------------------------------------------------------------------
    def typo(self) -> TypoCorrector:
        version = self.kb.version()
        if self._typo is None or version != self._typo_version:
            self._typo, self._typo_version = TypoCorrector(self.kb.vocabulary()), version
        return self._typo

    def _settings(self, user: User, override: Optional[dict]) -> Dict[str, str]:
        merged = {**prompts.DEFAULT_SETTINGS, **self.sessions.profile(user.id)["settings"]}
        for key, value in (override or {}).items():
            if key not in SETTING_VALUES or value not in SETTING_VALUES[key]:
                raise ChatError(400, "invalid_settings", f"{key} must be one of: {', '.join(SETTING_VALUES.get(key, ()))}" if key in SETTING_VALUES else f"unknown setting {key!r}")
            merged[key] = value
        return merged

    def _finish(self, session_id: str, original: str, answer: str, meta: dict, image_meta: Optional[dict] = None) -> int:
        user_meta = {"language": meta.get("language"), "intent": meta.get("intent")}
        if image_meta:
            user_meta["image"] = image_meta
        self.sessions.add_message(session_id, "user", original, user_meta)
        return self.sessions.add_message(session_id, "assistant", answer, meta)

    def _history(self, session: dict) -> Tuple[List[Tuple[str, str]], str]:
        messages = self.sessions.messages(session["id"], session["summary_upto"])
        recent = messages[-self.cfg.history_turns * 2:]
        return [("user" if x["role"] == "user" else "model", x["content"]) for x in recent], session["summary"]

    # -- planning and tools -------------------------------------------------------------------------------------------
    async def _plan(self, text: str, summary: str) -> Tuple[List[Tuple[str, dict]], bool, str]:
        """Returns (tool calls, use knowledge base, how the plan was made)."""
        if self.router is not None:
            try:
                response = await self.router.generate("fast", LlmRequest(prompts.PLANNER_SYSTEM, [("user", prompts.planner_turn(text, catalogue(), summary))],
                                                                         max_output_tokens=1024, temperature=0.0, json_mode=True))
                data = json.loads(re.sub(r"^```(?:json)?\s*|\s*```$", "", response.text.strip()))
                calls = []
                for item in (data.get("tools") or [])[:3]:
                    try:
                        calls.append(validate_call(item.get("name"), item.get("arguments")))
                    except (ToolError, AttributeError):
                        continue
                use_kb = bool(data.get("use_knowledge_base", True))
                if not calls:                       # a planner that misses an identifier or an obvious catalogue question is backed up by the rules
                    calls = rule_based_plan(text)
                    return calls, use_kb, "model+rules" if calls else "model"
                return calls, use_kb, "model"
            except (LlmUnavailable, LlmBlocked, ValueError, AttributeError, TypeError):
                pass
        return rule_based_plan(text), True, "rules"

    @staticmethod
    def _calculation_from(text: str) -> List[Tuple[str, dict]]:
        candidates = [c.strip() for c in _EXPRESSION.findall(text) if re.search(r"\d", c) and re.search(r"[-+*/^%]", c)]
        return [("calculator", {"expression": max(candidates, key=len)})] if candidates else []

    async def _run_tools(self, calls: List[Tuple[str, dict]], user: User, cid: str) -> List[Tuple[str, dict, str, str]]:
        """Returns [(name, arguments, outcome, text)]; text is what the model sees (a tool error is a result too)."""
        ctx = ToolContext(user.token, user.id, user.roles, cid)

        async def one(name: str, arguments: dict):
            try:
                text, flagged = await run_tool(self.platform, name, arguments, ctx, self.cfg.tool_timeout_s)
                for category in flagged:
                    m.INJECTION.labels(category, "tool").inc()
                m.TOOL_CALLS.labels(name, "ok").inc()
                return name, arguments, "ok", text
            except ToolError as exc:
                m.TOOL_CALLS.labels(name, "error").inc()
                return name, arguments, "error", f"error: {exc}"

        return list(await asyncio.gather(*(one(n, a) for n, a in calls)))

    # -- the request ------------------------------------------------------------------------------------------------
    async def chat(self, user: User, text: Any, session_id: Optional[str] = None, settings: Optional[dict] = None, stream: bool = False,
                   correlation_id: str = "", image: Optional[dict] = None) -> AsyncIterator[dict]:
        started = time.perf_counter()
        wait = self.limiter.take(user.id)
        if wait:
            m.BLOCKED.labels("rate_limit").inc()
            raise ChatError(429, "rate_limited", f"Too many requests. Try again in {wait} s.", wait)
        if self.sessions.tokens_today(user.id) >= self.cfg.daily_token_budget:
            m.BLOCKED.labels("budget").inc()
            raise ChatError(429, "budget_exceeded", "The daily limit of model use for your account is reached. It resets at midnight UTC.", 3600)
        if not self.gate.try_enter():
            m.BLOCKED.labels("busy").inc()
            raise ChatError(503, "busy", "The assistant is busy. Try again in a few seconds.", 5)
        m.ACTIVE.inc()
        try:
            async for event in self._chat(user, text, session_id, settings, stream, correlation_id, started, image):
                yield event
        finally:
            self.gate.leave()
            m.ACTIVE.dec()

    async def _chat(self, user, text, session_id, settings_override, stream, cid, started, image=None) -> AsyncIterator[dict]:
        cfg = self.cfg
        try:
            message = normalise(text, cfg.max_message_chars)
        except InputError as exc:
            m.BLOCKED.labels(exc.code).inc()
            raise ChatError(400, exc.code, exc.message) from exc
        validated_image: Optional[ValidatedImage] = None
        if image is not None:
            try:
                validated_image = validate_image(image.get("mediaType"), image.get("data"), cfg.max_image_bytes, image.get("filename"))
            except ImageError as exc:
                m.BLOCKED.labels(exc.code).inc()
                raise ChatError(exc.status, exc.code, exc.message) from exc
        image_meta = validated_image.meta() if validated_image else None
        session = self.sessions.get_session(user.id, session_id) if session_id else self.sessions.create_session(user.id)
        if session is None:
            raise ChatError(404, "session_not_found", "This conversation does not exist (it may have been deleted).")
        style = self._settings(user, settings_override)
        language = detect_language(message)
        base_intent = classify_intent(message)
        intent = (Intent("image_analysis", "runs" if base_intent.topic == "runs" else "methods", base_intent.uses_tools, base_intent.wants_json)
                  if validated_image else base_intent)
        yield {"type": "status", "stage": "checking", "sessionId": session["id"]}

        def fixed(kind: str, outcome: str, **extra):
            return self._fixed_response(session["id"], message, prompts.refusal(kind, language), intent, language, outcome, started,
                                        image_meta=image_meta, **extra)

        # 1. refusals that need no model
        if check_toxicity(message):
            m.BLOCKED.labels("toxic").inc()
            yield {"type": "done", "response": fixed("toxic", "blocked_toxic")}
            return
        verdict = scan_injection(message)
        for category in verdict.categories:
            m.INJECTION.labels(category, "user").inc()
        if verdict.action == "block":
            m.BLOCKED.labels("injection").inc()
            log("warn", "prompt injection blocked", categories=list(verdict.categories), score=verdict.score, session=session["id"], hasImage=bool(validated_image))
            yield {"type": "done", "response": fixed("injection", "blocked_injection", warnings=[])}
            return
        remember = _REMEMBER.match(message) if validated_image is None else None
        if remember:
            note = remember.group(1)
            if scan_injection(note).action != "allow":
                m.BLOCKED.labels("injection").inc()
                yield {"type": "done", "response": fixed("injection", "blocked_injection")}
                return
            try:
                self.sessions.add_fact(user.id, note)
                reply = "Noted. I will keep this in mind in your future conversations (you can remove it in your profile)." if language != "ru" else \
                    "Запомнил. Буду учитывать это в ваших следующих разговорах (удалить можно в профиле)."
            except SettingsError as exc:
                reply = str(exc)
            yield {"type": "done", "response": self._fixed_response(session["id"], message, reply, intent, language, "remembered", started)}
            return
        if intent.label == "greeting":
            yield {"type": "done", "response": fixed("greeting", "greeting")}
            return
        working = neutralise(message) if verdict.action == "neutralise" else message

        # 2. typo correction (the original stays in the history)
        corrected, changes = self.typo().correct(working) if language == "en" else (working, [])
        corrections = [{"from": a, "to": b} for a, b in changes]

        profile = self.sessions.profile(user.id)
        history, summary = self._history(session)
        facts = [sanitize_untrusted(f)[0] for f in profile["facts"]]

        # 3. cache (standalone text-only documentation questions only: never cache private image turns)
        cache_key = hashlib.sha256(json.dumps([self.kb.version(), corrected.lower(), style, language, intent.wants_json, bool(self.router)]).encode()).hexdigest()
        wants_tools = intent.uses_tools or bool(UUID.search(corrected))
        if validated_image is None and not history and not summary and not wants_tools and not facts:
            cached = self.cache.get(cache_key)
            if cached is not None:
                m.CACHE.labels("hit").inc()
                response = dict(cached, cached=True, sessionId=session["id"], latencyMs=int((time.perf_counter() - started) * 1000))
                response["messageId"] = self._finish(session["id"], message, response["answer"], {k: response[k] for k in ("language", "intent", "sources", "tools", "model")})
                self._observe(intent, response["outcome"], started)
                yield {"type": "done", "response": response}
                return
            m.CACHE.labels("miss").inc()

        # 4. tools
        calls: List[Tuple[str, dict]] = []
        use_kb = True
        plan_by = "none"
        if wants_tools:
            yield {"type": "status", "stage": "planning"}
            if intent.label == "calculation" and not UUID.search(corrected):
                calls, plan_by = self._calculation_from(corrected), "rules"
            if not calls:
                calls, use_kb, plan_by = await self._plan(corrected, summary)
            if not calls and intent.label == "calculation":
                calls = self._calculation_from(corrected)
        tool_rows: List[Tuple[str, dict, str, str]] = []
        if calls:
            yield {"type": "status", "stage": "tools", "tools": [c[0] for c in calls]}
            tool_rows = await self._run_tools(calls, user, cid)

        # 5. knowledge base
        hits: List[Hit] = []
        if use_kb and intent.label != "calculation":
            yield {"type": "status", "stage": "searching"}
            text_for_search = corrected
            if len(corrected.split()) < 6:        # a short follow-up ("and for OOD?") is searched together with the previous question
                previous = [t for r, t in history if r == "user"]
                text_for_search = f"{previous[-1]} {corrected}" if previous else corrected
            query = retrieval_query(text_for_search, detect_language(text_for_search) if language == "ru" else language, self.kb.has_cyrillic)
            t0 = time.perf_counter()
            found = await self.kb.search(query, cfg.top_k)
            m.RETRIEVAL_SECONDS.observe(time.perf_counter() - t0)
            hits = [h for h in found if h.relevance >= cfg.min_relevance]
        m.RETRIEVED.observe(len(hits))
        sources: List[prompts.Evidence] = []
        for label, hit in zip(_label_items("S", hits), hits):
            clean, flagged = sanitize_untrusted(hit.text)
            for category in flagged:
                m.INJECTION.labels(category, "passage").inc()
            where = f"{hit.title}" + (f", {hit.section}" if hit.section else "") + (f", p. {hit.page}" if hit.page else "")
            sources.append(prompts.Evidence(label, f"{where} ({hit.kind}, {hit.licence})", clean))
        tools_ev = [prompts.Evidence(f"T{i}", f"{name} {json.dumps(args, ensure_ascii=False)}", body) for i, (name, args, _, body) in enumerate(tool_rows, 1)]
        tool_meta = [{"name": n, "arguments": a, "outcome": o} for n, a, o, _ in tool_rows]

        # 6. nothing to answer from (an attached image counts as primary evidence [I1])
        if not sources and not tools_ev and validated_image is None:
            kind = "no_evidence" if intent.label in ("methods", "platform_help", "catalog") else "out_of_scope"
            m.BLOCKED.labels(kind).inc()
            yield {"type": "done", "response": fixed(kind, kind, tools=tool_meta)}
            return

        evidence_text = " ".join([message] + [e.text for e in sources] + [e.text for e in tools_ev])
        used_hits = {e.label: h for e, h in zip(sources, hits)}

        # 7. model, or the passages alone
        yield {"type": "status", "stage": "generating"}
        outcome, model_name, fallback_from, usage = "ok", None, None, (0, 0)
        finish_reason = "STOP"
        degraded: Optional[str] = None
        answer = ""
        if self.router is None:
            degraded = "llm_not_configured"
        else:
            # Server-derived metadata only (never interpolate user-controlled filename into trusted Task: instructions)
            image_label = f"{validated_image.media_type}, {validated_image.width}x{validated_image.height}" if validated_image else ""
            if intent.wants_json:
                turn = prompts.json_turn(corrected, sources, tools_ev, summary, image_label=image_label)
            elif validated_image is not None:
                turn = prompts.image_turn(corrected, sources, tools_ev, image_label, summary)
            elif intent.label in ("run_lookup", "catalog", "calculation") or tools_ev:
                turn = prompts.run_turn(corrected, sources, tools_ev, summary)
            elif intent.label == "platform_help":
                turn = prompts.platform_turn(corrected, sources, summary)
            else:
                turn = prompts.methods_turn(corrected, sources, summary)
            images_payload = ((validated_image.media_type, validated_image.base64_data),) if validated_image else ()
            request = LlmRequest(prompts.system_prompt(style, facts), [*history, ("user", turn)], temperature=0.2, json_mode=intent.wants_json,
                                 max_output_tokens=cfg.max_output_tokens, images=images_payload)
            tier = choose_tier(intent.label, corrected, len(sources), len(tools_ev), style["length"])
            try:
                if stream:
                    final: Optional[LlmResponse] = None
                    async for item in self.router.stream(tier, request):
                        if isinstance(item, LlmResponse):
                            final = item
                        else:
                            answer += item
                            if prompts.CANARY in answer:
                                break
                            yield {"type": "token", "text": item}
                    if final is None and prompts.CANARY not in answer:
                        raise LlmUnavailable({"stream": "ended without a final answer"})
                    response_obj = final or LlmResponse(answer, "unknown")
                else:
                    response_obj = await self.router.generate(tier, request)
                answer, model_name, fallback_from = response_obj.text, response_obj.model, response_obj.fallback_from
                finish_reason = response_obj.finish_reason
                usage = (response_obj.input_tokens, response_obj.output_tokens)
            except LlmBlocked:
                answer, outcome, degraded = ("The language model declined to answer this request. Please rephrase it.", "model_blocked", None)
                m.BLOCKED.labels("model_safety").inc()
            except LlmUnavailable as exc:
                degraded = "llm_unavailable"
                log("error", "no model available", reasons={k: v[:80] for k, v in exc.reasons.items()})
            except LlmError as exc:
                degraded = "llm_unavailable"
                log("error", "model stream interrupted", error=str(exc)[:120], type=type(exc).__name__)
        if degraded:
            m.DEGRADED.labels(degraded).inc()
            outcome = "degraded"
            answer = self._extract_answer(sources, tool_rows, language, degraded, has_image=bool(validated_image))
            if stream:
                yield {"type": "replace", "text": answer}

        # 8. checks on the answer
        warnings: List[str] = []
        valid_labels = {e.label for e in sources} | {e.label for e in tools_ev} | ({"I1"} if validated_image else set())
        if prompts.CANARY in answer:
            m.INJECTION.labels("canary", "answer").inc()
            log("error", "system prompt marker found in an answer", session=session["id"])
            answer, outcome = prompts.refusal("injection", language), "blocked_canary"
            if stream:
                yield {"type": "replace", "text": answer}
        elif not degraded and outcome == "ok":
            answer, cited, warnings, structured = self._check_answer(answer, valid_labels, evidence_text, intent.wants_json, has_image=bool(validated_image))
        if finish_reason == "MAX_TOKENS" and outcome == "ok" and not degraded:
            warnings.append("The answer was cut off by the output limit of the model; ask for a shorter answer or repeat the question.")
        if outcome != "ok" or degraded:
            cited, structured = list(used_hits)[:3], None
        # sources shown to the user: the ones cited, or (when the model cited nothing) none, with a warning
        shown = []
        for label in cited:
            if label in used_hits:
                h = used_hits[label]
                shown.append({"label": label, "title": h.title, "section": h.section, "page": h.page, "kind": h.kind, "licence": h.licence, "source": h.source})
        response = {"sessionId": session["id"], "answer": answer, "language": language, "intent": intent.label, "topic": intent.topic, "outcome": outcome,
                    "sources": shown, "tools": tool_meta, "image": image_meta, "model": model_name, "fallbackFrom": fallback_from, "degraded": degraded,
                    "warnings": warnings, "corrections": corrections, "usage": {"inputTokens": usage[0], "outputTokens": usage[1]}, "planner": plan_by, "cached": False}
        if structured is not None:
            response["structured"] = structured
        response["latencyMs"] = int((time.perf_counter() - started) * 1000)
        stored_meta = {k: response[k] for k in ("language", "intent", "sources", "tools", "model", "warnings", "degraded") if response[k] is not None or k in ("language", "intent", "sources", "tools", "model")}
        if image_meta:
            stored_meta["image"] = image_meta
        response["messageId"] = self._finish(session["id"], message, answer, stored_meta, image_meta=image_meta)
        fallback_tokens = estimate_tokens(message) + estimate_tokens(answer) + (258 if validated_image and not degraded else 0)
        self.sessions.add_usage(user.id, sum(usage) or fallback_tokens)
        if validated_image is None and outcome == "ok" and not wants_tools and not history and not summary and not facts and not corrections:
            self.cache.put(cache_key, {k: v for k, v in response.items() if k not in ("messageId", "sessionId")})
        self._observe(intent, outcome, started, image_media_type=validated_image.media_type if validated_image else None)
        img_log = {"imageMediaType": validated_image.media_type, "imageBytes": validated_image.size_bytes} if validated_image else {}
        log("info", "chat answered", intent=intent.label, outcome=outcome, model=model_name, fallbackFrom=fallback_from, sources=len(shown), tools=[t["name"] for t in tool_meta],
            hasImage=bool(validated_image), **img_log, degraded=degraded, promptVersion=prompts.PROMPT_VERSION, language=language, latencyMs=response["latencyMs"],
            inputChars=len(message), outputChars=len(answer), digest=hashlib.sha256(message.encode()).hexdigest()[:12], session=session["id"],
            **({"question": message[:300]} if cfg.log_content else {}))
        self._schedule_compression(session["id"])
        yield {"type": "done", "response": response}

    # -- pieces ---------------------------------------------------------------------------------------------------------
    def _observe(self, intent, outcome: str, started: float, image_media_type: Optional[str] = None) -> None:
        elapsed = time.perf_counter() - started
        m.REQUESTS.labels(intent.label, outcome).inc()
        m.REQUEST_SECONDS.labels(intent.label).observe(elapsed)
        m.TOPICS.labels(intent.topic).inc()
        if image_media_type:
            m.IMAGE_REQUESTS.labels(image_media_type, outcome).inc()
        self.sessions.record(intent.label, intent.topic, outcome, int(elapsed * 1000))

    def _fixed_response(self, session_id: str, message: str, answer: str, intent, language: str, outcome: str, started: float, tools=None, warnings=None,
                        image_meta: Optional[dict] = None) -> dict:
        response = {"sessionId": session_id, "answer": answer, "language": language, "intent": intent.label, "topic": intent.topic, "outcome": outcome, "sources": [],
                    "tools": tools or [], "image": image_meta, "model": None, "fallbackFrom": None, "degraded": None, "warnings": warnings or [], "corrections": [],
                    "usage": {"inputTokens": 0, "outputTokens": 0}, "planner": "none", "cached": False, "latencyMs": int((time.perf_counter() - started) * 1000)}
        stored_meta = {k: response[k] for k in ("language", "intent", "sources", "tools", "model")}
        if image_meta:
            stored_meta["image"] = image_meta
        response["messageId"] = self._finish(session_id, message, answer, stored_meta, image_meta=image_meta)
        self._observe(intent, outcome, started, image_media_type=image_meta["mediaType"] if image_meta else None)
        return response

    @staticmethod
    def _extract_answer(sources: Sequence[prompts.Evidence], tool_rows, language: str, reason: str, has_image: bool = False) -> str:
        why = {"llm_not_configured": "No language model is configured for this deployment", "llm_unavailable": "The language model is temporarily unavailable"}[reason]
        head = f"**{why}.** Below is what the platform found, without a generated answer."
        if language == "ru":
            head = ("**" + {"llm_not_configured": "Языковая модель не настроена в этом развёртывании", "llm_unavailable": "Языковая модель временно недоступна"}[reason] +
                    ".** Ниже — то, что нашла платформа, без сгенерированного ответа.")
        parts = [head]
        if has_image:
            parts.append("Прикреплённое изображение не удалось проанализировать без языковой модели." if language == "ru" else
                         "The attached image could not be analysed without a language model.")
        for i, (name, args, outcome, body) in enumerate(tool_rows, 1):
            parts.append(f"**{name}** [T{i}]: `{body[:600]}`")
        for e in sources[:3]:
            snippet = re.sub(r"\s+", " ", e.text).strip()[:420]
            parts.append(f"[{e.label}] {e.title}: {snippet}…")
        return "\n\n".join(parts)

    def _check_answer(self, answer: str, labels: set, evidence: str, wants_json: bool, has_image: bool = False):
        warnings: List[str] = []
        structured = None
        if wants_json:
            try:
                structured = json.loads(re.sub(r"^```(?:json)?\s*|\s*```$", "", answer.strip()))
                if isinstance(structured, dict) and isinstance(structured.get("answer"), str):
                    answer_text = structured["answer"]
                else:
                    answer_text = answer
            except ValueError:
                warnings.append("The model did not return valid JSON; the text is shown as written.")
                answer_text = answer
        else:
            answer_text = answer
        # Grouped labels are written one by one first, so that they are counted, checked and rendered like single ones.
        answer_text = _CITATION_GROUP.sub(lambda g: "".join(f"[{label}]" for label in re.split(r"\s*[,;]\s*", g.group(1))), answer_text)
        cited, invalid = [], set()

        def check(match: "re.Match[str]") -> str:
            label = match.group(1)
            if label in labels:
                if label not in cited:
                    cited.append(label)
                return match.group(0)
            invalid.add(label)
            return ""

        checked = _CITATION.sub(check, answer_text)
        if structured is not None and isinstance(structured, dict) and isinstance(structured.get("answer"), str):
            structured["answer"] = checked
            structured["citations"] = [c for c in structured.get("citations", []) if isinstance(c, str) and c in labels] if isinstance(structured.get("citations"), list) else cited
        if invalid:
            warnings.append("Removed references to sources that do not exist: " + ", ".join(sorted(invalid)) + ".")
            m.INJECTION.labels("invalid_citation", "answer").inc()
        if not cited and labels:
            warnings.append("The answer does not cite its evidence; treat it with care.")
        allowed = set(re.findall(r"\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?", evidence))
        unverified = []
        stripped = _CITATION.sub("", checked)
        for token in _NUMBER.findall(stripped):
            bare = token.lstrip("-")
            if bare in allowed or bare.replace(",", ".") in allowed or (bare.isdigit() and int(bare) <= 12):
                continue
            if token not in unverified:
                unverified.append(token)
        if unverified:
            if has_image:
                warnings.append("Numbers not verified in text evidence (may come from the attached image): " + ", ".join(unverified[:6]) + ". Check them against the image before use.")
            else:
                warnings.append("Numbers not found in the evidence: " + ", ".join(unverified[:6]) + ". Check them before use.")
        return checked, cited, warnings, structured

    # -- long conversations ----------------------------------------------------------------------------------------------
    def _schedule_compression(self, session_id: str) -> None:
        task = asyncio.ensure_future(self._compress(session_id))
        self.background.add(task)
        task.add_done_callback(self.background.discard)

    async def _compress(self, session_id: str) -> None:
        """When the unsummarised part of a conversation outgrows the budget, everything except the last turns is condensed into
        notes (fast model; without a model, an extract of the user's earlier questions) and the history sent to the model shrinks."""
        try:
            with self.sessions.lock:
                row = self.sessions.db.execute("SELECT summary, summary_upto FROM sessions WHERE id=?", (session_id,)).fetchone()
            if not row:
                return
            messages = self.sessions.messages(session_id, row["summary_upto"])
            if sum(len(x["content"]) for x in messages) <= self.cfg.context_budget_chars or len(messages) <= self.cfg.history_turns * 2:
                return
            old = messages[:-self.cfg.history_turns * 2]
            turns = [(x["role"], x["content"][:1200]) for x in old]
            summary = ""
            if self.router is not None:
                try:
                    response = await self.router.generate("fast", LlmRequest(prompts.SUMMARY_SYSTEM, [("user", prompts.summary_turn(row["summary"], turns))],
                                                                             max_output_tokens=1024, temperature=0.0))
                    summary = response.text.strip()[:1500]
                except (LlmUnavailable, LlmBlocked):
                    summary = ""
            if not summary:
                questions = [t for r, t in turns if r == "user"]
                summary = (row["summary"] + "\nEarlier questions: " + " | ".join(q[:120] for q in questions))[-1500:]
            self.sessions.set_summary(session_id, summary, old[-1]["id"])
            log("info", "conversation compressed", session=session_id, messages=len(old), summaryChars=len(summary))
        except Exception as exc:  # noqa: BLE001 — a failed compression must never affect a request
            log("error", "compression failed", error=str(exc), type=type(exc).__name__)

    async def drain(self) -> None:
        if self.background:
            await asyncio.gather(*list(self.background), return_exceptions=True)
