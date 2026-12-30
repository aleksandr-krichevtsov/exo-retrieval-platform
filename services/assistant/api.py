"""HTTP layer of the assistant (FastAPI). Every endpoint except /health/* and /metrics needs the platform's bearer token (the same JWT
the gateway checks; the assistant checks it again). The service is reached through the gateway at /api/assistant/...

    POST   /v1/chat                       one question -> one answer (JSON)
    POST   /v1/chat/stream                the same as Server-Sent Events: status, token, replace, done
    GET    /v1/sessions                   my conversations           POST /v1/sessions   start a new one
    GET    /v1/sessions/{id}              messages of one            DELETE /v1/sessions/{id}
    GET    /v1/profile  PUT /v1/profile   style settings and notes   DELETE /v1/profile  delete everything stored about me
    POST   /v1/feedback                   thumbs up / down for an answer
    GET    /v1/knowledge                  statistics and documents   POST /v1/knowledge/search   passages for a query
    POST   /v1/knowledge/documents        upload PDF / Markdown / text (curator, admin)    DELETE /v1/knowledge/documents/{id}
    GET    /v1/models                     configured models and circuit-breaker state
    GET    /v1/admin/analytics            usage counters without any text (curator, admin)
    GET    /health/live  /health/ready  /metrics  /openapi.json

Errors have the shape of the other services: {statusCode, error, message, correlationId}; 429 carries Retry-After.
"""
from __future__ import annotations

import asyncio
import json
import time
import uuid
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Any, AsyncIterator, Dict, List, Optional

import jwt
from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.exceptions import RequestValidationError
from opentelemetry import propagate, trace
from opentelemetry.trace import SpanKind, Status, StatusCode
from prometheus_client import CONTENT_TYPE_LATEST, Histogram, generate_latest
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

import metrics as m
import prompts
from config import Config
from observability import correlation_id, log
from orchestrator import ChatError, Orchestrator, User
from retrieval import DocumentRejected, KnowledgeBase, extract_text
from sessions import SessionStore, SettingsError

CORRELATION_HEADER = "x-correlation-id"
MAX_JSON_BYTES = 64_000
HTTP_DURATION = Histogram("exo_http_request_duration_seconds", "Duration of HTTP requests answered by the service", ["method", "route", "status"],
                          buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30))
tracer = trace.get_tracer("exo-assistant")


# ---- models ---------------------------------------------------------------------------------------------------------

class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    formality: Optional[str] = Field(None, description="formal | neutral | casual")
    length: Optional[str] = Field(None, description="short | medium | detailed")
    level: Optional[str] = Field(None, description="beginner | intermediate | expert")


class ImageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mediaType: str = Field(description="image/png or image/jpeg")
    data: str = Field(description="Raw base64-encoded PNG or JPEG bytes (no data: URI prefix; decoded size <= MAX_IMAGE_BYTES). Sent only to the model for this turn and never stored.")
    filename: Optional[str] = Field(None, max_length=260, description="Optional display name (sanitised metadata only, truncated to 120 chars; never sent to the LLM prompt)")


class ImageMetaOut(BaseModel):
    mediaType: str
    bytes: int
    width: int
    height: int
    filename: str


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", json_schema_extra={"example": {"message": "How is the calibration of the surrogate checked?"}})
    message: str = Field(description="The question. At most MAX_MESSAGE_CHARS characters (4000 by default).")
    sessionId: Optional[str] = Field(None, description="Conversation to continue; omitted = a new conversation is started")
    settings: Optional[Settings] = Field(None, description="Style for this request; overrides the profile")
    image: Optional[ImageInput] = Field(None, description="Optional PNG or JPEG image (e.g. a spectrum plot or result screenshot, <= 2 MB) analysed for this turn only and never stored.")


class SourceOut(BaseModel):
    label: str
    title: str
    section: str
    page: Optional[int] = None
    kind: str
    licence: str
    source: str


class ToolOut(BaseModel):
    name: str
    arguments: Dict[str, Any]
    outcome: str


