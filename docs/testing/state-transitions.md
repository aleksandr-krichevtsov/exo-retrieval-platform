# State Transition Testing: Retrieval Job Lifecycle

This document answers every valid and ignored state transition of an asynchronous retrieval job (`retrieval.jobs.job_status_id`), where each guard lives in SQL and TypeScript, and which automated test verifies it. It also lists the diagram libraries used across `docs/testing/` and discloses AI-assisted drafting.

## 1. UML State Diagram (`event [guard] / action`)

```mermaid
stateDiagram-v2
  [*] --> queued : POST /jobs or /batches [no job yet] / send command
  queued --> running : InferenceStarted / set start time
  queued --> running : InferenceCompleted [Started not seen yet] / publish result
  running --> running : InferenceCompleted / publish result
  running --> succeeded : ResultStored / set finish time
  running --> failed : failure event / store reason
  running --> failed : timeout [older than 15 min] / store reason
  queued --> failed : failure event / store reason
  failed --> queued : POST /jobs (Retry) / clear error, send command
  failed --> succeeded : ResultStored [late] / clear error
  queued --> succeeded : ResultStored [late, after Retry] / set finish time
  succeeded --> [*]
```

*Source: [`diagrams/job-state-transitions.mmd`](diagrams/job-state-transitions.mmd).* How to read it:

- **Notation:** `event [guard] / action`, the standard form of UML state machines. No guard means that the event alone is enough.
- **Failure event:** `InferenceFailed`, `ResultRejected`, a message that failed after all retries (`onExhausted`) or a message that breaks its schema (`onInvalid`).
- **Send command / publish result:** the messages are written to the outbox in the same transaction as the new status (`JobQueued` and `InferenceRequested`; `ResultProduced`).
- **Events not shown for a state are ignored** by the condition of the SQL statement or, for `InferenceCompleted`, by a status check before it. For example, nothing leads out of `succeeded`. The ignored cases are in the last rows of the table in §3.
- **Repeated messages** are dropped earlier, by the inbox (`firstDelivery(messageId, type)`); only `onInvalid` works without it.

## 2. Two Key Concurrency Rules Verified Against Code

1. **Out-of-order `InferenceCompleted` (`queued → running`) and late `ResultStored` (`queued / failed → succeeded`):** RabbitMQ events arrive asynchronously across queues and retries. If `InferenceCompleted` overtakes `InferenceStarted`, `markRunning` (`WHERE job_status_id IN (queued, running)`) promotes the job to `running` and sets `started_at`. Likewise, if a user clicks **Retry** (`failed → queued`) right as the registry finishes storing the previous attempt (`DEF-014`), `markSucceeded` (`WHERE job_status_id <> succeeded`) finalizes the job from `running`, `failed`, or `queued` and backfills `started_at = COALESCE(started_at, now())` so PostgreSQL constraint `jobs_check1` holds.
2. **Why `succeeded` immutability comes from SQL status guards, not the inbox:** `retrieval.inbox` only ignores a repeated delivery carrying the **same** `messageId`. A late `InferenceFailed` or `ResultRejected` carries a **new** `messageId`, and `onInvalid` deliberately skips the inbox (`retrieval.service.ts:356-360`) because malformed payloads may lack a valid message ID. Terminal immutability of `succeeded` (and preventing double-failure on `failed`) is therefore enforced by the SQL `WHERE` clauses (`markStarted`: `= queued`; `markFailed`: `IN (queued, running)`; `markSucceeded`: `<> succeeded`) and the early status check in `onInferenceCompleted` (`retrieval.service.ts:317`).

## 3. Code-Verified Transition Matrix

Line numbers verified against `services/retrieval/src/retrieval.service.ts` and `services/retrieval/src/retrieval.repository.ts`:

| Transition | Event | Guard | Code Lines | Automated Test |
|---|---|---|---|---|
| `[*] → queued` | `POST /jobs` or `POST /batches` | New `(spectrum, model)` | `service.ts:204-265`, `repository.ts:100-131` | `retrieval.service.test.ts` (`jobs`, `batches`) |
| `queued → running` | `InferenceStarted` | `inbox` & `status = queued` | `service.ts:302-307`, `repository.ts:155-160` | `handlers.test.ts` (`InferenceStarted moves queued -> running`) |
| `queued → running` | `InferenceCompleted` (out-of-order) | `inbox` & `status IN (queued, running)` | `service.ts:314-325`, `repository.ts:163-168` | `handlers.test.ts` (`out-of-order InferenceCompleted`) |
| `running → running` | `InferenceCompleted` | `inbox` & `status IN (queued, running)` | `service.ts:314-325`, `repository.ts:163-168` | `handlers.test.ts` (preserves `started_at`), `retrieval.service.test.ts` |
| `queued / running / failed → succeeded` | `ResultStored` | `inbox` & `status <> succeeded` | `service.ts:333-339`, `repository.ts:171-179` | `handlers.test.ts` (`running, failed, or queued`) |
| `queued / running → failed` | `InferenceFailed`, `ResultRejected`, `onExhausted` | `inbox` & `status IN (queued, running)` | `service.ts:328-330,342-350,362-371`, `repository.ts:183-190` | `handlers.test.ts` (`ResultRejected`, `queued job`), `retrieval.service.test.ts` |
| `queued / running → failed` | `onInvalid` (schema DLQ) | Valid UUID `jobId` (no inbox) & `status IN (queued, running)` | `service.ts:356-371`, `repository.ts:183-190` | `handlers.test.ts` (`invalid message`), `scripts/resilience.mjs` |
| `running → failed` | Stale sweeper (`JOB_TIMEOUT_MINUTES = 15`) | `status = running` & started more than 15 minutes ago | `service.ts:39,289-299`, `repository.ts:333-340` | `handlers.test.ts` (`stale running jobs`), `retrieval.service.test.ts` |
| `failed → queued` | `POST /jobs` (Retry) | `status = failed` (`requeueFailedJob`) | `service.ts:208-225`, `repository.ts:91-98` | `retrieval.service.test.ts` (`Retry`, `concurrent double Retry`), `e2e/retrieval.spec.ts` |
| `queued / running / succeeded → same` | `POST /jobs` | `status <> failed` | `service.ts:209` | `retrieval.service.test.ts` (`asking again`, `running or succeeded`) |
| `running / failed / succeeded → same` | `InferenceStarted` | SQL `status = queued` fails (`0` rows) | `repository.ts:157` | `handlers.test.ts` (`ignored by SQL guard`) |
| `failed / succeeded → same` | `InferenceCompleted` | Early guard `status IN (succeeded, failed)` | `service.ts:317` | `retrieval.service.test.ts` (`decided jobs are left alone`) |
| `failed / succeeded → same` | `InferenceFailed`, `ResultRejected`, `onInvalid` | SQL `status IN (queued, running)` fails | `repository.ts:186` | `handlers.test.ts` (`succeeded is protected`, `failed ignores late`) |
| `succeeded → succeeded` | `ResultStored` (new `messageId`) | SQL `status <> succeeded` fails | `repository.ts:175` | `handlers.test.ts` (`succeeded is protected`) |

## 4. Diagram Libraries & AI Drafting Disclosure

| Tool / Library | Used For | Source Location |
|---|---|---|
| **Mermaid** (`stateDiagram-v2`, `flowchart`) | UML job state machine and CI-vs-local test architecture (rendered natively by GitHub) | `docs/testing/diagrams/*.mmd` |
| **Graphviz DOT** (`dot -Tsvg`) | CI/CD pipeline topology; compared with the workflow files by `scripts/check-pipeline-diagram.mjs` in the CI | `docs/cicd/diagrams/pipeline.dot` |
| **matplotlib** (`Agg` backend, Python 3.12) | Quantitative dashboard charts (`fig1`–`fig6`) generated strictly from JSON evidence | `scripts/make-testing-charts.py` |

**Why Mermaid:** the source is a short text file next to the documentation, a change of the state machine shows up in the diff, and GitHub draws it without a picture that can become outdated. Hand-drawn images and a separate drawing tool were considered and not used for this reason.

*AI disclosure:* the diagram sources and chart scripts were drafted with AI tools (Claude, Antigravity). The transitions were checked against the SQL statements and handlers named in §3, and the picture was rendered and looked at on 31 December 2026.
