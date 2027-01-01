# Exo Retrieval API documentation

Documentation of the HTTP API of the Exo Retrieval platform (criterion **API documentation** of the diploma project).
Status: **2.0.0, 2 January 2027**.

> The platform runs locally (Docker Compose) and is deployed on Azure since 19 December 2026 (see
> [docs/cloud](../cloud/README.md)); the guides and captured examples below target the local Docker Compose sandbox
> (`http://localhost:8080`). The trained neural surrogate (`surrogate-maf5-0.1.0`, [docs/ml](../ml/README.md)) is
> integrated behind `MODEL_BACKEND=surrogate`, while the 8-bin test fixture and the recorded examples below use the
> deterministic inference stub (`softwareVersion` starts with `stub-`). The test users and data are invented.

## Contents

| Start here | |
|---|---|
| [Getting started](guides/getting-started.md) | Sandbox, test users, the first calls, where to go next |
| [Tutorial: from a spectrum to an export](guides/tutorial-retrieval-to-export.md) | The main workflow step by step, with real answers; runnable as [`examples/tutorial.sh`](examples/tutorial.sh), [`tutorial.mjs`](examples/tutorial.mjs) or [`tutorial.py`](examples/tutorial.py) |
| **Reference** | |
| [reference/index.html](reference/index.html) | Every endpoint with parameters, data models, statuses, examples and curl samples (Redoc; online at [https://aleksandr-krichevtsov.github.io/exo-retrieval-platform/api/reference/](https://aleksandr-krichevtsov.github.io/exo-retrieval-platform/api/reference/), or open the file in a browser) |
| [reference/openapi.yaml](reference/openapi.yaml) | The same as an OpenAPI 3.0.3 file, for tools, code generators and the mock server |
| [reference/README.md](reference/README.md) | Endpoint index: method, path, roles, statuses |
| [schemas/](schemas) | Data models as JSON Schema files |
| [export/export-record.schema.json](export/export-record.schema.json) | One record of the JSON export (`content` of `POST /api/registry/exports` with `format: json`), JSON Schema 2020-12; written by hand from `services/registry/src/export-format.ts`; CI job `node` runs the compiled writer and checks its output against it (`scripts/check-export-schema.mjs --from-code`); used for KPI K4 |
| **Concepts** | |
| [Architecture](guides/architecture.md) | System context, life of a request, request flows, cross-service contracts, dependency map |
| [Authentication and authorization](guides/authentication.md) | Token, roles, ownership, passwords, internal calls, security warnings |
| [Errors](guides/errors.md) | Error body, taxonomy of statuses, real examples, recovery rules |
| [Pagination](guides/pagination.md) | Which lists are paged, `limit`/`offset`/`total`, limits of offset paging |
| [Rate limits](guides/rate-limits.md) | Token bucket per user, `429` and `Retry-After`, other limits |
| [Idempotency](guides/idempotency.md) | Which calls are safe to repeat and how the database enforces it |
| [Versioning](guides/versioning.md) | Semantic versioning of the contract, deprecation process, how the reference follows the code |
| [Best practices](guides/best-practices.md) | Twelve rules for clients |
| [Changelog](CHANGELOG.md) | What changed in the contract |

The API itself is described for people who build clients: researchers' scripts and notebooks, the web interface,
an archive that would import results.

## Folder structure

```
docs/api/
  README.md                  this page: contents and documentation strategy
  CHANGELOG.md               changes of the contract
  guides/                    getting started, tutorial, concepts (Markdown)
    diagrams/                Mermaid sources (.mmd) and rendered images (.png)
  reference/
    openapi.yaml             public API through the gateway (generated)
    index.html               the same as a Redoc page (generated)
    README.md                endpoint index (generated)
    services/                OpenAPI each service generates from its code, internal endpoints included (generated)
  schemas/                   data models as JSON Schema (generated)
  examples/
    captured/                real requests and answers, one file per operation (generated)
    tutorial.sh, tutorial.mjs, tutorial.py, spectrum-example.csv
  source/overlay.yaml        what the gateway and the documentation add to the generated descriptions
  tools/                     scripts and settings that build and check all of the above
```

## Documentation strategy

### Principles

1. **The code is the source of truth.** Paths, parameters, data models, roles, summaries and descriptions are
   written once, in the code of each service (NestJS decorators), and generated into OpenAPI. What only the gateway
   or the documentation knows is added by hand in two places: `source/overlay.yaml` (prefix, servers, tags, error
   cases) and `tools/bundle.mjs` (the two health operations of the gateway, the `ErrorBody` schema, the text of the
   security scheme).
2. **Examples are real answers.** `tools/capture-examples.mjs` sends real requests to the sandbox and records them;
   the reference takes its examples from these recordings. Where a case cannot be caused safely by a script (a
   service that is down, a bug, an expired token), the example is the message from the code: its summary says
   **not recorded** and its correlation ID is `00000000-0000-0000-0000-000000000000`. Some of these were seen by hand
   (the 503 messages with the catalog stopped, the 413 with a 2.8 MB file).
3. **The build refuses to be wrong.** The bundle stops when the code and the overlay disagree; linting and the
   contract test must pass.
4. **Written for the reader's task.** Guides answer "how do I …"; the reference answers "what exactly does this
   endpoint do". Every page says who may call what.

### Tools

| Tool | Version | Used for |
|---|---|---|
| OpenAPI | 3.0.3 | The format of the reference |
| NestJS Swagger | 8.1 | Generating each service's description from its code |
| Redocly CLI | 2.72.1 | Lint (`recommended-strict` rules) and the HTML reference (Redoc) |
| Spectral | 6.17.0 | Lint with the standard OpenAPI rules plus our conventions (`tools/.spectral.yaml`) |
| Ajv | 8.20 | Contract test: answers against the schemas |
| Prism | 5.14.2 | Mock server from the reference |
| Mermaid CLI | 11.16 | Diagrams: `npx -y @mermaid-js/mermaid-cli@11.16.0 -i guides/diagrams/<name>.mmd -o guides/diagrams/<name>.png -s 2 -b white` |

### Standards and conventions

| Topic | Rule |
|---|---|
| Paths | `/api/<service>/<resource>`; lower case, words joined by hyphens (`model-versions`); collections in the plural; IDs in the path (`/jobs/{id}`) |
| Methods | `GET` reads and never changes anything; `POST` creates or acts (`/results/{id}/share`) |
| Fields | `lowerCamelCase` in JSON (`modelVersionId`); IDs are UUIDs; times ISO 8601 in UTC; enumerations lower case (`queued`, `shared`) |
| Lists | Collections return arrays; paged lists return `{ total, items }` |
| operationId | `lowerCamelCase` verb + object (`createJob`, `listMyResults`); checked by Spectral |
| Errors | One body `ErrorBody`; `error` is the upper-case status name; checked by Spectral for every 4xx/5xx under `/api` |
| Roles | Every operation under `/api` states them (`x-roles` and "Who can call it"). They come from `@Roles` in the code; the bundle stops if the overlay differs, Spectral checks they are present, and the contract test checks 401 without a token and 403 for a user without the role |
| Wording | Plain English, short sentences, the user's terms (spectrum, result, share) rather than the database's |
| Files | Markdown with one topic per file in `guides/`; file names in lower case with hyphens; diagrams as text sources next to their images |

### Versioning

The contract has a semantic version (`info.version`, now 2.0.0) and a [Changelog](CHANGELOG.md). Additive changes
raise the minor version; a breaking change is served under `/api/v2/...` next to the old version with `Deprecation` and
`Sunset` headers as soon as the API has clients outside this repository ([Versioning](guides/versioning.md)). The documentation is versioned with the code
in Git: a change of the contract shows as a diff of `reference/openapi.yaml` in the same commit as the code change.

### How to rebuild and check everything

With the stack running (root README) and Node.js 22 (22.12 or later) or 24 (the tools need it; Node 23 is not supported by Spectral; the tutorial scripts run
on 18 or later):

```bash
cd docs/api/tools
npm install          # Redocly CLI, Spectral, Prism, Ajv, yaml (pinned versions)
npm run all          # fetch → capture → bundle → lint → html → contract
```

| Step | Command | Result on 2 January 2027 |
|---|---|---|
| Save each service's generated description | `npm run fetch` | 4 files in `reference/services/` |
| Record real requests and answers | `npm run capture` | 62 recordings: 61 answers of 27 operations and one refused internal path (needs Mailpit for the password-reset example; it reads `http://localhost:8025`) |
| Build the reference and the schemas | `npm run bundle` | 27 operations, 29 schemas; no disagreement between code, overlay and examples (operations, public flags, roles, statuses) |
| Lint | `npm run lint` | Redocly: valid, 0 warnings (2 explained exceptions for the health endpoints in `tools/.redocly.lint-ignore.yaml`); Spectral: no warnings or errors |
| Build the HTML reference | `npm run html` | `reference/index.html` (3.3 MB): the Redoc viewer is embedded, so the page opens from the disk without network; its usage telemetry is switched off (`telemetry: off` in `tools/redocly.yaml`), so online the only request outside the page is the Redoc attribution logo from cdn.redoc.ly |
| Contract test | `npm run contract` | 108 checks passed: the 61 recorded answers of operations; 19 fresh calls of the `GET` operations (all 17, two of them twice); all 18 protected operations without a token → 401; 10 operations with a user who lacks their roles → 403 (the eleventh role-limited operation, `getJobSpectrum`, is open to all three roles); every answer matches its schema |
| Mock server | `npm run mock` | Answers on `http://127.0.0.1:4010` with the examples and checks requests against the reference |

`npm run capture` adds a few objects to the database each time (one account, spectra, jobs, a batch, a shared
result, exports). Run it on the sandbox only.

## Known gaps and limitations

| Gap | Effect | Plan |
|---|---|---|
| Local sandbox URLs in OpenAPI | The OpenAPI `servers` list uses `http://localhost` and the local mock server (`127.0.0.1:4010`) so contract tests run locally; the live Azure URL (deployed 19 December 2026) is documented in [docs/cloud](../cloud/README.md) | Re-bundle with a production server entry if a permanent custom domain is attached |
| Recorded examples use the 8-bin stub fixture | Example parameter values in `examples/captured/` are deterministic placeholders from `MODEL_BACKEND=stub` (`demo-8` grid), while the trained 52-bin surrogate (`surrogate-maf5-0.1.0`) is integrated via `MODEL_BACKEND=surrogate` ([docs/ml](../ml/README.md)) | Keep `demo-8` for fast CI contract checks or capture a second 52-bin example set |
| The internal endpoints are documented only in the per-service files and the architecture guide | Not part of the public reference (the gateway refuses them) | — |
| No consumer-driven contracts (Pact) | The contract test checks the provider against the reference, not each consumer's expectations | Pact between the web client and the gateway if more clients appear |
| The web client's data models are written by hand | A change of the API is caught by the contract test and `scripts/e2e.sh`, not by the web type check | Generate `web/src/api/types.ts` from `reference/openapi.yaml` |
| Some error examples are messages from the code, not recordings | Cases a script cannot cause safely: a service or the mail server down (503), a very large file (413), an empty grid (422), some 400s. The 413 and the 503 with the catalog stopped were also seen by hand | Marked "not recorded; message from the code" in the reference |
| Links of the Redoc sidebar have paths such as `/catalog` | A click works (the viewer moves to `#/catalog`), but "open in a new tab" opens a missing page | Use the links by clicking, or the endpoint index [reference/README.md](reference/README.md) |
| No HTTPS, no CORS in the sandbox | Correct for a local stack; a deployment must add HTTPS | Stated in [Authentication](guides/authentication.md) |
| Documentation in English only | — | — |

## Requirements checklist (API documentation rubric)

| Requirement | Where |
|---|---|
| Structured reference: endpoints, parameters, request/response formats, authentication, errors | `reference/` |
| Complete specification in an industry standard, validated, version-controlled | `reference/openapi.yaml`; Redocly and Spectral; Git |
| Every endpoint with sample requests and responses, status codes, error messages, data models; typical and edge cases | Recorded examples per status; `schemas/` |
| Getting Started guide and a step-by-step integration tutorial | `guides/getting-started.md`, `guides/tutorial-retrieval-to-export.md`, runnable scripts in curl, Node.js and Python |
| Architecture overview: context diagram, request flow, modules | `guides/architecture.md` |
| Developer-accessible format | Redoc page published with GitHub Pages (https://aleksandr-krichevtsov.github.io/exo-retrieval-platform/api/reference/), Swagger UI per service, structured Markdown |
| Documentation strategy, conventions, versioning, gaps | This page |
| Folder structure `/reference`, `/guides`, `/examples`, `/schemas` | This folder |
| Advanced topics: request flows, pagination, rate limits, authentication deep dive, error taxonomy, idempotency, versioning | `guides/` |
| Diagrams: sequence, component, dependency map, request–response lifecycle; cross-service contracts | `guides/architecture.md` (context, lifecycle, tutorial and failure sequences, component diagram, dependency map, cross-service contracts), `guides/authentication.md` (auth sequence) |
| Quality tools: linting, schema validation, contract test, auto-generated examples, mock server, sandbox | `tools/`: Redocly, Spectral, Ajv contract test, capture script, Prism, Docker Compose sandbox |
| Release notes and versioning documentation | `CHANGELOG.md`, `guides/versioning.md` |

## Use of AI tools

The author uses Claude (Anthropic) as an assistant for drafting code and documentation, running checks and review;
the author decides the design and reviews every change. See [Use of AI tools](../../README.md#use-of-ai-tools) in the root README.
