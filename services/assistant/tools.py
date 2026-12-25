"""Tools the assistant can use. All are read-only and run with the signed-in user's own token against the platform's gateway,
so the platform's own access rules apply (a researcher sees only their jobs and results; the assistant cannot see more than
the user can).

    get_job_status        GET /api/retrieval/jobs/{id}
    get_result            GET /api/registry/results/{id}            (parameters, reliability flag, provenance)
    list_my_results       GET /api/registry/results                  (the user's newest results)
    list_model_versions   GET /api/catalog/model-versions            (usable or all)
    list_datasets         GET /api/catalog/datasets                  (licences, terms for export)
    calculator            local, safe arithmetic (no eval): + - * / ** %, log10, ln, sqrt, exp, abs, round, min, max, pi, e

The model does not call tools by itself. The planner (orchestrator.py) returns JSON; `validate_call` checks name and arguments
against the schemas below (types, UUID format, ranges) and unknown fields are dropped, so a manipulated plan cannot reach other
endpoints or add parameters. Results are shortened, stripped of personal fields and scanned for instruction-like text before a
model sees them.
"""
from __future__ import annotations

import ast
import asyncio
import json
import math
import operator
import re
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

from observability import log
from preprocess import UUID, neutralise, sanitize_untrusted

MAX_RESULT_CHARS = 5000
# agentUserId: the platform names the user who started a run in provenance (a curator may read a shared result of another user)
PERSONAL_FIELDS = {"userId", "email", "ownerId", "agentUserId", "passwordHash", "password"}


class ToolError(Exception):
    """Shown to the model as the tool's result, so the answer can say what went wrong."""


@dataclass(frozen=True)
class ToolContext:
    token: str           # the user's bearer token, forwarded as it came
    user_id: str
    roles: Tuple[str, ...]
    correlation_id: str


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    params: Dict[str, dict]            # name -> {"type": "uuid"|"int"|"bool"|"enum"|"string", ...}
    required: Tuple[str, ...]
    run: Callable[["PlatformClient", dict, ToolContext], "asyncio.Future"]


class PlatformClient:
    def __init__(self, base_url: str, timeout_s: float = 6.0, http: Optional[httpx.AsyncClient] = None):
        self.base = base_url.rstrip("/")
        self.http = http or httpx.AsyncClient(timeout=httpx.Timeout(timeout_s, connect=2.0))

    async def aclose(self) -> None:
        await self.http.aclose()

    async def get(self, path: str, ctx: ToolContext, params: Optional[dict] = None) -> Any:
        try:
            response = await self.http.get(self.base + path, params=params,
                                           headers={"authorization": f"Bearer {ctx.token}", "x-correlation-id": ctx.correlation_id})
        except httpx.TimeoutException as exc:
            raise ToolError("the platform did not answer in time") from exc
        except httpx.HTTPError as exc:
            raise ToolError(f"the platform is not reachable ({type(exc).__name__})") from exc
        if response.status_code == 404:
            raise ToolError("not found, or not visible to this user")
        if response.status_code in (401, 403):
            raise ToolError("this user is not allowed to read it" if response.status_code == 403 else "the session has expired")
        if response.status_code == 429:
            raise ToolError("the platform asks to slow down; try again in a minute")
        if response.status_code >= 400:
            raise ToolError(f"the platform answered with an error ({response.status_code})")
        try:
            return response.json()
        except ValueError as exc:
            raise ToolError("the platform answered with something that is not JSON") from exc


def _strip(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _strip(v) for k, v in value.items() if k not in PERSONAL_FIELDS}
    if isinstance(value, list):
        return [_strip(v) for v in value]
    return value


def _compact(value: Any) -> Any:
    """Long arrays (spectra, histograms) are replaced by their length and the first elements."""
    if isinstance(value, list) and len(value) > 12:
        return {"count": len(value), "first": [_compact(v) for v in value[:5]]}
    if isinstance(value, dict):
        return {k: _compact(v) for k, v in value.items()}
    return value


