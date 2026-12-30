# Assistant service

FastAPI service behind the platform's "Assistant" page: answers questions about atmospheric-retrieval methods, the platform, the signed-in user's own jobs and results, and optional PNG/JPEG spectrum plots or result screenshots (≤ 2 MB, request-scoped / never stored), from a knowledge base (RAG) and read-only tools, with a multimodal Gemini model. Full description, requirement table and limitations: [docs/ai-assistant/README.md](../../docs/ai-assistant/README.md). Prompts: [docs/ai-assistant/prompts.md](../../docs/ai-assistant/prompts.md).

## Run and test

```bash
pip install -r requirements.txt -r requirements-dev.txt
python -m unittest discover -s tests -t .           # no key, no network: a scripted Gemini and a scripted platform
python -m coverage run -m unittest discover -s tests -t . && python -m coverage report      # gate: 86 %

python scripts/build_corpus.py --check              # snapshot of the platform documents is current
python scripts/write_prompt_docs.py --check         # docs/ai-assistant/prompts.md is generated from prompts.py
python scripts/eval_retrieval.py --check            # retrieval quality gates on the labelled questions
python scripts/dialogs.py                           # 16 example dialogs (incl. PNG/JPEG image turns) through the whole service (scripted model)
python scripts/loadtest.py                          # 12 users at once (scripted model)
```

Scripts that need the student's key or network (the key stays in the environment, never in a file of the repository):

```bash
GEMINI_API_KEY=... python scripts/check_models.py --call --write      # are the configured model identifiers real?
python scripts/ingest_papers.py                                       # downloads papers/manifest.json, checks licences, writes corpus/papers.jsonl
GEMINI_API_KEY=... python scripts/dialogs.py --mode gemini --write
GEMINI_API_KEY=... python scripts/dialogs.py --mode gemini --only D15,D16 --out-file ../../docs/ai-assistant/evidence/dialog-image-gemini.md
GEMINI_API_KEY=... python scripts/loadtest.py --mode gemini --write
GEMINI_API_KEY=... python scripts/eval_retrieval.py --embedder gemini --write
```

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `JWT_SECRET` (or `_FILE`) | required | verifies the platform's access tokens (HS256, issuer `exo-identity`) |
| `GEMINI_API_KEY` (or `_FILE`) | empty | without it the service answers with labelled passages only |
| `LLM_MODEL_FAST` / `_MAIN` / `_STRONG` / `_FALLBACKS` | see config.py | model identifiers (verify with `check_models.py`) |
| `LLM_THINKING_LEVEL` | empty | thinking level sent to the model (`minimal`, `low`, `medium`, `high`); empty = the model's own default |
| `MAX_OUTPUT_TOKENS` | 2048 | ceiling of one answer **including the model's hidden thinking** (a limit of 320 left 11 tokens for the answer in the diagnosis of 15 Dec 2026); the length of an answer is set by the word limit in the prompt |
| `MODEL_RPM`, `LLM_TIMEOUT_S`, `LLM_ATTEMPTS`, `BREAKER_FAILURES`, `BREAKER_COOLDOWN_S` | 10, 25, 2, 3, 60 | limits and resilience of the model calls |
| `RATE_PER_MINUTE`, `DAILY_TOKEN_BUDGET`, `MAX_CONCURRENT`, `MAX_MESSAGE_CHARS`, `MAX_IMAGE_BYTES` | 20, 200000, 16, 4000, 2000000 | per-user and global limits (images: PNG/JPEG ≤ 2 MB, request-scoped) |
| `EMBEDDING_BACKEND` (`local` / `gemini`), `EMBEDDING_MODEL`, `EMBEDDING_DIM` | local, gemini-embedding-001, 768 | dense retrieval |
| `CORPUS_PATH` | `corpus/knowledge.jsonl,corpus/papers.jsonl` | comma-separated snapshots (a missing file is skipped) |
| `MIN_RELEVANCE`, `TOP_K` | 0.45, 6 | retrieval threshold and passages per question |
| `PLATFORM_API_URL` | `http://gateway:8080` | where the tools call |
| `DATA_DIR`, `QDRANT_URL`, `RETENTION_DAYS`, `LOG_CONTENT` | /data, empty, 90, 0 | storage, optional Qdrant server, retention, opt-in logging of question text |

## Layout

`api.py` HTTP and SSE · `orchestrator.py` the pipeline · `preprocess.py` validation, intent, toxicity, injection · `prompts.py` · `llm.py` Gemini client and router · `retrieval.py` knowledge base · `tools.py` · `sessions.py` · `limits.py` · `metrics.py` · `observability.py` · `corpus/` snapshots · `papers/manifest.json` · `eval/` labelled and off-topic questions · `scripts/` · `tests/`.
