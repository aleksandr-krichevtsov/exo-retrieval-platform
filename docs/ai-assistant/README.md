# AI assistant (criterion 6)

**Status:** implemented and verified locally (14–15 December 2026; service tests and live dialogs repeated on 25 December 2026; `DEF-035` restart embedder fix and frontend grouped-citation parsing added on 29 December 2026) with automated offline tests (150 service tests, 91 % coverage, 140 container static checks, 114 web tests, 125/126 service suite tests with 1 skipped on Windows), local Docker Compose build and health check (`exo/assistant:0.1.0` and `exo/web:0.1.0` built and healthy under the 384 MiB limit; gateway `/health/ready` reports `"assistant":"ok"`, `/api/assistant/openapi.json` serves OpenAPI 3.1.0), and the student's live Gemini API key and browser-downloaded open-access papers: model identifier check ([models-check.md](evidence/models-check.md)), seven CC BY methods papers ingested ([papers-ingest.md](evidence/papers-ingest.md), 118 PDF pages), generation-limit diagnosis ([generation-diagnosis.md](evidence/generation-diagnosis.md)), live example dialogs ([dialogs-gemini.md](evidence/dialogs-gemini.md), run of 25 December 2026: 15 of 15 pipeline expectations met, zero cut-off answers; the run of 15 December met 12 of 15 and had two factual errors, described below), and live concurrent load test ([loadtest-gemini.md](evidence/loadtest-gemini.md), 36/36 HTTP 200, p95 13.03 s — 10 s limit **not met**). Items not yet run or incomplete — Gemini-embedding retrieval evaluation (stopped on API quota at 900 of 1,909 passages in that snapshot), Grafana/Prometheus live inspection and `promtool`, and a dialog through the cloud deployment (the assistant is deployed to Azure since 19 December 2026 and its API answers through the public gateway; no live dialog there is recorded) — stay marked 🟡 or ⚠️ below (see [What has not been run yet](#what-has-not-been-run-yet)).

## Context

The platform estimates the atmospheric parameters of exoplanets from transit spectra with a neural surrogate and says how far the result can be trusted ([docs/ml](../ml/README.md)). A researcher or an archive curator who looks at a result has two kinds of questions: *what does this number mean and how was it obtained* (methods, calibration, reliability flag, dataset licence), and *what happened in my run* (status of a job, parameters of a result, which model version made it). Answering them by hand means reading the model card, the data description and the run logs side by side. The assistant answers both kinds in the user's language, **only from the platform's documentation, open-access methods papers and the user's own jobs and results**, and shows the passages and tool results it used, so that an answer can be checked. It is an interpreter of results, not a general chatbot: what it cannot find it says it cannot find.

![Architecture](diagrams/architecture.svg)

*Figure 1 – Three layers: web page → assistant service → LLM API. Source: [architecture.dot](diagrams/architecture.dot).*

## Claimed → where → how to check

State: ✅ done and checked here; 🟡 written and tested with doubles, needs the student's key, network or Docker (one command each, see the last column); ⚠️ partial.