def _clean_strings(value: Any, found: set) -> Any:
    """Instruction-like text is replaced in the string values only, so one hostile field does not destroy the rest of the answer."""
    if isinstance(value, str):
        clean, categories = sanitize_untrusted(value)
        found.update(categories)
        return clean
    if isinstance(value, dict):
        return {k: _clean_strings(v, found) for k, v in value.items()}
    if isinstance(value, list):
        return [_clean_strings(v, found) for v in value]
    return value


def render(value: Any) -> Tuple[str, Tuple[str, ...]]:
    found: set = set()
    text = json.dumps(_clean_strings(_compact(_strip(value)), found), ensure_ascii=False, separators=(",", ":"))
    if len(text) > MAX_RESULT_CHARS:
        text = text[:MAX_RESULT_CHARS] + "…[shortened]"
    return neutralise(text), tuple(sorted(found))


# ---- calculator -------------------------------------------------------------------------------------------------

_BIN = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.Pow: operator.pow, ast.Mod: operator.mod}
_FUNCS = {"log10": math.log10, "ln": math.log, "sqrt": math.sqrt, "exp": math.exp, "abs": abs, "round": round, "min": min, "max": max}
_CONST = {"pi": math.pi, "e": math.e}


def calculate(expression: str) -> float:
    if len(expression) > 200:
        raise ToolError("the expression is too long")
    try:
        tree = ast.parse(expression.replace("^", "**").replace(",", ".") if "(" not in expression else expression.replace("^", "**"), mode="eval")
    except SyntaxError as exc:
        raise ToolError("the expression cannot be parsed") from exc

    def walk(node, depth=0):
        if depth > 20:
            raise ToolError("the expression is too deeply nested")
        if isinstance(node, ast.Expression):
            return walk(node.body, depth + 1)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in _BIN:
            left, right = walk(node.left, depth + 1), walk(node.right, depth + 1)
            if isinstance(node.op, ast.Pow) and (abs(right) > 100 or abs(left) > 1e100):
                raise ToolError("the power is too large")
            return _BIN[type(node.op)](left, right)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
            value = walk(node.operand, depth + 1)
            return -value if isinstance(node.op, ast.USub) else value
        if isinstance(node, ast.Name) and node.id in _CONST:
            return _CONST[node.id]
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS and not node.keywords and len(node.args) <= 3:
            return _FUNCS[node.func.id](*[walk(a, depth + 1) for a in node.args])
        raise ToolError("only numbers, + - * / ** %, parentheses and the functions log10, ln, sqrt, exp, abs, round, min, max are allowed")

    try:
        result = walk(tree)
    except (ValueError, ZeroDivisionError, OverflowError) as exc:
        raise ToolError(f"cannot compute: {exc}") from exc
    if isinstance(result, float) and (math.isnan(result) or math.isinf(result)):
        raise ToolError("the result is not a finite number")
    return result


# ---- the tools --------------------------------------------------------------------------------------------------

async def _job(client: PlatformClient, a: dict, ctx: ToolContext):
    return await client.get(f"/api/retrieval/jobs/{a['job_id']}", ctx)


# A list shows its newest result in full and these fields of the others: a full item is over 1,000 characters.
RESULT_SUMMARY_FIELDS = ("id", "jobId", "createdAt", "isInDistribution", "oodScore", "modelVersionId", "visibility")
CATALOG_TIMEOUT_S = 2.0   # inside the tool's own time limit: a slow catalog must not cost the result that was already read
# oodScore is a distance: without this sentence a model can take a higher score for a more reliable result.
OOD_MEANING = "oodScore: distance from the training data, lower is closer; isInDistribution=false: above the threshold, unreliable"


