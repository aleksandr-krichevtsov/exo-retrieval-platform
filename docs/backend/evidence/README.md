# Evidence of the Back-end checks (5 and 10 December 2026)

Saved outputs of the checks quoted in [../README.md](../README.md). They were produced in the author's cloud
workspace on a native stack (no Docker there): PostgreSQL 16.15, RabbitMQ 3.12.1, Redis 7.0.15, Node.js 22.23,
Python 3.13, the services started from this repository. Commit hashes printed inside the files are those of that
working copy before the change was committed to GitHub, so they differ from the repository's history. Rows marked 10 December were run again on that date
(after the ML change set); the other files are from 5 December.

| File | Produced by |
|---|---|
| `check-all-summary.txt` | 10 December: `bash scripts/check-all.sh` (fresh test data): lint, unit and integration tests with coverage, audits, database rules, end-to-end, contract and AsyncAPI checks |
| `coverage-node-unit.txt` | 10 December: `cd services && node scripts/coverage.mjs --min-lines 70` (unit tests only), per-file table |
| `coverage-node-unit-and-integration.txt` | 10 December: the same with `--integration` (step `integration-node` of check-all), per-file table |
| `coverage-python.txt` | 10 December: `cd services/inference && python -m coverage run -m unittest && python -m coverage report` |
| `resilience.txt` | `node scripts/resilience.mjs` with the parts stopped and started by the run-kit scripts instead of `docker compose stop/start` |
| `redis-down.txt` | Redis stopped, `scripts/e2e.sh` run, cache counters read, Redis started again |
| `password-reset.txt` | password reset through the gateway with a test SMTP receiver in place of Mailpit |
| `alerting.txt` | `amtool check-config`, `promtool check rules`, Prometheus targets, then the catalog stopped and the alerts and e-mails read 100 s later |
| `inference-graceful-stop.txt` | SIGTERM to the inference service, time to exit and its last log lines |
| `ci-static-check.txt` | actionlint on the workflow, and the version and inputs of every action against its `action.yml` |
