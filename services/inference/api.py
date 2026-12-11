"""Presentation layer of the inference service: the HTTP API on FastAPI (served by uvicorn, main.py).

    GET  /health/live    the process answers
    GET  /health/ready   the model is loaded and the worker is connected to RabbitMQ
    GET  /metrics        Prometheus metrics (not in the OpenAPI description)
    GET  /model          which model backend is loaded (name, softwareVersion, stub flag, parameters)
    POST /infer          one spectrum → parameters (direct calls and checks; the platform's jobs go through RabbitMQ)
    GET  /openapi.json   OpenAPI description generated from the code

The service is internal (not routed by the gateway, not published by Docker Compose). Every error answer has the
same shape as in the Node services (ErrorBody: statusCode, error, message, correlationId).
"""
from __future__ import annotations

import json
import re
import time
import uuid
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Callable, List, Optional

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from opentelemetry import propagate, trace
from opentelemetry.trace import SpanKind, Status, StatusCode
from prometheus_client import CONTENT_TYPE_LATEST, Histogram, generate_latest
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from model_backend import ModelOutputError
from observability import correlation_id, log
from service import InferenceService, ModelNotReady

MAX_BODY_BYTES = 1_000_000  # the same limit as the old endpoint; a 10,000-point spectrum is about 0.6 MB
CORRELATION_HEADER = "x-correlation-id"
CODE_PATTERN = r"^[a-z0-9_]{1,40}$"  # catalog.parameter.code (InferenceRequested contract)

HTTP_DURATION = Histogram("exo_http_request_duration_seconds", "Duration of HTTP requests answered by the service",
                          ["method", "route", "status"], buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10))
tracer = trace.get_tracer("exo-inference")


# ---- request and response models (the same rules as services/common/contracts/InferenceRequested.schema.json) ----

class SpectrumPointIn(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    wavelength_um: float = Field(gt=0, description="Wavelength of the bin centre, micrometres")
    depth: float = Field(ge=0, le=1, description="Transit depth (Rp/Rs)^2")
    depth_err: float = Field(gt=0, description="1-sigma uncertainty of the depth")


class InferRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", json_schema_extra={"example": {
        "parameters": ["temperature", "log_h2o"],
        "spectrum": [{"wavelength_um": 1.0, "depth": 0.0145, "depth_err": 4e-5},
                     {"wavelength_um": 1.9, "depth": 0.0146, "depth_err": 4e-5}]}})
    parameters: List[str] = Field(min_length=1, max_length=50, description="Parameter codes to estimate, in this order")
    spectrum: List[SpectrumPointIn] = Field(min_length=1, max_length=10000)

    def codes_valid(self) -> Optional[str]:
        bad = [p for p in self.parameters if not re.fullmatch(CODE_PATTERN, p)]
        return f"parameter codes must match {CODE_PATTERN}: {bad}" if bad else None


class ParameterOut(BaseModel):
    code: str
    median: float
    ci68: List[float] = Field(description="[lower, upper] of the 68 % credible interval")
    ci95: List[float] = Field(description="[lower, upper] of the 95 % credible interval")


class InferResponse(BaseModel):
    parameters: List[ParameterOut]
    oodScore: float = Field(description="Out-of-distribution score of the input; above oodThreshold the result is unreliable")
    oodThreshold: float
    softwareVersion: str = Field(description="Model version; 'stub-…' means placeholder values, not a retrieval")


class ModelOut(BaseModel):
    name: str
    softwareVersion: str
    stub: bool = Field(description="True while the placeholder model is loaded: its numbers are not a retrieval")
    parameters: List[str]


class HealthOut(BaseModel):
    status: str
    model: Optional[str] = None
    messageBroker: Optional[str] = None


class ErrorBody(BaseModel):
    statusCode: int
    error: str
    message: str
    correlationId: Optional[str] = None


# The "error" names of the Node services (NestJS HttpStatus), so every service answers an error the same way.
NEST_NAMES = {411: "LENGTH_REQUIRED", 413: "PAYLOAD_TOO_LARGE", 422: "UNPROCESSABLE_ENTITY"}


def error_response(status: int, message: str) -> JSONResponse:
    body = ErrorBody(statusCode=status, error=NEST_NAMES.get(status, HTTPStatus(status).name), message=message, correlationId=correlation_id.get())
    return JSONResponse(body.model_dump(), status_code=status)


ERRORS = {400: {"model": ErrorBody, "description": "Invalid request"}, 411: {"model": ErrorBody, "description": "No Content-Length"}, 413: {"model": ErrorBody, "description": "Body over 1 MB"},
          500: {"model": ErrorBody, "description": "The model failed"}, 503: {"model": ErrorBody, "description": "The model is loading"}}