async def _with_parameter_names(client: PlatformClient, result: dict, ctx: ToolContext) -> dict:
    """The registry stores a parameter as a number; its code, name and unit are in the catalog. When the catalog does not
    answer, the result says so, so that the model does not guess which quantity a number is."""
    if not isinstance(result.get("parameters"), list):
        return result
    try:
        catalog = await asyncio.wait_for(client.get("/api/catalog/parameters", ctx), CATALOG_TIMEOUT_S)
        names = {p["id"]: {k: p[k] for k in ("code", "name", "unit")} for p in catalog}
    except (ToolError, asyncio.TimeoutError, TypeError, KeyError) as exc:
        log("warn", "parameter names unavailable", error=type(exc).__name__)
        return {**result, "parameterNames": "not available now: do not guess which quantity a parameterId is"}
    return {**result, "parameters": [{**names.get(v.get("parameterId"), {}), **v} if isinstance(v, dict) else v for v in result["parameters"]]}


def _summary(item: Any) -> Any:
    if not isinstance(item, dict):
        return item
    short = {k: item[k] for k in RESULT_SUMMARY_FIELDS if k in item}
    provenance = item.get("provenance")
    if isinstance(provenance, dict) and "softwareVersion" in provenance:   # a "stub..." version means placeholder values
        short["softwareVersion"] = provenance["softwareVersion"]
    return short


async def _result(client: PlatformClient, a: dict, ctx: ToolContext):
    value = await client.get(f"/api/registry/results/{a['result_id']}", ctx)
    if not isinstance(value, dict):
        return value
    return {**await _with_parameter_names(client, value, ctx), "reliability": OOD_MEANING}


async def _results(client: PlatformClient, a: dict, ctx: ToolContext):
    params = {"limit": a.get("limit", 5), "order": "newest"}
    if "in_distribution" in a:   # the registry's own parameter is inDistribution (false = only results flagged as unusual)
        params["inDistribution"] = str(a["in_distribution"]).lower()
    value = await client.get("/api/registry/results", ctx, params)
    if not isinstance(value, dict) or not isinstance(value.get("items"), list):
        return value
    items = value["items"]
    if items and isinstance(items[0], dict):
        items = [await _with_parameter_names(client, items[0], ctx), *map(_summary, items[1:])]
    return {"reliability": OOD_MEANING, "total": value.get("total"), "items": items}


async def _models(client: PlatformClient, a: dict, ctx: ToolContext):
    return await client.get("/api/catalog/model-versions", ctx, {"usable": str(a.get("usable", True)).lower()})


async def _datasets(client: PlatformClient, a: dict, ctx: ToolContext):
    return await client.get("/api/catalog/datasets", ctx)


async def _calc(client: PlatformClient, a: dict, ctx: ToolContext):
    value = calculate(a["expression"])
    return {"expression": a["expression"], "value": value}


TOOLS: Dict[str, Tool] = {t.name: t for t in [
    Tool("get_job_status", "Status of one of the user's retrieval jobs (queued, running, succeeded, failed) with its model version.",
         {"job_id": {"type": "uuid"}}, ("job_id",), _job),
    Tool("get_result", "One retrieval result: estimated parameters with intervals, reliability (out-of-distribution) flag, model version and provenance.",
         {"result_id": {"type": "uuid"}}, ("result_id",), _result),
    Tool("list_my_results", "The user's newest retrieval results (id, reliability flag, model version); optional in_distribution=false keeps only results flagged as unusual.",
         {"limit": {"type": "int", "min": 1, "max": 10}, "in_distribution": {"type": "bool"}}, (), _results),
    Tool("list_model_versions", "Model versions of the platform: usable (active and calibrated) or all, with training data and status.",
         {"usable": {"type": "bool"}}, (), _models),
    Tool("list_datasets", "Datasets the models are trained on, with licences and whether derived results may be exported.",
         {}, (), _datasets),
    Tool("calculator", "Exact arithmetic for conversions, e.g. 10**-4 * 1e6 for a mixing ratio in ppm, or log10(2.5e-4).",
         {"expression": {"type": "string", "max": 200}}, ("expression",), _calc),
]}


