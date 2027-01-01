# How to Reproduce Every Test Locally

This document answers how to run every automated suite, coverage scaling proof, mutation check, load benchmark, chart generator, documentation link checker, and full Docker Compose stack on a developer machine. Commands assume the repository root (`exo-retrieval-platform/`).

> **Windows notes:** Replace `.venv/bin/python` with `.venv\Scripts\python.exe`. If a corporate or sandbox proxy is set, clear `HTTP_PROXY` / `HTTPS_PROXY` and set `NO_PROXY=127.0.0.1,localhost` before running Python localhost tests.

## 1. All Offline Suites & Metrics Refresh

Use Node 22, the version of the CI: other versions report other coverage percentages ([coverage.md](coverage.md) §3).

```bash
# Execute all 12 offline suites, count test/prod LOC, and refresh evidence/metrics-summary.json:
node scripts/collect-test-metrics.mjs --write

# Regenerate all 6 PNG charts (fig1..fig6) strictly from evidence JSON files:
ml/.venv/bin/python scripts/make-testing-charts.py
```

## 2. Per-Subsystem Commands (Matching CI Gates)

```bash
# Node.js microservices: lint, format, build, workspace-sync guard, unit + fast-check property + coverage (>= 75% L / 84% B / 78% F on Node 22)
(cd services && npm run lint && npm run format:check && npm run build && node --test scripts/coverage.test.mjs && npm run coverage && npm audit --audit-level=moderate)

# Web frontend: lint, format, build, Vitest + V8 coverage (>= 88% L / 80% B / 80% F on all web/src/ & core), Playwright E2E + axe-core
(cd web && npm run lint && npx prettier --check . && npm run build && npm run coverage && npm run test:e2e)

# Python inference service: pyflakes, unittest + Hypothesis property + branch coverage (>= 88%), JUnit XML
(cd services/inference && .venv/bin/python -m pyflakes *.py && .venv/bin/python -m coverage run ../../scripts/unittest_junit.py --junit-xml junit.xml --suite inference && .venv/bin/python -m coverage report)

# Python AI assistant: pyflakes, unit/API + coverage (>= 86%), corpus/prompt/paper/eval/dialog checks
(cd services/assistant && .venv/bin/python -m pyflakes *.py scripts tests && .venv/bin/python -m coverage run ../../scripts/unittest_junit.py --junit-xml junit.xml --suite assistant -s tests -t . && .venv/bin/python -m coverage report && .venv/bin/python scripts/build_corpus.py --check && .venv/bin/python scripts/write_prompt_docs.py --check && .venv/bin/python scripts/ingest_papers.py --check && .venv/bin/python scripts/eval_retrieval.py --check && .venv/bin/python scripts/dialogs.py)

# ML pipeline: pyflakes, exo_ml + coverage (>= 88%), K1/K4 exporter tests, SHA-256 sync check
(cd ml && .venv/bin/python -m pyflakes exo_ml scripts tests && .venv/bin/python -m coverage run ../scripts/unittest_junit.py --junit-xml junit.xml --suite ml -s tests -t . && .venv/bin/python -m coverage report && .venv/bin/python -m unittest scripts/test_export_heldout_csv.py && .venv/bin/python scripts/check_model_sync.py)

# Cryptography component: pytest + branch coverage (>= 94%), Node golden vectors, manifest lock verification
(cd integrity && .venv/bin/python -m coverage run --branch --source=exo_integrity -m pytest tests -q --junitxml=junit.xml && .venv/bin/python -m coverage report -m --fail-under=94 && node --test verify/verify.test.mjs)

# Container rules, digest pins, export schema, script unit tests & testing doc links
node scripts/check-containers.mjs
node scripts/pin-digests.mjs --check
node scripts/check-export-schema.mjs --from-code services/registry/dist/export-format.js
node --test db/cloud/setup.test.mjs scripts/measure-kpi.test.mjs scripts/uptime-report.test.mjs scripts/ux-summary.test.mjs scripts/ux-times.test.mjs scripts/check-pipeline-diagram.test.mjs services/scripts/coverage.test.mjs
python3 scripts/unittest_junit.py --junit-xml junit-unittest-helper.xml -s scripts -t scripts -p test_unittest_junit.py
node scripts/check-pipeline-diagram.mjs
node scripts/check-testing-links.mjs
```

## 3. On-Demand Specialized Checks (Not CI Jobs)

```bash
# Coverage scaling empirical proof (isolated temp copies; working tree untouched):
node scripts/prove-coverage-scaling.mjs --write

# Targeted mutation testing (24 mutants across spectrum-csv, rate-limiter, export-format):
node scripts/mutation-check.mjs --write

# NFR-3 / US-5.1: 100 of 200 stored results run again from their records by a second account, medians compared
# (identical medians are expected: the model seeds its sampling from the spectrum). Running platform with the
# trained model; spectra written by ml/scripts/export_heldout_csv.py):
node scripts/reproducibility-check.mjs --base http://localhost:8080 --spectra <folder> --out docs/testing/evidence

# US-5.2 / NFR-2: every registry search over 10,000 results answers in at most 2 s (local database with the test data):
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/test-data/on-demand/registry_10000.sql
node scripts/registry-search-check.mjs --base http://localhost:8080 --out docs/testing/evidence

# Local Express Gateway + FastAPI Inference (Stub & 52-bin Surrogate) load & rate-limit benchmark:
node scripts/load-test-platform.mjs --write

# k6 load script & Postman/Newman suite against a running Docker Compose stack (http://localhost:8080):
k6 run -e BASE_URL=http://localhost:8080 tests/load/gateway-load.k6.js
npx newman run docs/testing/tools/exo-retrieval.postman_collection.json -e docs/testing/tools/exo-retrieval.postman_environment.json

# Full integration stack (real PostgreSQL, RabbitMQ, Redis: verify.sh, *.int.test.ts, e2e.sh, OpenAPI/AsyncAPI):
bash scripts/check-all.sh
RABBITMQ_PASSWORD=<from .env> node scripts/resilience.mjs
```