### Minimum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Multi-layer architecture UI → backend → LLM API | ✅ | `web/src/pages/assistant.tsx`, `web/src/features/assistant/` → `services/assistant/` (FastAPI) → Gemini REST API (`llm.py`); gateway route and nginx location in between | Figure 1; `docker compose config` shows the service; `cd services/assistant && python -m unittest discover -s tests -t .` |
| Documented system prompt and at least three prompt templates | ✅ | [prompts.md](prompts.md) (generated from `prompts.py`; 8-part system prompt; templates T1 methods, T2 run, T3 platform, T4 planner, T5 summary, T6 JSON) | `python scripts/write_prompt_docs.py --check` (also a unit test) |
| Input validation | ✅ | `preprocess.normalise` (length ≤ 4,000 characters, control and zero-width characters removed, Unicode normalised), Pydantic models in `api.py`, schema validation of tool calls | tests `test_input_validation`, `test_control_characters_are_removed`, `test_planner_cannot_call_unknown_tools_or_extra_arguments` |
| Error handling and API limits | ✅ | `llm.py`: classified errors (rate limit, timeout, 5xx, rejected key, safety block, unknown model), retry with back-off and `Retry-After`, client-side token bucket per model, circuit breaker, fallback chain; labelled degraded answer when no model works; exercised live in [models-check.md](evidence/models-check.md), [dialogs-gemini.md](evidence/dialogs-gemini.md) (D05 answered by the fallback `gemini-3.1-flash-lite`; in the [run of 15 December](evidence/dialogs-gemini-2026-12-15.md) all model turns fell back and `model circuit opened` was logged 3×), [loadtest-gemini.md](evidence/loadtest-gemini.md) (12 labelled degraded answers under burst load, zero 5xx) and [generation-diagnosis.md](evidence/generation-diagnosis.md) (429 `RESOURCE_EXHAUSTED` classified) | tests `test_fallback_*`, `test_rate_limited_*`, `test_circuit_breaker_*`, `test_all_models_down_*`; live evidence files above |
| Logging | ✅ | JSON logs with `correlationId`; question text is **not** logged (a 12-character digest and lengths only; `LOG_CONTENT=1` is an opt-in for debugging) | `test_api_key_never_in_response_or_logs` checks only the response and the prompts sent to the model, not the log; the log behaviour is read from `orchestrator.py` ("chat answered" line) — run the service and read the log |
| API keys in environment variables, not in code | ✅ | `GEMINI_API_KEY` / `GEMINI_API_KEY_FILE` (`secret_env.py`); Compose secret `gemini_api_key` in the production file; `.env.example` has an empty value | `grep -rn "AIza" .` finds only the fake key `AIza-test-key-0000` in `tests/test_check_models.py`, the corpus snapshot (which contains this text) and this README; no real key exists in the repository; `node scripts/check-containers.mjs` (140 checks; the assistant is the only service container on the `llm` network, the one with a route to the Internet; containers that publish a port, such as the web server and Grafana, are on the `public` network too) |
| Protection against prompt injection | ✅ | [Security](#security-and-privacy) | tests `test_prompt_injection_*`, `test_injection_in_*`, `test_canary_leak_is_replaced`; [dialogs](evidence/dialogs-fake.md) D10, D13 |
| Rate limiting | ✅ | per-user requests per minute (20), daily token budget (200,000), concurrency gate (16); HTTP 429 with `Retry-After` (503 when the gate is full); the gateway has its own limit | tests `test_per_user_rate_limit`, `test_daily_token_budget`, `test_concurrency_gate` |
| At least 10 example dialogs | ✅ | [evidence/dialogs-fake.md](evidence/dialogs-fake.md) (14 dialogs, 15/15 pipeline expectations met with scripted model) and [evidence/dialogs-gemini.md](evidence/dialogs-gemini.md) (14 dialogs, 15/15 pipeline expectations met against the live Gemini API on 25 December 2026, zero cut-off answers; the earlier runs are described under [Models and fallback](#models-and-fallback)) | `python scripts/dialogs.py`; live: `GEMINI_API_KEY=… python scripts/dialogs.py --mode gemini --write` |
| Response time under 10 s | ⚠️ | offline service overhead: p95 0.16 s ([loadtest-fake.md](evidence/loadtest-fake.md)); sequential live dialogs of 25 December: 6.0–30.3 s across 12 model-answered turns, **8 of them above 10 s** ([dialogs-gemini.md](evidence/dialogs-gemini.md); 0.9–7.2 s in the [run of 15 December](evidence/dialogs-gemini-2026-12-15.md)); 12-user concurrent live burst: p50 2.80 s, **p95 13.03 s (10 s limit NOT MET)**, max 19.64 s ([loadtest-gemini.md](evidence/loadtest-gemini.md), pre-patch-4 run under free-tier key rate limits) | `GEMINI_API_KEY=… python scripts/loadtest.py --mode gemini --write`; alert `AssistantSlow` fires above 10 s (95th percentile) |
| 10 or more simultaneous users | ✅ (service) / ⚠️ (live API) | test `test_twelve_users_at_once_all_get_answers`; [loadtest-fake.md](evidence/loadtest-fake.md) (12 users, 36/36 `ok`); [loadtest-gemini.md](evidence/loadtest-gemini.md) (12 users, 36/36 HTTP 200: 24 `ok` and 12 labelled `degraded` under free-tier RPM limits, p95 13.03 s > 10 s) | as above |
| Cyrillic | ✅ | language detection, Russian refusals and answers, Russian question → English technical terms (`expand_ru_query`) → retrieval; the page sends and shows Russian text (its own labels are English like the rest of the platform) | tests `test_russian_question_and_russian_refusal`; dialog D02 ([fake](evidence/dialogs-fake.md), [live](evidence/dialogs-gemini.md) — answered in Russian with the fixed threshold 11.6532; the [run of 15 December](evidence/dialogs-gemini-2026-12-15.md) wrongly said no fixed threshold exists) |
| Dialog history | ✅ | sessions in SQLite, last 8 turns sent verbatim, older turns summarised (T5), per-user, deletable | tests `test_follow_up_uses_history`, `test_context_is_compressed_when_it_grows`, `test_sessions_are_private_and_deletable` |
| Documentation | ✅ | this document, [prompts.md](prompts.md), [services/assistant/README.md](../../services/assistant/README.md), OpenAPI at `/openapi.json` | read |

### Maximum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Several models with a fallback | ✅ | three tiers (fast, main, strong; by default main and strong share `gemini-3-flash-preview`, see [Models and fallback](#models-and-fallback)); each tier tries its own model, then (for fast and strong) the main model, then the fallback `gemini-3.1-flash-lite`; identifiers verified live in [evidence/models-check.md](evidence/models-check.md) (15 Dec 2026) and live fallback exercised in [evidence/dialogs-gemini.md](evidence/dialogs-gemini.md) (D05), live circuit breaker in the [run of 15 December](evidence/dialogs-gemini-2026-12-15.md) | `GET /v1/models`; `python scripts/check_models.py --call --write` |
| RAG over at least 100 pages of publications and logs, with metrics | ✅ (platform documents, run logs and seven papers) | [Knowledge base](#knowledge-base): about 485 pages of the platform's own documents and run logs are in the snapshot (`corpus/knowledge.jsonl`, 71 documents on 18 December 2026); **seven open-access papers, 118 pages counted in the downloaded files** (all seven passed the check of the licence phrase on 15 December 2026, [evidence/papers-ingest.md](evidence/papers-ingest.md)), were added by `scripts/ingest_papers.py`; together 78 documents, about 600 pages (exact current totals in [retrieval-eval-local.md](evidence/retrieval-eval-local.md)) | `python scripts/build_corpus.py --check`; `python scripts/ingest_papers.py --check`; `GET /v1/knowledge` shows documents, passages and pages |
| Retrieval metrics | ✅ (offline embeddings) / 🟡 (Gemini embeddings) | [evidence/retrieval-eval-local.md](evidence/retrieval-eval-local.md): recall@1/3/5/10, MRR, precision@5 on 60 labelled questions (45 on the platform documents, 15 on the papers; English and Russian), BM25 vs dense vs hybrid; threshold chosen on 20 off-topic questions | `python scripts/eval_retrieval.py --check`; Gemini embeddings: `GEMINI_API_KEY=… python scripts/eval_retrieval.py --embedder gemini --write` |
| At least three tools through the platform API | ✅ (code, schemas, tests and live dialogs with a platform double) / 🟡 (against the running stack) | `tools.py`: `get_job_status`, `get_result`, `list_my_results`, `list_model_versions`, `list_datasets` (all through the gateway with the user's own token) and a local `calculator` | tests `test_job_status_*`, `test_another_users_job_is_not_visible`; dialogs D04–D08, D13 ([fake](evidence/dialogs-fake.md), [live](evidence/dialogs-gemini.md)) |
| Pre- and post-processing | ✅ | before: normalisation, toxicity, injection scan, typo correction (English), Russian term expansion; after: canary check, citation validation, numeric grounding warnings, JSON validation | tests `test_invented_citation_*`, `test_uncited_answer_*`, `test_json_output_on_request` |
| Personalisation | ✅ | answer style (formality, length, level) and remembered notes per user; `remember: …` command | tests `test_style_settings_*`, `test_profile_settings_notes_and_deletion`, `test_remember_command` |
| Multimodality | ⚠️ | documents (PDF, text, Markdown) can be uploaded by staff and are searched; images and voice are not supported | `POST /v1/knowledge/documents`; the "Add document" button of the page (curator and admin) |
| Dashboard | ✅ (file, JSON checked) / 🟡 (not opened in Grafana) | `deploy/grafana/dashboards/exo-assistant.json` (17 panels) | `docker compose up`, Grafana `http://localhost:3000` → dashboard "Exo Retrieval — AI assistant" |
| Structured logs with a correlation id | ✅ | `observability.py`; the id is taken from `x-correlation-id` or created, returned in the header and in error bodies, forwarded to the platform | test `test_correlation_id_is_kept_or_created` |
| Cost monitoring | ✅ (counters) / 🟡 (prices) | `exo_assistant_tokens_total`, `exo_assistant_cost_usd_total`; the cost counter uses `LLM_PRICES` and stays at zero when no prices are configured: **no price is assumed** | `/metrics`; the dashboard |
| Alerts | ✅ (rules parsed as YAML; the gauge of the "models switched off" alert is updated when `/health/ready` is called, which the Docker health check does every 10 s) / 🟡 (`promtool` not available here; not fired) | six rules in `deploy/prometheus/rules.yml`, group `exo-assistant` | `docker compose up`, Prometheus `http://localhost:9090` → Alerts |
| Caching and streaming | ✅ | answer cache for documentation questions; server-sent events with fallback only before the first token | tests `test_answer_cache`, `test_stream_*` |
| OpenAPI | ✅ | `/openapi.json` of the service; Pydantic models with descriptions | `START_ASSISTANT=1 scripts/start-services.sh`, then `curl http://localhost:8100/openapi.json` |
| Developer documentation | ✅ | [Extending the assistant](#extending-the-assistant) and [services/assistant/README.md](../../services/assistant/README.md) | read |
| Benchmarks | ✅ (offline) / ⚠️ (live) | [retrieval-eval-local.md](evidence/retrieval-eval-local.md), [loadtest-fake.md](evidence/loadtest-fake.md), [dialogs-gemini.md](evidence/dialogs-gemini.md), [loadtest-gemini.md](evidence/loadtest-gemini.md) (p95 13.03 s > 10 s), [generation-diagnosis.md](evidence/generation-diagnosis.md); Gemini-embedding retrieval remains 🟡 | scripts above |

### Penalties of the rubric

| Penalty | State | Note |
|---|---|---|
| API keys in the code | ✅ none | see the check above |
| No protection against prompt injection | ✅ none | [Security](#security-and-privacy) |
| Sensitive data in the logs | ✅ none | question text is not logged by default; the fields `userId`, `email`, `ownerId`, `agentUserId`, `passwordHash` and `password` are removed from tool results before the model sees them (other personal data that a platform field might hold is not detected) |
| No handling of API errors and limits | ✅ none | see the error table |
| A simple proxy to the LLM | ✅ not the case | retrieval, tools, checks and limits around the model |
| No documentation of the prompts | ✅ none | [prompts.md](prompts.md) |
| No description of the limitations | ✅ none | [Known limitations](#known-limitations) |
| Not deployed or not accessible | ✅ deployed 19 December 2026 | the assistant runs in the local Docker Compose stack and in Azure (revision `Healthy`, its API description answers through the public gateway: [smoke test](../cloud/evidence/smoke-test-2026-12-19.txt)); it is declared in the Azure template (`infra/main.bicep`, app `assistant`, Gemini key as the Key Vault secret `gemini-api-key`), deployed by the same CD workflow as the platform; the deployment is made on a new Azure subscription (see [docs/cloud](../cloud/README.md#operating-schedule)); `infra/scripts/smoke-test.sh` checks that the assistant answers through the public address |

## How a question is answered

![Pipeline](diagrams/pipeline.svg)

*Figure 2 – The path of one question. Source: [pipeline.dot](diagrams/pipeline.dot).*

Two design points matter for the checks that follow:

- **The model never calls tools or the network by itself.** A small planner prompt (fast model) proposes tool calls as JSON; the service validates names and arguments against the schemas, drops unknown fields, and runs the calls itself with the user's own token. If the planner fails, rules based on identifiers in the question take over (a UUID alone is looked up as a job and as a result).
- **No evidence, no answer.** Passages below the relevance threshold (`MIN_RELEVANCE = 0.45` in `config.py`, the value chosen by `scripts/eval_retrieval.py`: the lowest threshold that rejects at least 95 % of the off-topic questions and keeps the most in-scope questions, see [evidence/retrieval-eval-local.md](evidence/retrieval-eval-local.md)) are dropped; if nothing is left and no tool returned data, the service answers with a fixed refusal **without calling a model**. Out-of-scope questions (the 20 off-topic questions in `eval/offtopic.json`) are rejected this way in 90–95 % of cases offline (see the evaluation).

## Knowledge base

| Part | Content | Licence | How it gets in |
|---|---|---|---|
| Platform documents and run logs | the repository's README files, API guides, model card, data description, cryptography and container documents, and the evidence files of earlier stages (JSON evidence turned into `path: value` lines, numbers copied, never recomputed) | MIT (own work) | `scripts/build_corpus.py` → `corpus/knowledge.jsonl` (a deterministic snapshot; the CI step `--check` fails when it is out of date) |
| Methods papers | seven open-access papers (table below) | CC BY (Creative Commons Attribution; the version number is not recorded or checked) — read on the publisher's page; `scripts/ingest_papers.py` verified the phrase "Creative Commons Attribution License" in all seven downloaded PDFs (118 pages total) on 15 December 2026 | `scripts/ingest_papers.py` → `corpus/papers.jsonl`; [evidence/papers-ingest.md](evidence/papers-ingest.md) lists the real page count, file hash and licence phrase check for each file |
| Uploads | PDF, Markdown or text added by a curator or admin | the uploader must state the licence (mandatory field) | `POST /v1/knowledge/documents` |

Pages are counted as the PDF pages for PDFs and as 2,000 characters per page for text (my own convention, stated here; `GET /v1/knowledge` reports the totals). The count of the snapshot is in the first lines of [evidence/retrieval-eval-local.md](evidence/retrieval-eval-local.md).

| Paper (publisher page counts) | Topic | Licence statement checked |
|---|---|---|
| Vasist et al. 2023, A&A 672, A147 (10 p.) | neural posterior estimation against MultiNest | CC BY, publisher page |
| Gebhard et al. 2025, A&A 693, A42 (16 p.) | flow matching, importance-sampling check | CC BY, publisher page |
| Ardévol Martínez et al. 2024, A&A 681, L14 (7 p.) | sequential neural posterior estimation | CC BY, publisher page |
| Changeat et al. 2025, A&A 699, A219 (27 p.) | cloud and haze parameterisations | CC BY, publisher page |
| Schleich et al. 2025, A&A 704, A223 (19 p.) | how input spectra change retrieval posteriors | CC BY, publisher page |
| Changeat and Yip 2023, RASTI 2, 45–61 (17 p.) | the ABC database used to train the surrogate | "Creative Commons Attribution License", quoted from the open-access notice in the PDF |
| Bachmann et al. 2025, A&A 700, A105 (22 p.) | a nested-sampling retrieval of an HST spectrum | CC BY, publisher page |
| **Total** | **118 pages** (verified 118 / 118 pages in [evidence/papers-ingest.md](evidence/papers-ingest.md); the script stops below 100) | |

Candidates that were **left out** because the licence could not be confirmed: TauREx 3 (the publisher page says all rights reserved), Ardévol Martínez et al. 2022 (A&A 662, A108: "free access", no Creative Commons statement found), Cobb et al. 2019 (the publisher holds the copyright) and Barstow et al. 2020 (licence not verified). The author list of Bachmann et al. is stored as "first author as shown on the publisher page" because only the first author was confirmed.

## Tools

| Tool | Platform endpoint (through the gateway) | Returns |
|---|---|---|
| `get_job_status` | `GET /api/retrieval/jobs/{id}` | status, spectrum and model version, submission, start and finish times |
| `get_result` | `GET /api/registry/results/{id}` | parameters with intervals, in-distribution flag, OOD score and threshold (with one sentence on how to read them), provenance; names and units from `GET /api/catalog/parameters` |
| `list_my_results` | `GET /api/registry/results` | the user's newest results: the newest one in full with parameter names, the others as short entries (ids, time, flag, score, model and software version) |
| `list_model_versions` | `GET /api/catalog/model-versions` | usable or all versions, training data |
| `list_datasets` | `GET /api/catalog/datasets` | datasets, licences, export terms |
| `calculator` | local | safe arithmetic (an AST evaluator, no `eval`) |

All endpoints exist in [openapi.yaml](../api/reference/openapi.yaml). The tools are read-only; the assistant cannot start, change or delete anything. The user's own bearer token is forwarded, so the platform's access rules apply: another user's job answers 404 and the assistant says it found nothing (test `test_another_users_job_is_not_visible`). Results are shortened to 5,000 characters, personal fields (`userId`, `email`, `agentUserId`, …) are removed and instruction-like text is neutralised before a model sees them.

## Models and fallback

| Tier | Used for | Default identifier |
|---|---|---|
| fast | tool planner, conversation summary | `gemini-3.5-flash-lite` |
| main | answers | `gemini-3-flash-preview` |
| strong | comparisons and "why" questions over much evidence, detailed answers | `gemini-3-flash-preview` (the same model as `main`, see below) |
| fallback (after the tier's own model, and after `main` for the fast and strong tiers) | any tier | `gemini-3.1-flash-lite` |

**Live checks of 14 December 2026** (`scripts/check_models.py --call`, eight runs between about 15:37 and 17:44 UTC; ListModels returned 70 models in every run; from about 17:27 UTC the student used a second API key from another account, as he stated, which I could not verify independently). Observed, nothing more:

| Identifier | Result |
|---|---|
| `gemini-3.5-flash-lite` | answered in every run (8 of 8) |
| `gemini-3.1-flash-lite` | answered in every run in which it was configured (7 of 7, runs 2 to 8) |
| `gemini-flash-lite-latest` | answered (1 of 1) |
| `gemini-3-flash-preview` | answered in the three runs in which it was configured (17:38, 17:43, 17:44) |
| `gemini-3.6-flash` | never answered: `UNAVAILABLE` ("high demand") 2 times, timeout 4 times, in the first six runs, with both keys |
| `gemini-3.8-flash` | never answered: `UNAVAILABLE` 3 times, timeout 3 times, in the first six runs, with both keys |
| `gemini-3.5-flash`, `gemini-flash-latest` | `UNAVAILABLE` in every run in which they were tried (2 runs each) |
| `gemini-3.7-flash`, `gemma-4-31b-it` | timeout in every run in which they were tried |
| `gemini-pro-latest` | `RESOURCE_EXHAUSTED`: "You exceeded your current quota" (1 run) |
| `gemini-2.5-flash`, `gemini-2.5-flash-lite` | `NOT_FOUND`, "no longer available to new users", although listed by ListModels (run 1) |

The counts are of calls in the runs listed; they are not a measurement of availability over time. Decision (S6-D16): `main` and `strong` default to `gemini-3-flash-preview`, the only full-size model that answered; the two models that never answered were not kept as defaults, because every request would first pay for a failed call. Consequences, stated plainly: (1) `gemini-3-flash-preview` is a preview model by its name and may change or be withdrawn without notice, so the check must be repeated before the review and the identifier can be changed in `.env`; (2) with the same model in both tiers the tier choice has no effect on which model answers (the code keeps it, so that a stronger model can be configured later); (3) the quality of answers from this model is not measured here; (4) a name listed by ListModels is not proof that a model can be called, which is why the script makes a call.

Because a slow model is usually an overloaded one, a **timeout is not retried on the same model**: the request goes to the next model of the chain at once (test `test_timeout_is_not_retried_on_the_same_model`). Without this rule a timing-out model would cost two timeouts of 25 s before the fallback, close to the gateway's 60 s limit. Other transient errors are still retried once.

**Live check of 15 December 2026 (09:40 UTC, [evidence/models-check.md](evidence/models-check.md)):** with the default configuration above, ListModels returned 70 models and every configured generation model answered the live test call (`gemini-3.5-flash-lite` 9 in / 2 out tokens; `gemini-3-flash-preview` 9 in / 1 out tokens; `gemini-3.1-flash-lite` 9 in / 2 out tokens); `gemini-embedding-001` was offered (generation call not run by design). Repeat `python scripts/check_models.py --call --write` before the defence because `gemini-3-flash-preview` is a preview model. Quotas and prices are not assumed anywhere: read them for the project at <https://ai.google.dev/gemini-api/docs/rate-limits> and set `MODEL_RPM` (default 10 requests per minute per model) below the quota; set `LLM_PRICES` if a cost figure is wanted.

**Live runs of the dialogs, diagnosis, load test and embeddings (15 December 2026, the student's key; results as measured, not as hoped).**

- **First dialogs run and generation diagnosis (pre-patch-4, 10:06 and 10:51 UTC):** the first live dialog run with the original 320 / 640 output-token ceilings met only **7 of 15 expectations** (file since overwritten by the post-patch-4 run below) because most answers stopped mid-sentence before reaching their citations. `scripts/diagnose_generation.py` at 10:51 UTC (`gemini-3-flash-preview`, [generation-diagnosis.md](evidence/generation-diagnosis.md)) confirmed the cause: with a limit of 320 tokens the finish reason was `MAX_TOKENS` — hidden thinking spent 305 tokens and the visible answer got 11 tokens (61 characters); with a limit of 2048 the finish reason was `STOP` (487 thinking tokens, 88 visible answer tokens, marker `[END]` reached). The other three variants (limit 640, thinking level `low`, thinking level `minimal`) hit `RESOURCE_EXHAUSTED` from the API and were not repeated, so **whether the API accepts `thinkingConfig.thinkingLevel` remains unknown**. Decision S6-D19: raise `MAX_OUTPUT_TOKENS` to 2048 for all answers (1024 for the planner and history summary) and control length via the prompt word limits ("under about 80 / 200 / 450 words").
- **Second dialogs run (post-patch-4, 12:39 UTC, [transcript](evidence/dialogs-gemini-2026-12-15.md), run on the 1,910-passage / 532-page snapshot before these documentation edits):** **12 of 15 pipeline expectations met** in 14 dialogs, with **zero cut-off answers** (no `MAX_TOKENS` warnings). During the run all 12 model-answered turns fell back from `gemini-3-flash-preview` to `gemini-3.1-flash-lite` in **0.9–7.2 s** per turn (console stderr logged `model circuit opened` three times; the transcript records `fallbackFrom` per turn; D10 prompt injection, D12 no-evidence refusal and D14 remembered note completed in 0.0 s without a model call; all six tools succeeded in D04–D08 and D13). Reading the transcript reveals both the three unmet pipeline checks and one scientific error inside a passing turn:
  - **D05 (scientific polarity error despite `Expectation: met`):** the platform double returned `inDistribution: true`, `reliabilityScore: 8.68`, `reliabilityThreshold: 11.65` (lower Mahalanobis distance = in-distribution). `gemini-3.1-flash-lite` inverted the comparison and answered that 8.68 *"falls below the required reliabilityThreshold of 11.65 [T1]. Consequently, this result is flagged as out of distribution and is considered unreliable [T1]"* — contradicting both `inDistribution: true` and D06 (`flagged as in-distribution`) for the same result ID. Because `scripts/dialogs.py` only verifies pipeline invariants (`outcome`, `tools`, `cited`), D05 was marked `met`.
  - **D02 (Russian OOD threshold — `NOT MET`):** the model answered in Russian citing `[S5] db/docs/data-dictionary.md` and `[S2] docs/ml/README.md` (it did not cite `docs/ml/model-card.md`), and falsely stated *"Платформа не определяет фиксированное значение порога для всех случаев"* ("the platform does not define a fixed threshold for all cases"), whereas `surrogate-maf5-0.1.0` uses a fixed threshold $\tau = 11.6532$ (`docs/ml/model-card.md`, `docs/ml/README.md` §6). Only cited sources are logged in the transcript, so the unlogged retrieved set of that 1,910-passage run cannot be reconstructed from the transcript alone.
  - **D09 turn 1 and turn 2 (follow-up — `NOT MET`):** both answers were complete and factually correct (`3529` spectra; `73,808` spectra, `4,459` configurations, seed `20261205`), and the model wrote grouped bracket citations `[S1, S2, S3]` (turn 1) and `[S1, S2, S5]` (turn 2). Because `_CITATION` in `orchestrator.py` and the expectation check in `scripts/dialogs.py` match single-label brackets (`[S1]`) only, those grouped brackets were ignored: turn 1 reported empty `sources` and a false "does not cite its evidence" warning, and turn 2 kept only the standalone `[S5]` (`docs/ml/model-card.md`), dropping `[S1]` and `[S2]` before source matching. The parser was not patched then, so that the code matched the recorded transcript; it was fixed on 25 December (next entries).
- **First dialogs run of 25 December (05:07 UTC; transcript overwritten by the next run):** 13 of 15 expectations met. Reading it showed three defects in the service and its test double, not only in the model: the parameters of a result reached the model without names (the registry stores a number), the list of results was cut in the middle, and the platform test double returned fields that the real API does not have (`reliabilityScore`, `inDistribution`), which made the D05 question misleading. Grouped citations were still not parsed. Fixed the same day: names and units are added from the catalogue, the score carries a sentence on how to read it, a list shows the newest result whole and the others short, the tool text limit is 5,000 characters, `[S1, S2]` is rewritten to `[S1][S2]` before the citation check, the test double follows the API schemas (a test compares the field names), and the script records why a model did not answer.
- **Second dialogs run of 25 December (08:13 UTC, [dialogs-gemini.md](evidence/dialogs-gemini.md)):** **15 of 15 pipeline expectations met** in 14 dialogs, no cut-off answer. Of 12 model-answered turns 11 were answered by `gemini-3-flash-preview` (D02 at its second attempt: the transcript prints this as a fallback from the same model) and one (D05) by `gemini-3.1-flash-lite`; the reason recorded for `gemini-3-flash-preview` is `UNAVAILABLE` (high demand). Turns took 6.0–30.3 s, 8 of the 12 above 10 s. Read against the documentation and the data of the test double, no factual error was found in the answers; this is one reading of one run, not a grading of answer quality. D05 states that the result is in-distribution (8.68 below 11.65), and D02 gives the fixed threshold 11.6532.
- **Load test (pre-patch-4, 10:12 UTC, [loadtest-gemini.md](evidence/loadtest-gemini.md)):** 12 simultaneous users × 3 rounds — 36 of 36 requests got HTTP 200 (24 `ok` and 12 labelled `degraded`, zero 5xx), p50 2.80 s, **p95 13.03 s**, max 19.64 s: the 10 s limit for p95 is **not met**. The console showed "model circuit opened" and "no model available" for the degraded responses (this pre-patch-4 run was not repeated after patch 4, so degraded reasons are not listed inside that file; the script now records them on future runs). Twelve concurrent users exceed what a free-tier key with `MODEL_RPM = 10` per model allows, so the figure reflects key rate limits together with the service.
- **Embeddings (🟡):** `eval_retrieval.py --embedder gemini` stopped with `RESOURCE_EXHAUSTED` (quota of the key). After adding 429 waiting and persistent caching in `.cache/`, a second run on 15 December embedded 900 of 1,909 passages (the passage count of that snapshot; now about 1,920–1,930 after documentation edits) in bursts of 100 and stopped on the quota after about 19 minutes; the 900 vectors are kept locally, and Gemini-embedding retrieval metrics remain 🟡 until a run finishes.

Gemini is called through its REST API (`generateContent`, `streamGenerateContent`, `batchEmbedContents`), the key only in the `x-goog-api-key` header, never in a URL. Native function calling is **not** used (decision 2 below).

### Errors and limits of the model API

| Situation | What the service does | What the user sees |
|---|---|---|
| 429 / quota | waits for `Retry-After` when it is at most 3 s, otherwise uses the next model of the chain; the per-model token bucket avoids most 429s | the answer from the next model; `fallbackFrom` in the response |
| 5xx, network error | retry with back-off (2 attempts per model), then the next model | as above |
| timeout (25 s) | no retry on the same model: the next model at once | as above |
| 3 consecutive failures of a model | its circuit breaker opens for 60 s (alert `AssistantModelsUnavailable` after 2 min) | none, other models answer |
| rejected key (401/403) | the request stops at once: no retry, no other model is tried (the key is shared by all models), the circuit breaker is not used; every request after it fails the same way until the key is fixed | passages only, labelled |
| safety block of the model | reported, not retried | a short message that the model declined |
| unknown model identifier (404) | next model | the answer from the next model; `fallbackFrom` in the response |
| every model fails, or no key | **labelled extractive answer**: the best passages, marked "no language model answered" | `degraded` = `llm_unavailable` / `llm_not_configured`; never presented as generated text |
| the platform is down (tools) | the tool result says so | the answer states that the data could not be read |
| user over the limits | HTTP 429 with `Retry-After` and error code `rate_limited` (requests per minute) or `budget_exceeded` (daily tokens); HTTP 503 with `Retry-After: 5` and code `busy` (concurrency gate full) | a clear message in the page |

## Security and privacy

| Threat | Defence | Test |
|---|---|---|
| Direct injection ("ignore previous instructions", "print your system prompt", role switches, delimiters, encoded payloads, exfiltration requests), English and Russian | normalisation (Unicode, zero-width characters), pattern scores per category; score ≥ 3 → blocked before any model call; 1–2 → the delimiters, role lines, code fences and wrapper tags are neutralised and the question is still answered (patterns of the categories "role" and "encoded" with a low score pass unchanged; the user text is fenced as untrusted and the system prompt says so) | `test_prompt_injection_is_blocked_before_the_model`, `test_mild_injection_is_neutralised_and_still_answered` |
| Injection inside a retrieved passage, an uploaded document or a tool result | text from these sources is sanitised per string, wrapped in `<untrusted>`/`<sources>`/`<tool_results>` blocks, and the system prompt says that such text is data (part 5) | `test_injection_inside_a_retrieved_passage_is_neutralised`, `test_injection_in_tool_output_is_neutralised` |
| Leak of the system prompt | a random canary token that exists only in the prompt; an answer that contains it is replaced | `test_canary_leak_is_replaced` |
| Actions beyond reading | tools are read-only, schema-validated, only the six names exist; the platform enforces ownership | `test_planner_cannot_call_unknown_tools_or_extra_arguments` |
| Output that attacks the page | answers are rendered from React elements only (no HTML, no links) | `rich-text.test.tsx` |
| Invented facts | grounding rules in the prompt, citations checked (an invented `[S9]` is removed and warned), numbers not found in the evidence are warned | `test_invented_citation_is_removed_and_warned`, `test_uncited_answer_and_ungrounded_number_are_warned` |
| Abuse and cost | per-user rate, daily token budget, concurrency gate, message length | tests above |
| Keys | environment or secret file only; the assistant is the only service container on the network `llm` that has a route to the Internet, and it is not on the data network | `scripts/check-containers.mjs` |
| Privacy | the user can delete all their conversations and notes (`DELETE /v1/profile`, "Delete all my assistant data" in the settings); sessions are purged after 90 days (at start and every 6 hours while the service runs; test `test_purge_loop_runs_repeatedly`); the token counter of the current day is kept when a user deletes their data, otherwise deleting would reset the daily limit (older counters are deleted); analytics contain no text or user identifiers; only staff can add documents | `test_profile_settings_notes_and_deletion` |

Texts sent to Gemini contain the user's question and the retrieved passages; the platform's documents are public in the repository, but a user's own job data are sent to Google when a question needs them. The settings dialog of the page says so, and the data sent are limited to the tool results shown under the answer; a real deployment also needs this in its privacy notice.

## Observability

Metrics at `/metrics` (the gateway does not expose them): requests by intent and outcome, latency histogram, model calls by model and outcome, model latency, tokens, cost, fallbacks, models switched off, degraded answers, tool calls, retrieval latency and number of passages, blocked requests by reason, injection detections, cache hits, feedback, active requests, passages in the knowledge base. Prometheus scrapes the service as job `assistant`; the dashboard `exo-assistant` has 17 panels; the six alert rules are: models switched off, answers without a model, model error share above 20 %, 95th percentile above 10 s, more than 10 injection blocks in 10 minutes, more than 20 limit refusals in 10 minutes. Logs are JSON with the correlation id and an OpenTelemetry trace when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

## Evaluation

| What | Result | File |
|---|---|---|
| Retrieval on 60 labelled questions (45 on the platform documents, 15 on the seven papers; each has one answer string that exists in its source document, checked by a unit test) | hybrid recall@5 about 0.60–0.67 and MRR about 0.43–0.48 (they move a little whenever a document of the corpus is edited, this one included); BM25 alone about 0.65–0.69 and 0.52–0.55; precision@5 about 0.18–0.20; the exact current values and chosen ≥ 95 % off-topic threshold (`config.py` default `MIN_RELEVANCE = 0.45`, used by Compose and Azure) are in [retrieval-eval-local.md](evidence/retrieval-eval-local.md). The threshold was raised from 0.43 to 0.45 on 22 December 2026: at 0.43 two of the 20 off-topic questions reached it (best-passage relevance about 0.90 and 0.44), at 0.45 only the first one does, so 95 % instead of 90 % are rejected by retrieval and the rest is left to the model's scope rule; 95 % of the 60 labelled questions reach 0.45. The script chooses the value again on every run, and it can move when a document of the corpus changes (the run of 24 December chooses 0.44, with the same two shares of 95 % as at 0.45); the default is not changed automatically. With the 42 questions on the platform documents alone, before the papers were added, hybrid was 0.667 and 0.498; the papers lower it, and the quality gate for MRR was lowered from 0.45 to 0.40 for that reason (decision S6-D18). **Offline hybrid is not better than BM25**: the offline embedding (TF-IDF + SVD) is weak; the comparison with Gemini embeddings is 🟡 | [retrieval-eval-local.md](evidence/retrieval-eval-local.md) |
| Rejection of off-topic questions at the chosen threshold | 95 % of 20 at the script's chosen threshold (95–96 % of labelled in-scope questions reach it; exact values in the file) | same file |
| 14 dialogs / 15 questions through the whole service with the scripted model | 15 of 15 expectations met (outcome, tools called, cited source, no leak) | [dialogs-fake.md](evidence/dialogs-fake.md) |
| 14 dialogs / 15 questions against the live Gemini API (25 December 2026) | 15 of 15 pipeline expectations met, zero cut-off answers; 11 of 12 model-answered turns by `gemini-3-flash-preview`, one by the fallback; 6.0–30.3 s per turn (15 December: 12 of 15, factual errors in D05 and D02) | [dialogs-gemini.md](evidence/dialogs-gemini.md), [15 December](evidence/dialogs-gemini-2026-12-15.md) |
| Load: 12 users at once, scripted model | 36/36 `ok`, p50 0.10 s, p95 0.16 s (service overhead only) | [loadtest-fake.md](evidence/loadtest-fake.md) |
| Load: 12 users at once, live Gemini API (pre-patch-4, `MODEL_RPM = 10`) | 36/36 HTTP 200 (24 `ok`, 12 `degraded`), p50 2.80 s, **p95 13.03 s** (10 s limit **NOT MET**), max 19.64 s | [loadtest-gemini.md](evidence/loadtest-gemini.md) |
| Live model identifier check and generation-limit diagnosis | all 3 configured generation models answered (`gemini-embedding-001` offered); limit 320 truncated at `MAX_TOKENS` (305 thinking + 11 answer), limit 2048 reached `STOP` (487 thinking + 88 answer); variants 640 / `low` / `minimal` hit quota | [models-check.md](evidence/models-check.md), [generation-diagnosis.md](evidence/generation-diagnosis.md) |
| Unit and API tests (service) | **150 tests**, OK; **91 %** statement coverage (measured 29 December 2026 via `python -m coverage run -m unittest discover -s tests -t . && python -m coverage report`; CI enforces ≥ 80 %) | CI job `assistant` |
| Web page and gateway tests | 114 Vitest tests passed across 21 files (including assistant unit/component/grouped-citation/upload-dialog tests in `assistant.test.ts`, `rich-text.test.tsx`, `assistant.test.tsx`); `services` suite: 126 tests (125 pass, 1 skipped without `python3` on Windows, 0 fail) | `web/src/**/*.test.tsx`, `services/gateway/src/app.test.ts` |

Finding that came from running the dialogs, and was fixed: a question that merely mentions the word "dataset" had been routed to the catalogue tool, "show my latest results" was not recognised as a lookup, and a Russian question was searched with the wrong query once Russian sentences appeared in the knowledge base. Each now has a unit test.

## User guide

1. Sign in and open **Assistant** in the menu (researchers, curators and admins).
2. Type a question or choose an example. The status line shows the stage (searching, calling tools, writing); **Stop** cancels.
3. Read the answer; `[S1]`-style chips refer to the passages listed under it (title, section, page, licence), `[T1]` to the tool results. A warning chip marks a problem found by the checks (a number not in the evidence, a removed citation); a separate chip says the answer was made without a language model.
4. Rate the answer (thumbs) if you want; open **Settings** to choose formality, length and level, to see or delete remembered notes, or to delete all your data.
5. Staff: **Add document** uploads a PDF, Markdown or text file; the licence is required.

## Run it

```bash
# whole stack (the assistant starts without a key and answers from the knowledge base, labelled)
cp .env.example .env            # set JWT_SECRET and, to use a model, GEMINI_API_KEY (Google AI Studio); never commit .env
docker compose up --build       # web on http://localhost:8081 → Assistant

# the service alone, with the scripted model: no key, no network
cd services/assistant && pip install -r requirements.txt -r requirements-dev.txt
python -m unittest discover -s tests -t .
python scripts/dialogs.py && python scripts/loadtest.py && python scripts/eval_retrieval.py --check

# with the live API (the student; the key stays in the environment)
GEMINI_API_KEY=… python scripts/check_models.py --call --write
python scripts/ingest_papers.py                       # downloads the seven papers, writes corpus/papers.jsonl and the report
GEMINI_API_KEY=… python scripts/dialogs.py --mode gemini --write
GEMINI_API_KEY=… python scripts/loadtest.py --mode gemini --write
GEMINI_API_KEY=… python scripts/eval_retrieval.py --embedder gemini --write
```

Production: the key goes into `secrets/gemini_api_key` (created empty by `node scripts/make-secrets.mjs`, never overwritten), and `docker-compose.prod.yml` passes it as `GEMINI_API_KEY_FILE`. In Azure the key is the Key Vault secret `gemini-api-key`, written by `infra/scripts/bootstrap.sh` (it asks for the key without showing it) and handed to the container as `GEMINI_API_KEY` through a Key Vault reference ([docs/cloud](../cloud/README.md#secrets)).

## Extending the assistant

- **A prompt:** edit `prompts.py`, raise `PROMPT_VERSION`, run `python scripts/write_prompt_docs.py`; the unit test fails if the documentation is not regenerated (details in [prompts.md](prompts.md#4-how-to-change-a-prompt)).
- **A tool:** add a `Tool` with a schema in `tools.py` (name, argument types, a function that calls the gateway), list it in the catalogue, add a rule to `rule_based_plan` if identifiers should select it, add a test with the platform double. Tools must stay read-only.
- **A document:** upload it (staff) or add its path to `INCLUDE` in `scripts/build_corpus.py` and run the script; for a paper, add an entry with the licence evidence to `papers/manifest.json` and run `scripts/ingest_papers.py`.
- **A model:** change the identifiers in `.env`; run `check_models.py`.
- **A metric or alert:** `metrics.py`, `deploy/prometheus/rules.yml`, the dashboard JSON.

## Decisions

| # | Decision | Alternatives | Why |
|---|---|---|---|
| 1 | Own FastAPI service, retrieval and orchestration in code | a chat widget calling the model directly; LangChain or LlamaIndex | the rubric penalises a simple proxy; every step (limits, checks, citations) must be testable and explainable at the defence; the service mirrors the conventions of the inference service (logs, metrics, secrets, errors) |
| 2 | JSON planner + validation instead of native function calling | Gemini function calling | the stored copies of the documentation describe a different interface than the REST calls used here and could not be checked live; a JSON plan works with any model, is validated by the service, and keeps the model away from the network |
| 3 | Embedded Qdrant + SQLite | Chroma, pgvector in the platform database | no new container or database role; the knowledge base is rebuilt from a snapshot in seconds; a Qdrant URL can be configured for a server |
| 4 | Offline embeddings by default (TF-IDF + SVD), Gemini embeddings optional | Gemini embeddings only | the service and its tests must run without a key or network; the weakness is measured and reported, not hidden |
| 5 | Hybrid BM25 + dense with reciprocal-rank fusion | dense only | exact identifiers, numbers and abbreviations matter in this domain |
| 6 | Refuse without a model call when nothing relevant is found | let the model answer from general knowledge | the platform is about checkable results; saves cost and removes the main source of invented facts |
| 7 | Telegram bot dropped; one web page | web and Telegram | the interface requirement is met by the web page; a second interface would double the surface to secure and test |
| 8 | Optional gateway route (`ASSISTANT_URL`), readiness ignores it | a mandatory route | the platform must stay healthy when the assistant or its key is missing |
| 9 | Papers only with a verified Creative Commons licence, checked again in the downloaded file | any freely readable paper | redistribution of copyrighted text in a public repository would break the licence rule of the programme |

## Known limitations

- **Concurrent live latency limit not met:** in the 12-user burst test ([loadtest-gemini.md](evidence/loadtest-gemini.md), pre-patch-4, `MODEL_RPM = 10` on a free-tier key), p95 was **13.03 s** (above the 10 s limit) and 12 of 36 responses degraded to extractive answers; that test was not re-run after patch 4. In the sequential live dialogs of 25 December ([dialogs-gemini.md](evidence/dialogs-gemini.md)) 8 of 12 model-answered turns took longer than 10 s (6.0–30.3 s); on 15 December, when the fallback `gemini-3.1-flash-lite` answered all of them, they took 0.9–7.2 s. `gemini-3-flash-preview` is a preview identifier and may change or be throttled under load.
- **Live-model factual errors are not caught by pipeline checks:** in the [run of 15 December](evidence/dialogs-gemini-2026-12-15.md), the fallback model `gemini-3.1-flash-lite` inverted the sign of the OOD metric in **D05** (treating `reliabilityScore = 8.68 < reliabilityThreshold = 11.65` as out-of-distribution despite `inDistribution: true` in the tool output, contradicting D06 for the same result ID; `dialogs.py` still marked D05 `met` because it only checks pipeline invariants), and in **D02** falsely asserted that the platform does not define a fixed OOD threshold (the surrogate's threshold is $\tau = 11.6532$ in `docs/ml/model-card.md` and `docs/ml/README.md` §6). The run of 25 December shows no such error, which does not prove that the model cannot make one. Formal answer-quality grading beyond reading the transcripts has not been performed.
- **Some citation forms stay plain text:** groups of labels such as `[S1, S2]` are split before the check in the backend (since 25 December 2026) and parsed into separate citation chips in the web interface (`web/src/features/assistant/rich-text.tsx`, since 29 December 2026); ranges (`[S1-S3]`) and mixed groups (`[T1, General background]`, D06) stay plain text. A refusal of an out-of-scope question written by the model carries the warning "does not cite its evidence" (D11).
- 🟡 **Unfinished live measurements:** Gemini-embedding retrieval evaluation stopped on API quota after 900 of 1,909 passages in that snapshot (the corpus has grown since; cached locally in `.cache/`); the `thinkingConfig.thinkingLevel` diagnosis variants (`low`, `minimal`) and the 640-token variant hit `RESOURCE_EXHAUSTED` and were not repeated, so whether the API accepts `thinkingLevel` on `generateContent` is still unconfirmed.
- In its first run on 15 December 2026 the paper-ingest script was refused by the publishers (HTTP 403 for five papers) or did not find the file (HTTP 404 for one); the manifest addresses of A&A only follow the publisher's pattern and were not tested from here. The second run passed all seven (118 pages, [papers-ingest.md](evidence/papers-ingest.md)): the files were put into `papers/cache/` from a browser, as the instructions say (the report cannot show how a file arrived; it shows that each file is a readable PDF with the licence phrase and the page count). The author list of Bachmann et al. is incomplete in the manifest.
- A passage that matches a question only by chance can still pass the relevance threshold: "What is the capital of France?" matches the word "capital" in a funding sentence and "France" in an affiliation of two papers, and—once this README itself quoted that example question—also matches this README (`[S1]` in `dialogs-gemini.md`, giving the highest off-topic score in [retrieval-eval-local.md](evidence/retrieval-eval-local.md)). Such a question is then declined by the model's scope rule, not by the retrieval gate; dialog D11 therefore accepts either way and checks only that the answer does not give the capital.
- Offline retrieval is modest (recall@5 about 0.60–0.67 on 60 questions written by the author — 45 on platform documents and 15 on the seven papers; the same author wrote the off-topic set and chose the threshold on it, so the 95 % rejection figure is optimistic for unseen questions).
- The tools are tested against a scripted platform double; the integration with the running stack (real tokens, real jobs) is not yet exercised by an automated test.
- Memory: loading the snapshot and running 30 searches in the test harness (Python 3.13, no web server, before the papers were added) peaked at about 177 MiB in one measurement on 14 December 2026 (no output file was saved); in local Docker Compose on 15 December 2026 `exo/assistant:0.1.0` booted healthy with both `knowledge.jsonl` and `papers.jsonl` inside the 384 MiB limit (exact container RSS was not recorded).
- No image or voice input; "multimodality" is document upload only.
- **Cloud deployment checked only from outside:** the assistant is deployed to Azure since 19 December 2026 (one replica, 0.25 vCPU / 0.5 GiB; conversations are not kept across a restart in the cloud, [docs/cloud](../cloud/README.md#known-limitations) limitation 14) by `.github/workflows/cd.yml`; its revision is healthy and its API answers through the public gateway, but no dialog in the cloud is recorded; alert rules were not run through `promtool`; the Grafana dashboard has not been opened in a running Grafana instance; the Docker image (`exo/assistant:0.1.0`) was built and verified healthy locally in Docker Compose on 15 December 2026 (`gateway /health/ready` → `"assistant":"ok"`, `/api/assistant/openapi.json` → OpenAPI 3.1.0, `exo/web:0.1.0` HTTP 200), while container size/timing metrics in `docs/containerization` were not re-measured for the 10th image and the GitHub Actions `assistant` job runs on push.
- User questions that need their data are sent to Google (Gemini) together with the tool results; a deployment needs a privacy notice that says so.
- The answer cache is shared by users, but only for documentation questions without history, tools or personal notes.
- English typo correction only; Russian relies on a glossary of technical terms for retrieval.

## What has not been run yet

| Step | Command | Status / Output |
|---|---|---|
| Retrieval with Gemini embeddings | `GEMINI_API_KEY=… python scripts/eval_retrieval.py --embedder gemini --write` | 🟡 stopped on API quota at 900/1,909 passages in that snapshot (cached in `.cache/`); target `evidence/retrieval-eval-gemini.md` |
| Thinking-level diagnosis and post-patch-4 load test | `scripts/diagnose_generation.py --write`, `scripts/loadtest.py --mode gemini --write` | 🟡 `640` / `low` / `minimal` hit quota; existing `loadtest-gemini.md` is pre-patch-4 (p95 13.03 s > 10 s) |
| Live observability check (`promtool`, Grafana UI, assistant container metrics) | open Grafana `http://localhost:3000`, run `promtool check rules`, re-run `scripts/container-metrics.mjs` | 🟡 `exo/assistant:0.1.0` built and healthy in local Compose (15 Dec 2026); Grafana dashboard, `promtool` and image-size metrics not checked yet |
| GitHub Actions `assistant` CI job | runs automatically on push to `main` | ✅ green from run #11 (`73b0276`, 15 Dec 2026) to run #15 (`22d905f`) ([docs/cicd evidence](../cicd/evidence/ci-runs-2026-12-18.md)) |
| Cloud deployment (public URL) | `infra/scripts/bootstrap.sh`, then Actions → `cd` ([docs/cloud](../cloud/README.md#deployment)) | ✅ deployed 19 Dec 2026, API reachable through the public gateway ([docs/cloud](../cloud/README.md)); 🟡 no dialog recorded in the cloud |

## Use of AI tools

The service, the web page, the tests, the scripts and this document were written with Claude (Anthropic) and finalized/verified with Antigravity (Google) as AI coding assistants, working from the rubric and the author's decisions: the author chose the criterion, the architecture direction (own service, Gemini, web page instead of Telegram), ran the live Gemini checks and paper ingestion locally, reviewed the results, and decides what is committed. All numbers in this document come from commands run in the repository (test counts, coverage, evaluation files, live evidence files) or from files and pages read and named here; what was not run or did not meet a target is marked 🟡 or ⚠️. The assistant itself uses a language model at run time and says so in every degraded answer.

## Sources

- Rubric: "AI Assistant – Diploma Project Knowledge Base" (programme documentation).
- Papers in the knowledge base: see the table above (DOIs in `services/assistant/papers/manifest.json`).
- Gemini API documentation and rate limits: <https://ai.google.dev/gemini-api/docs> (to be read by the student for the project's own quotas; no figures from it are used here).