def catalogue() -> str:
    lines = []
    for tool in TOOLS.values():
        args = ", ".join(f"{n}{'' if n in tool.required else '?'}:{spec['type']}" for n, spec in tool.params.items()) or "no arguments"
        lines.append(f"- {tool.name}({args}): {tool.description}")
    return "\n".join(lines)


def validate_call(name: Any, arguments: Any) -> Tuple[str, dict]:
    """Checks one planned call. Returns (name, clean arguments) or raises ToolError."""
    if not isinstance(name, str) or name not in TOOLS:
        raise ToolError(f"unknown tool {str(name)[:40]!r}")
    tool = TOOLS[name]
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise ToolError("arguments must be an object")
    clean: Dict[str, Any] = {}
    for key, spec in tool.params.items():
        if key not in arguments:
            continue
        value, kind = arguments[key], spec["type"]
        if kind == "uuid":
            if not isinstance(value, str) or not UUID.fullmatch(value.strip()):
                raise ToolError(f"{key} must be a UUID")
            clean[key] = value.strip().lower()
        elif kind == "int":
            if isinstance(value, bool) or not isinstance(value, int) or not spec["min"] <= value <= spec["max"]:
                raise ToolError(f"{key} must be an integer from {spec['min']} to {spec['max']}")
            clean[key] = value
        elif kind == "bool":
            if not isinstance(value, bool):
                raise ToolError(f"{key} must be true or false")
            clean[key] = value
        elif kind == "string":
            if not isinstance(value, str) or not value.strip() or len(value) > spec["max"]:
                raise ToolError(f"{key} must be a non-empty string of at most {spec['max']} characters")
            clean[key] = value.strip()
    missing = [r for r in tool.required if r not in clean]
    if missing:
        raise ToolError(f"missing argument {missing[0]}")
    return name, clean


async def run_tool(client: PlatformClient, name: str, arguments: dict, ctx: ToolContext, timeout_s: float) -> Tuple[str, Tuple[str, ...]]:
    """Returns (text for the model, injection categories found in it). Raises ToolError."""
    tool = TOOLS[name]
    try:
        value = await asyncio.wait_for(tool.run(client, arguments, ctx), timeout=timeout_s)
    except asyncio.TimeoutError as exc:
        raise ToolError("the tool timed out") from exc
    return render(value)


def rule_based_plan(text: str) -> List[Tuple[str, dict]]:
    """Fallback when the planner model is unavailable or answered nonsense: identifiers in the question decide.
    A UUID alone is ambiguous (job or result): both are asked, which costs one extra call and never guesses."""
    plan: List[Tuple[str, dict]] = []
    ids = list(dict.fromkeys(m.group(0).lower() for m in UUID.finditer(text)))
    lowered = text.lower()
    for ident in ids[:2]:
        wants_job = bool(re.search(r"\bjob\b|задач|запуск|статус|status", lowered))
        wants_result = bool(re.search(r"\bresult\b|результат|провен|reliab|надёжн|параметр", lowered))
        if wants_job or not wants_result:
            plan.append(("get_job_status", {"job_id": ident}))
        if wants_result or not wants_job:
            plan.append(("get_result", {"result_id": ident}))
    if not ids:
        if re.search(r"\b(datasets?|licen[cs]es?)\b|датасет|лицензи", lowered):
            plan.append(("list_datasets", {}))
        if re.search(r"model versions?|верси\w* модел", lowered):
            plan.append(("list_model_versions", {"usable": True}))
        if re.search(r"\b(my|latest|recent|newest|last)\b.{0,20}\bresults?\b|мои результаты|последни\w* результат", lowered):
            plan.append(("list_my_results", {"limit": 5}))
    return plan[:3]