def create_app(service: InferenceService, broker_connected: Callable[[], bool] = lambda: True,
               on_startup: Callable[[], None] = lambda: None, on_shutdown: Callable[[], None] = lambda: None) -> FastAPI:
    """Builds the app. main.py passes the worker's connection state and its start/stop; the tests pass fakes."""

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        service.load()
        log("info", "model loaded", **{"model": service.info().name, "softwareVersion": service.info().software_version})
        on_startup()
        yield
        on_shutdown()

    app = FastAPI(title="Exo Retrieval — inference service (internal)", version="1.1.0", lifespan=lifespan,
                  docs_url=None, redoc_url=None,  # no Swagger UI: it would load scripts from a CDN; the JSON is enough
                  description="Runs the atmospheric-retrieval model. Internal: the platform sends its jobs through "
                              "RabbitMQ (docs/architecture/asyncapi.yaml); this API is for health checks, metrics and direct checks. "
                              "No authentication: the service is reachable only inside the Compose network (not routed by the "
                              "gateway, no published port).",
                  license_info={"name": "MIT", "identifier": "MIT"},
                  servers=[{"url": "http://inference:8000", "description": "Inside the Compose network only"}])

    def openapi_with_security():
        # Explicitly no security scheme (internal service), so the description does not look like an omission.
        if app.openapi_schema is None:
            from fastapi.openapi.utils import get_openapi
            app.openapi_schema = get_openapi(title=app.title, version=app.version, description=app.description, routes=app.routes,
                                             license_info=app.license_info, servers=app.servers)
            app.openapi_schema["security"] = []
        return app.openapi_schema
    app.openapi = openapi_with_security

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
                if request.method == "POST" and length is None:
                    # A body without a declared length (chunked) could be of any size: the limit is checked before reading.
                    response = error_response(411, "Send the request with a Content-Length header.")
                elif int(length or 0) > MAX_BODY_BYTES:
                    response = error_response(413, "The request is larger than 1 MB.")
                else:
                    response = await call_next(request)
            except Exception as exc:  # noqa: BLE001 — answered here, so the 500 also gets the correlation ID and a metric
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
            HTTP_DURATION.labels(request.method, getattr(route, "path", "unmatched"), str(response.status_code)).observe(
                time.perf_counter() - started)
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, exc: RequestValidationError):
        first = exc.errors()[0] if exc.errors() else {}
        where = ".".join(str(x) for x in first.get("loc", ()) if x != "body")
        return error_response(400, f"{where}: {first.get('msg', 'invalid value')}" if where else "The request body is not valid JSON.")

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        return error_response(exc.status_code, "Not found" if exc.status_code == 404 else str(exc.detail))

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception):
        log("error", "unexpected error", error=str(exc), type=type(exc).__name__)
        return error_response(500, "Internal server error")

    @app.get("/health/live", response_model=HealthOut, tags=["health"])
    def live():
        return HealthOut(status="ok")

    @app.get("/health/ready", response_model=HealthOut, responses={503: {"model": HealthOut}}, tags=["health"])
    def ready():
        model_ok, broker_ok = service.ready, broker_connected()
        body = HealthOut(status="ok" if model_ok and broker_ok else "unavailable",
                         model="ok" if model_ok else "loading", messageBroker="ok" if broker_ok else "down")
        return JSONResponse(body.model_dump(), status_code=200 if model_ok and broker_ok else 503)

    @app.get("/metrics", include_in_schema=False)
    def metrics():
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

    @app.get("/model", response_model=ModelOut, tags=["model"])
    def model():
        info = service.info()
        return ModelOut(name=info.name, softwareVersion=info.software_version, stub=info.stub, parameters=info.parameters)

    @app.post("/infer", response_model=InferResponse, responses=ERRORS, tags=["model"])
    async def infer(request: InferRequest, raw: Request):
        # The model gets the numbers exactly as sent (json.loads of the body), as on the RabbitMQ path, so both entry
        # points give the same answer for the same spectrum; pydantic has already checked every rule above.
        problem = request.codes_valid()
        if problem:
            return error_response(400, problem)
        body = json.loads(await raw.body())
        try:
            # The model runs in the thread pool, so a slow model does not block the event loop.
            answer = await run_in_threadpool(service.infer, body, "http")
        except ModelNotReady:
            return error_response(503, "The model is still loading. Try again in a moment.")
        except ModelOutputError as e:
            log("error", "model run failed", error=str(e))
            return error_response(500, "The model could not process this spectrum.")
        except ValueError as e:
            # The backend rejects the input itself (e.g. the surrogate's wavelength grid or bin count): a client error.
            return error_response(400, str(e) or "The model cannot use this spectrum.")
        except ArithmeticError as e:
            log("error", "model run failed", error=str(e))
            return error_response(500, "The model could not process this spectrum.")
        log("info", "inference (http)", parameters=len(request.parameters), points=len(request.spectrum))
        return answer

    return app