class ChatResponse(BaseModel):
    sessionId: str
    messageId: int
    answer: str = Field(description="Markdown. [S1] marks a knowledge-base passage, [T1] a tool result and [I1] an attached image.")
    language: str
    intent: str
    topic: str
    outcome: str = Field(description="ok | degraded | greeting | remembered | no_evidence | out_of_scope | blocked_toxic | blocked_injection | blocked_canary | model_blocked")
    sources: List[SourceOut]
    tools: List[ToolOut]
    image: Optional[ImageMetaOut] = Field(None, description="Metadata of an attached image for this turn (bytes are never stored)")
    model: Optional[str] = Field(None, description="The model that wrote the answer (null when no model was used)")
    fallbackFrom: Optional[str] = Field(None, description="The model that failed first, when a fallback answered")
    degraded: Optional[str] = Field(None, description="llm_not_configured | llm_unavailable: the answer is a list of passages, not generated text")
    warnings: List[str]
    corrections: List[Dict[str, str]]
    usage: Dict[str, int]
    planner: str
    cached: bool
    latencyMs: int
    structured: Optional[Dict[str, Any]] = None


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    settings: Optional[Settings] = None
    addNote: Optional[str] = Field(None, max_length=200, description="A short note the assistant should remember about you")
    removeNote: Optional[int] = Field(None, ge=0, description="Index of a note to remove")


class FeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    messageId: int
    rating: int = Field(description="1 = helpful, -1 = not helpful")
    comment: str = Field("", max_length=500)


class SearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=2, max_length=500)
    k: int = Field(5, ge=1, le=20)
    mode: str = Field("hybrid", description="hybrid | bm25 | dense")


class ErrorBody(BaseModel):
    statusCode: int
    error: str
    message: str
    correlationId: Optional[str] = None


NEST_NAMES = {411: "LENGTH_REQUIRED", 413: "PAYLOAD_TOO_LARGE", 422: "UNPROCESSABLE_ENTITY"}


def error_response(status: int, message: str, code: Optional[str] = None, retry_after: Optional[int] = None) -> JSONResponse:
    body = {"statusCode": status, "error": NEST_NAMES.get(status, HTTPStatus(status).name), "message": message, "correlationId": correlation_id.get()}
    if code:
        body["code"] = code
    headers = {"Retry-After": str(retry_after)} if retry_after else None
    return JSONResponse(body, status_code=status, headers=headers)


ERRORS = {400: {"model": ErrorBody, "description": "Invalid request"}, 401: {"model": ErrorBody, "description": "Sign in to continue"},
          404: {"model": ErrorBody}, 429: {"model": ErrorBody, "description": "Too many requests or daily limit reached; see Retry-After"},
          503: {"model": ErrorBody, "description": "Busy or unavailable"}}


def create_app(cfg: Config, orchestrator: Orchestrator, kb: KnowledgeBase, sessions: SessionStore, router, startup=None, shutdown=None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_: FastAPI):
        if startup:
            await startup()
        sweeper = asyncio.ensure_future(_sweep(orchestrator))
        yield
        sweeper.cancel()
        if shutdown:
            await shutdown()

    app = FastAPI(title="Exo Retrieval — AI assistant", version="1.0.0", lifespan=lifespan, docs_url=None, redoc_url=None,
                  description="Answers questions about atmospheric-retrieval methods and the platform from a knowledge base with citations, and reads the "
                              "signed-in user's own jobs and results through read-only tools. Authentication: the platform's bearer token. "
                              "Reached through the gateway at /api/assistant.",
                  license_info={"name": "MIT", "identifier": "MIT"}, servers=[{"url": "/api/assistant", "description": "Through the gateway"}])

    def openapi():
        if app.openapi_schema is None:
            from fastapi.openapi.utils import get_openapi
            schema = get_openapi(title=app.title, version=app.version, description=app.description, routes=app.routes, license_info=app.license_info, servers=app.servers)
            schema.setdefault("components", {}).setdefault("securitySchemes", {})["bearer"] = {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}
            for path, item in schema["paths"].items():
                if path.startswith("/v1"):
                    for op in item.values():
                        op["security"] = [{"bearer": []}]
            app.openapi_schema = schema
        return app.openapi_schema
    app.openapi = openapi

    @app.middleware("http")
    async def context_and_metrics(request: Request, call_next):
        cid = request.headers.get(CORRELATION_HEADER) or str(uuid.uuid4())
        token = correlation_id.set(cid)
        started = time.perf_counter()
        parent = propagate.extract(dict(request.headers))
        with tracer.start_as_current_span(f"{request.method} {request.url.path}", context=parent, kind=SpanKind.SERVER,
                                          attributes={"http.request.method": request.method, "url.path": request.url.path}) as span:
            try:
                length = request.headers.get("content-length")
                chat_limit = MAX_JSON_BYTES + ((cfg.max_image_bytes + 2) // 3) * 4 + 4_096
                if request.url.path == "/v1/knowledge/documents":
                    limit = cfg.max_upload_bytes
                elif request.url.path in ("/v1/chat", "/v1/chat/stream"):
                    limit = chat_limit
                else:
                    limit = MAX_JSON_BYTES
                parsed_length: Optional[int] = None
                if length is not None:
                    try:
                        parsed_length = int(length)
                    except ValueError:
                        parsed_length = -1
                if request.method in ("POST", "PUT") and length is None:
                    response = error_response(411, "Send the request with a Content-Length header.")
                elif parsed_length is not None and parsed_length < 0:
                    response = error_response(400, "Invalid Content-Length header.")
                elif (parsed_length or 0) > limit:
                    response = error_response(413, f"The request is larger than {limit // 1000} kB.")
                elif (
                    request.url.path in ("/v1/chat", "/v1/chat/stream")
                    and (parsed_length or 0) > MAX_JSON_BYTES
                    and not (request.headers.get("authorization") or "").startswith("Bearer ")
                ):
                    response = error_response(401, "Sign in to continue", "unauthenticated")
                else:
                    response = await call_next(request)
            except Exception as exc:  # noqa: BLE001
                log("error", "unexpected error", error=str(exc), type=type(exc).__name__)
                response = error_response(500, "Internal server error")
            finally:
                correlation_id.reset(token)
            span.set_attribute("http.response.status_code", response.status_code)
            if response.status_code >= 500:
                span.set_status(Status(StatusCode.ERROR))
        response.headers[CORRELATION_HEADER] = cid
        if not request.url.path.startswith("/health") and request.url.path != "/metrics":
            route = request.scope.get("route")
            HTTP_DURATION.labels(request.method, getattr(route, "path", "unmatched"), str(response.status_code)).observe(time.perf_counter() - started)
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError):
        if request.url.path in ("/v1/chat", "/v1/chat/stream"):
            try:
                cl = int(request.headers.get("content-length") or 0)
            except ValueError:
                cl = 0
            if cl > MAX_JSON_BYTES:
                body_obj = exc.body if isinstance(exc.body, dict) else None
                if not (body_obj and isinstance(body_obj.get("image"), dict)):
                    return error_response(413, f"The request is larger than {MAX_JSON_BYTES // 1000} kB.", "payload_too_large")
        first = exc.errors()[0] if exc.errors() else {}
        where = ".".join(str(x) for x in first.get("loc", ()) if x != "body")
        return error_response(400, f"{where}: {first.get('msg', 'invalid value')}" if where else "The request body is not valid JSON.")

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        return error_response(exc.status_code, "Not found" if exc.status_code == 404 else str(exc.detail))

    @app.exception_handler(ChatError)
    async def chat_error(_: Request, exc: ChatError):
        return error_response(exc.status, exc.message, exc.code, exc.retry_after)

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception):
        log("error", "unexpected error", error=str(exc), type=type(exc).__name__)
        return error_response(500, "Internal server error")

    # ---- authentication ----------------------------------------------------------------------------------------------
    def current_user(authorization: Optional[str] = Header(None)) -> User:
        if not authorization or not authorization.startswith("Bearer "):
            raise ChatError(401, "unauthenticated", "Sign in to continue")
        token = authorization[7:]
        try:
            payload = jwt.decode(token, cfg.jwt_secret, algorithms=["HS256"], issuer="exo-identity", options={"require": ["sub", "exp"]})
        except jwt.PyJWTError as exc:
            raise ChatError(401, "unauthenticated", "The session has expired. Sign in again") from exc
        return User(id=str(payload["sub"]), roles=tuple(payload.get("roles") or ()), token=token)

    def staff(user: User = Depends(current_user)) -> User:
        if not set(user.roles) & set(cfg.staff_roles):
            raise ChatError(403, "forbidden", "This needs the curator or administrator role.")
        return user

    # ---- health --------------------------------------------------------------------------------------------------------
    @app.get("/health/live", tags=["health"])
    def live():
        return {"status": "ok"}

    @app.get("/health/ready", tags=["health"], responses={503: {"description": "Not ready"}})
    def ready():
        try:
            sessions.ping()
            chunks = kb.stats()["chunks"]
            ok = chunks > 0
        except Exception:  # noqa: BLE001
            ok, chunks = False, 0
        broken = [s for s in router.snapshot() if s["breaker"] == "open"] if router else []
        m.BREAKERS_OPEN.set(len(broken))
        llm = "not_configured" if router is None else "degraded" if broken else "ok"
        return JSONResponse({"status": "ok" if ok else "unavailable", "knowledgeBase": "ok" if ok else "empty", "passages": chunks, "llm": llm},
                            status_code=200 if ok else 503)

    @app.get("/metrics", include_in_schema=False)
    def metrics_endpoint():
        m.KNOWLEDGE_CHUNKS.set(kb.stats()["chunks"])
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

    # ---- chat --------------------------------------------------------------------------------------------------------------
    def _settings(body: ChatRequest) -> Optional[dict]:
        return {k: v for k, v in body.settings.model_dump().items() if v} if body.settings else None

    def _check_text_body_limit(request: Request, body: ChatRequest) -> None:
        if body.image is None and int(request.headers.get("content-length") or 0) > MAX_JSON_BYTES:
            raise ChatError(413, "payload_too_large", f"The request is larger than {MAX_JSON_BYTES // 1000} kB.")

    def _image_payload(body: ChatRequest) -> Optional[dict]:
        return body.image.model_dump() if body.image else None

    @app.post("/v1/chat", response_model=ChatResponse, responses=ERRORS, tags=["chat"], summary="Ask a question")
    async def chat(request: Request, body: ChatRequest, user: User = Depends(current_user)):
        _check_text_body_limit(request, body)
        final = None
        async for event in orchestrator.chat(user, body.message, body.sessionId, _settings(body), False, correlation_id.get() or "", image=_image_payload(body)):
            if event["type"] == "done":
                final = event["response"]
        return final

    @app.post("/v1/chat/stream", responses={**ERRORS, 200: {"content": {"text/event-stream": {}}, "description": "Events: status, token, replace, done, error"}},
              tags=["chat"], summary="Ask a question and receive the answer as it is written")
    async def chat_stream(request: Request, body: ChatRequest, user: User = Depends(current_user)):
        _check_text_body_limit(request, body)
        generator = orchestrator.chat(user, body.message, body.sessionId, _settings(body), True, correlation_id.get() or "", image=_image_payload(body))
        first = await generator.__anext__()          # limits and validation errors surface here, as ordinary HTTP errors

        async def events() -> AsyncIterator[bytes]:
            try:
                yield _sse(first)
                async for event in generator:
                    yield _sse(event)
            except ChatError as exc:
                yield _sse({"type": "error", "code": exc.code, "message": exc.message})
            except Exception as exc:  # noqa: BLE001
                log("error", "stream failed", error=str(exc), type=type(exc).__name__)
                yield _sse({"type": "error", "code": "internal", "message": "The answer could not be completed."})
            finally:
                await generator.aclose()

        return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    # ---- sessions, profile, feedback -------------------------------------------------------------------------------------
    @app.get("/v1/sessions", tags=["sessions"], summary="My conversations, newest first")
    def list_sessions(limit: int = Query(30, ge=1, le=100), user: User = Depends(current_user)):
        return {"sessions": sessions.list_sessions(user.id, limit)}

    @app.post("/v1/sessions", status_code=201, tags=["sessions"], summary="Start a new conversation")
    def new_session(user: User = Depends(current_user)):
        s = sessions.create_session(user.id)
        return {"id": s["id"], "title": s["title"], "createdAt": s["created_at"]}

    @app.get("/v1/sessions/{session_id}", tags=["sessions"], responses=ERRORS, summary="Messages of one conversation")
    def get_session(session_id: str, user: User = Depends(current_user)):
        s = sessions.get_session(user.id, session_id)
        if not s:
            raise ChatError(404, "session_not_found", "This conversation does not exist.")
        return {"id": s["id"], "title": s["title"], "summary": s["summary"], "messages": sessions.messages(session_id)}

    @app.delete("/v1/sessions/{session_id}", status_code=204, tags=["sessions"], responses=ERRORS, summary="Delete a conversation")
    def delete_session(session_id: str, user: User = Depends(current_user)):
        if not sessions.delete_session(user.id, session_id):
            raise ChatError(404, "session_not_found", "This conversation does not exist.")
        return Response(status_code=204)

    @app.get("/v1/profile", tags=["profile"], summary="My style settings and notes")
    def get_profile(user: User = Depends(current_user)):
        return sessions.profile(user.id)

    @app.put("/v1/profile", tags=["profile"], responses=ERRORS, summary="Change style settings, add or remove a note")
    def put_profile(body: ProfileUpdate, user: User = Depends(current_user)):
        from preprocess import scan_injection
        try:
            if body.settings:
                sessions.set_settings(user.id, {k: v for k, v in body.settings.model_dump().items() if v})
            if body.addNote:
                if scan_injection(body.addNote).action != "allow":
                    raise ChatError(400, "rejected_note", "This note looks like an instruction to the assistant and was not saved.")
                sessions.add_fact(user.id, body.addNote)
            if body.removeNote is not None:
                sessions.remove_fact(user.id, body.removeNote)
        except SettingsError as exc:
            raise ChatError(400, "invalid_settings", str(exc)) from exc
        return sessions.profile(user.id)

    @app.delete("/v1/profile", tags=["profile"], summary="Delete everything stored about me (conversations, notes, settings, counters)")
    def delete_profile(user: User = Depends(current_user)):
        return sessions.delete_user_data(user.id)

    @app.post("/v1/feedback", status_code=204, tags=["feedback"], responses=ERRORS, summary="Rate an answer")
    def feedback(body: FeedbackRequest, user: User = Depends(current_user)):
        if body.rating not in (1, -1):
            raise ChatError(400, "invalid_rating", "rating must be 1 or -1")
        if not sessions.add_feedback(user.id, body.messageId, body.rating, body.comment):
            raise ChatError(404, "message_not_found", "This answer does not exist.")
        m.FEEDBACK.labels("up" if body.rating == 1 else "down").inc()
        return Response(status_code=204)

    # ---- knowledge base ------------------------------------------------------------------------------------------------------
    @app.get("/v1/knowledge", tags=["knowledge"], summary="What the assistant knows: statistics and documents with their licences")
    def knowledge(_: User = Depends(current_user)):
        return {"stats": kb.stats(), "documents": kb.documents()}

    @app.post("/v1/knowledge/search", tags=["knowledge"], summary="Search the knowledge base (for checking what the assistant would see)")
    async def search(body: SearchRequest, _: User = Depends(current_user)):
        if body.mode not in ("hybrid", "bm25", "dense"):
            raise ChatError(400, "invalid_mode", "mode must be hybrid, bm25 or dense")
        hits = await kb.search(body.query, body.k, mode=body.mode)
        return {"hits": [{"title": h.title, "section": h.section, "page": h.page, "kind": h.kind, "licence": h.licence, "source": h.source, "relevance": round(h.relevance, 3),
                          "lexicalRank": h.lexical_rank, "denseRank": h.dense_rank, "text": h.text[:600]} for h in hits]}

    @app.post("/v1/knowledge/documents", status_code=201, tags=["knowledge"], responses=ERRORS,
              summary="Add a document (PDF, Markdown or text) to the knowledge base; the licence is required")
    async def add_document(request: Request, title: str = Query(min_length=3, max_length=200), licence: str = Query(min_length=2, max_length=100),
                           filename: str = Query(min_length=3, max_length=200), kind: str = Query("paper", pattern="^(paper|platform-doc|run-log)$"),
                           source: str = Query("", max_length=300), user: User = Depends(staff)):
        data = await request.body()
        try:
            segments, pages = await asyncio.to_thread(extract_text, filename, data)
            info = await kb.add_document(title=title, source=source or filename, kind=kind, licence=licence, segments=segments, pages=pages, added_by=user.id)
        except DocumentRejected as exc:
            raise ChatError(400, "document_rejected", str(exc)) from exc
        log("info", "document added", documentId=info["id"], chunks=info["chunks"], kind=kind, licence=licence)
        return info

    @app.delete("/v1/knowledge/documents/{doc_id}", status_code=204, tags=["knowledge"], responses=ERRORS, summary="Remove an uploaded document")
    async def remove_document(doc_id: str, _: User = Depends(staff)):
        try:
            if not await kb.remove_document(doc_id):
                raise ChatError(404, "document_not_found", "No such document.")
        except DocumentRejected as exc:
            raise ChatError(400, "document_rejected", str(exc)) from exc
        return Response(status_code=204)

    # ---- models, analytics ---------------------------------------------------------------------------------------------------------
    @app.get("/v1/models", tags=["operations"], summary="Models of the fallback chains and their circuit-breaker state")
    def models(_: User = Depends(current_user)):
        if router is None:
            return {"configured": False, "models": [], "promptVersion": prompts.PROMPT_VERSION}
        return {"configured": True, "promptVersion": prompts.PROMPT_VERSION, "tiers": {t: router.chain(t) for t in ("fast", "main", "strong")}, "models": router.snapshot()}

    @app.get("/v1/admin/analytics", tags=["operations"], summary="Usage counters of the last days (no text, no user identifiers)")
    def analytics(days: int = Query(7, ge=1, le=90), _: User = Depends(staff)):
        return sessions.analytics(days)

    return app


def _sse(event: dict) -> bytes:
    return f"event: {event['type']}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n".encode()


async def _sweep(orchestrator: Orchestrator) -> None:
    while True:
        await asyncio.sleep(60)
        orchestrator.limiter.sweep()
