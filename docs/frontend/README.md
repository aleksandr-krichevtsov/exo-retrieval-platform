# Criterion: Front-end

Architecture Decision Record of the web interface of the Exo Retrieval platform. Code: [`web/`](../../web); how to run it:
[web/README.md](../../web/README.md). Directions chosen for the maximum level: **Direction 4 (Advanced UI/UX)** and
**Direction 3 (Performance)**, see "Directions for the maximum level".

## Status

- **Status:** Accepted
- **Date:** 2026-11-27 *(updated 2026-12-29 after Stage 4 additions and pre-defense fixes)*
- **State of the work:** the Stage 3 interface covers every section of the UX specification
  ([docs/ux/ux-specification.pdf](../ux/ux-specification.pdf)) for the three roles and the guest, running against the
  real services (Docker Compose) and deployed on Azure since 19 December 2026 ([docs/cloud](../cloud/README.md)). At
  Stage 3 submission (27 November 2026) it was covered by 44 unit/component tests and 50 Playwright E2E scenarios
  (98 runs across desktop and phone); Stage 4 added the `/assistant` and `/analytics` routes (17 pages total), V8 line
  coverage gating (`≥ 88 %` across all `web/src/` and core), and pre-defense UX fixes (demonstration-values marking in CSV/JSON
  exports for stub runs, clear handling of already-processed batches with `jobsTotal === 0`, grouped assistant
  citations `[S1, S2]`, desktop auth viewport fit, inset `<Select>` chevron, `/registry` column sorting and
  filter-preserving Back navigation, `/assistant` composer alignment, and styled upload/licence picker).
- **Trained model and stub fixture:** the trained neural surrogate (`surrogate-maf5-0.1.0`, [docs/ml](../ml/README.md))
  is integrated behind `MODEL_BACKEND=surrogate` (active on Azure). When a local sandbox runs with the default 8-bin
  test fixture (`MODEL_BACKEND=stub`, `softwareVersion` starting with `stub-`), the result page displays a
  `"Placeholder values"` notice and both single-result and registry CSV/JSON exports carry an explicit
  `"demonstration values (inference stub; not a scientific result)"` label so stub output cannot be mistaken for
  scientific results.

## Context

The business analysis (BA) names two main users: a researcher who needs a first-pass retrieval of a transit spectrum in
seconds, with a clear warning when it cannot be trusted (UC-1), and an archive data curator who needs values with their
method and provenance, ready for a publication (UC-2). Both work in a browser; the services are already split by domain
(see [docs/architecture](../architecture/README.md)).

Forces that shaped the interface:

- **Trust is the product.** A result without its uncertainty, reliability flag and provenance must never be shown
  (UX specification, Section 9).
- **Errors must be caught before computation.** A wrong file is the most likely error (UX specification, Section 9), so
  the file is checked in the browser with the same rules as the service.
- **Roles see different sections** (BA US-5.4, UX specification Section 4), but the services enforce the roles; the
  interface only shapes what is offered.
- **Three device classes and two themes** (Adaptive UI criterion; UX specification Section 5).
- **Accessibility level WCAG 2.1 AA** (BA NFR-7).
- **Small team, one author:** a stack with typed contracts and few moving parts.

## Decision

A **single-page application in React 18 and TypeScript (strict), built with Vite**, served by nginx, which also forwards
`/api` to the gateway, so the browser talks to one origin.

Architecture approach:

- **Component-based UI with feature folders.** Three layers with one direction of dependencies:
  pages (one per route) → features (logic of one domain: auth, retrieval, results, registry) → UI kit (generic components
  without domain knowledge). The API layer is used by features and pages only through typed functions.
- **Server state and client state are kept apart.** Data that belong to the server (results, jobs, models) live in the
  TanStack Query cache with its own loading, error, retry and polling; the few pieces of client state (session, theme,
  messages) live in three small Zustand stores. There is no Flux/Redux store; "Alternatives Considered" explains why.
- **Routing with role guards** (React Router 6). Every page is a separate chunk that is loaded when its route is opened.
- **One fetch wrapper** (`src/api/client.ts`) turns every failure into one error type; global handling decides whether a
  message appears in place, as a toast, or as the sign-in dialog.

![Front-end architecture](frontend-architecture.png)

Source: [frontend-architecture.dot](frontend-architecture.dot).

## Alternatives Considered

| Alternative | Pros | Cons | Why Not Chosen |
|---|---|---|---|
| Vue 3 + Pinia | Small runtime, single-file components | Fewer ready headless components with complete ARIA behaviour than Radix offers for React | The UI kit of the UX specification is built on shadcn/ui, which targets React |
| Angular | Complete framework with DI, forms and HTTP client | More structure than 17 pages need; heavier bundle | The services already give the structure; the interface stays light |
| React + Redux Toolkit for all state | One store, devtools, well known | Server data would need hand-written loading, cache and polling code in slices | TanStack Query handles server data; only three small client stores remain |
| React context instead of Zustand | No dependency | Every consumer of a context re-renders on each change; more boilerplate for actions | Zustand gives selectors and is about 1 kB |
| Formik + Yup | Mature form library | Controlled inputs re-render the form on every key press; schema and TypeScript types are written separately | react-hook-form with zod: one schema gives the rules, the messages and the types |
| A ready component library (MUI, Ant Design) | Many components at once | Its own visual language; theming two token sets deep into it is costly | shadcn/ui components are copied into the project and use our tokens; no paid library |
| Forbid the translation (`translate="no"`) instead of `translation-resilience` | One attribute, no dependency | Takes the translation from people who do not read English; the usability test showed that it is used | The library keeps it. Price: a young package of one author (MIT, no dependencies of its own), so its version is fixed, its code was read, and one error in it is corrected in the build |
| Server-side rendering (Next.js) | Faster first paint for public pages | A Node server in front of the gateway; most pages are behind sign-in and gain nothing | A static build behind nginx is enough (Lighthouse performance 95–100) |

## Consequences

**Positive**

- The data models (`src/api/types.ts`) are written by hand from the OpenAPI descriptions; inside the interface a
  wrong field name fails the type check. A change of the API is not detected automatically (Known Limitations).
- The same validation rules run in the browser and in the service, so the user sees the exact message before anything
  is stored.
- Every page is a separate chunk: the sign-in page downloads none of the code of the registry.
- Accessibility is tested automatically on every page (15) in both themes (axe-core in Playwright) and scores 100 in
  Lighthouse on every audited page.

**Negative**

- The validation rules exist twice (TypeScript in the browser, TypeScript in the service); a change must be made in
  both places. Unit tests on both sides use the same messages.
- The token is kept in `sessionStorage`, which any injected script could read. The Content-Security-Policy ("Security in the browser")
  limits scripts to the site itself, and the token lives for one hour.

**Neutral**

- The interface depends on the gateway only through `/api`; in development Vite forwards it, in Docker nginx does.

## Implementation Details

### Project Structure

```
web/
├── src/
│   ├── api/                  # data models (types.ts), fetch wrapper (client.ts), one function per operation (endpoints.ts)
│   ├── stores/               # Zustand: auth (session from the token), display settings (theme, text size), toast
│   ├── components/
│   │   ├── ui/               # UI kit: button, field (input, select), checkbox, dialog, table, chip, alert, tabs, tooltip, pagination,
│   │   │                     # skeleton, toaster, stepper, file dropzone, interval bar, spectrum plot (SVG), panel
│   │   └── layout/           # app shell (sidebar / top bar + bottom tabs), page header, theme switch, error boundary
│   ├── features/
│   │   ├── auth/             # zod schemas, sign-in form, route guard, session timer and session dialog
│   │   ├── retrieval/        # CSV check in the browser (and in a Web Worker for batches), upload, job polling, batch queue
│   │   ├── results/          # queries, parameter table, reliability and provenance panels, share dialog, CSV
│   │   ├── registry/         # filter schema, memoised table row, export dialog with the terms check
│   │   └── display/          # Display settings dialog (also the user menu below 64em)
│   ├── pages/                # one file per route (15)
│   ├── lib/                  # query client with global error handling, formatting, labels, hooks
│   ├── styles.css            # design tokens of both themes as CSS variables; Tailwind layers
│   └── test/                 # test set-up and render helper
├── e2e/                      # Playwright: mocked API, user scenarios, accessibility checks
├── scripts/                  # lighthouse.mjs (Lighthouse audit), adaptive-audit.mjs and adaptive-screens.mjs (Adaptive UI)
├── nginx.conf (a template: gateway address and resolver from the environment), security-headers.conf, docker-entrypoint.d/, Dockerfile
└── vite.config.ts, tailwind.config.js, eslint.config.js, .prettierrc.json, playwright.config.ts
```

### Routes

| Route | Who (UX specification, Section 4) | Page |
|---|---|---|
| `/sign-in`, `/register`, `/reset-password` | guest | Sign in (e-mail kept and password cleared after a failed attempt, Show password, Forgot password), create account, reset password by e-mail |
| `/public/:publicId` | everybody | Public result, without the sidebar |
| `/results` | researcher (start page) | My results: reliability filter, order, paging on the server |
| `/retrieve` | researcher | New retrieval: file checked when chosen, stepper Upload / Validate / Retrieve / Result, sample file, Run retrieval, Retry |
| `/batches`, `/batches/new`, `/batches/:id` | researcher | Batches: list, upload of up to 1,000 files with a check of each, progress |
| `/results/:id` | owner; curator and administrator for shared results | Result: parameters with 68 % / 95 % intervals and interval bars, input spectrum plot, reliability with score and threshold, provenance, Download CSV, Share with registry |
| `/registry` | curator, administrator (start page) | Search by ID or checksum, model, reliability, parameter range; selection; paging; export dialog |
| `/reports` | researcher, curator, administrator | Outcome of the calibration report of every model version |
| `/admin/models` | administrator | Models and data: model versions, datasets with licences and terms, parameters |
| `/design-system` | everybody | Living design system: components in their states, colour tokens with contrast computed in the browser, breakpoints (Adaptive UI) |
| any other | everybody | Page not found |

A section that a role cannot use is not in the sidebar; a direct link opens a page that names the role needed.

### User flows

![User flows](user-flows.png)

Source: [user-flows.mmd](user-flows.mmd). The flows follow the scenarios S1, S2 and S3 of the UX specification and the
use cases UC-1 and UC-2 of the BA.

### Key Implementation Decisions

| Decision | Rationale |
|---|---|
| The CSV file is checked in the browser as soon as it is chosen, with the rules and messages of the retrieval service (`features/retrieval/spectrum-csv.ts`) | UX specification S1 steps 1–2: errors before any computation and before anything is stored; Run retrieval stays disabled |
| Retry repeats exactly the last start (file and model); a file already uploaded is not uploaded again and a failed job is queued again (`use-retrieval.ts`, `upload.ts`, idempotent `POST /jobs`) | The database stores each file of a user once; Retry must keep the file and the model (S1-E1) |
| An expired session opens a sign-in dialog over the page (`session-dialog.tsx`) | S1-E2: after signing in the user continues at the same step; the chosen file stays |
| The query cache is cleared whenever the signed-in user changes (`app.tsx`) | The next user on the same tab must never see the previous user's name or results |
| The file of a page is tried up to three times; if it does not come, the user is still on that page and the server answers, the document is loaded again once and tries again (`lib/lazy-page.ts`). Some browsers remember a failed file, so the tries alone are not enough there: Chromium 153, which the browser tests in CI use, is one. Where the browser blocks session storage there is no such reload. If the file stays lost, the error is shown inside the page and the sidebar and the session remain (`error-boundary.tsx`) | Usability test, problem UP-02: a failure of one part must not replace the whole interface |
| The interface works when the browser translates it (`translation-resilience` 0.5.0 in `main.tsx`, with a correction in `vite.config.ts`) | Usability test, UP-02: a translator replaces the text nodes of React; the page then breaks or goes on showing old values. The library gives React its text nodes back before they are changed. Fetching the data again would not help: they are in the cache, only the text on the screen is cut off |
| Errors that belong to a form or dialog are shown there; other failed actions and failed background refreshes become a toast (`lib/query-client.ts`) | Every error is shown once, where the user looks |
| Reads that may succeed on a second try (network, 429, 5xx) are retried twice; 4xx never | A retry cannot fix a wrong request |
| Batch upload sends one file at a time and waits as long as the gateway asks on 429 (`Retry-After`) | The gateway limits each user to 120 requests per minute; a batch of 1,000 files slows down instead of failing |
| Every page is loaded with `React.lazy` | The entry chunk carries only the shell; Direction 3 |
| The files of a batch are checked in a Web Worker | Reading and checking hundreds of files must not freeze the page; Direction 3 |
| Results computed by the inference stub carry a visible notice | Nobody may take placeholder values for science |

### Code Examples

Global error handling (`src/lib/query-client.ts`, shortened):

```ts
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status !== 0 && error.status !== 429 && error.status < 500) return false;
  return failureCount < 2;
}

new QueryClient({
  queryCache: new QueryCache({
    // Pages show a load error in place; a background refresh that fails after data were shown becomes a toast.
    onError: (error, query) => { if (!query.meta?.silent && query.state.data !== undefined) toast.error('Could not refresh the data', error.message); },
  }),
  mutationCache: new MutationCache({
    // Forms and dialogs mark their requests silent and show the error themselves.
    onError: (error, _v, _c, m) => { if (!m.meta?.silent && !(error instanceof ApiError && error.status === 401)) toast.error('The action failed', error.message); },
  }),
});
```

Clearing cached data when the user changes (`src/app.tsx`):

```ts
useEffect(() => {
  let user = useAuth.getState().session?.userId ?? null;
  return useAuth.subscribe((s) => {
    const next = s.session?.userId ?? null;
    if (next !== user) { if (user !== null) client.clear(); user = next; }
  });
}, [client]);
```

## API used by the client

All calls go to `/api/<service>/<path>` (nginx or the Vite dev server forwards them to the gateway). The full contracts
are the OpenAPI descriptions in [`docs/api`](../api) (also served at `http://localhost:8080/api/<service>/docs`). The
client calls them through one function each in [`src/api/endpoints.ts`](../../web/src/api/endpoints.ts); the data models are in
[`src/api/types.ts`](../../web/src/api/types.ts).

| Function | Method and path | Token / role | Used on | Answer |
|---|---|---|---|---|
| `identityApi.login` | `POST /identity/auth/login` | none | Sign in, session dialog | `Token` |
| `identityApi.register` | `POST /identity/auth/register` | none | Create account | `User` (409 if the e-mail exists) |
| `identityApi.requestPasswordReset` | `POST /identity/auth/password-reset` | none | Reset password | `{ message }`, same answer whether the account exists or not; 503 if the mail server fails |
| `identityApi.confirmPasswordReset` | `POST /identity/auth/password-reset/confirm` | none | Reset password (link) | `{ message }` |
| `identityApi.me` | `GET /identity/users/me` | any | App shell, provenance "Started by" | `User` |
| `identityApi.deleteAccount` | `POST /identity/users/me/delete` | any | Account dialog, Delete account | `{ message }` (403 if the password is wrong) |
| `catalogApi.parameters` | `GET /catalog/parameters` | none | Tables, filters, public page | `Parameter[]` |
| `catalogApi.usableModelVersions` | `GET /catalog/model-versions?usable=true` | any | New retrieval, New batch | `ModelVersion[]` |
| `catalogApi.modelVersions` | `GET /catalog/model-versions` | any | Registry filter, Reports, Models and data | `ModelVersion[]` |
| `catalogApi.modelVersion` | `GET /catalog/model-versions/{id}` | none | Result, public result, export dialog | `ModelVersion` |
| `catalogApi.datasets` | `GET /catalog/datasets` | any | Models and data | `Dataset[]` |
| `retrievalApi.grid` | `GET /retrieval/grid` | researcher | Check of the file in the browser, sample file | `Grid` |
| `retrievalApi.upload` | `POST /retrieval/spectra` (multipart: `source`, `reductionPipeline`, optional `targetName`, `file`) | researcher | New retrieval, New batch | `Spectrum` (400 without source or pipeline; 422 with the reason; 409 if the same file was uploaded before) |
| `retrievalApi.spectra` | `GET /retrieval/spectra` | researcher | Reuse of a file uploaded before | `Spectrum[]` |
| `retrievalApi.createJob` | `POST /retrieval/jobs` | researcher | New retrieval | `Job` (the existing job if there is one; a failed one is queued again) |
| `retrievalApi.job` | `GET /retrieval/jobs/{id}` | researcher | Polled every 1.5 s until `succeeded` or `failed` (at most 2 minutes) | `Job` |
| `retrievalApi.spectrumOfJob` | `GET /retrieval/jobs/{id}/spectrum` | owner; curator, admin for shared results | Spectrum plot | `SpectrumDetail` |
| `retrievalApi.batches`, `batch`, `createBatch` | `GET /retrieval/batches`, `GET /retrieval/batches/{id}`, `POST /retrieval/batches` | researcher | Batches | `Batch` |
| `registryApi.mine` | `GET /registry/results?inDistribution&order&limit&offset` | any (own results) | My results, finding the result of a job | `Page<Result>` |
| `registryApi.result` | `GET /registry/results/{id}` | owner; curator, admin for shared | Result | `Result` |
| `registryApi.share` | `POST /registry/results/{id}/share` | owner | Share dialog | `Result` |
| `registryApi.publicResult` | `GET /registry/public/results/{publicId}` | none | Public result | `Result` without the owner's ID |
| `registryApi.search` | `GET /registry/registry/results?q&target&modelVersionId&inDistribution&parameterId&min&max&limit&offset` | curator, admin | Registry | `Page<Result>` |
| `registryApi.export` | `POST /registry/exports` | curator, admin | Export dialog (CSV, then JSON) | `ExportResult`; the exported results become public (404 if a selected result does not exist or is not shared) |

**Common error format** of every service, with the correlation ID that the gateway sets (header `x-correlation-id`):

```json
{ "statusCode": 422, "error": "UNPROCESSABLE_ENTITY",
  "message": "This file has 6 wavelength bins. The model needs 8 bins on the demo-8 grid, from 1 to 7.3 µm.",
  "correlationId": "de3e1d19-a0a3-4b4e-9e6b-9b5f6434be99" }
```

Example: sign-in and a job (answers of the local stack on 24.11.2026 with the test data, copied by hand then; the
examples recorded by a script are in [docs/api/examples/captured](../api/examples/captured)):

```http
POST /api/identity/auth/login
{ "email": "tom.novak@example.org", "password": "Test-password-1" }
→ 200 { "accessToken": "eyJhbGciOiJIUzI1NiIs…", "expiresIn": 3600 }

POST /api/retrieval/jobs            Authorization: Bearer …
{ "spectrumId": "e828f7ad-5c21-457b-9b12-de07e146f3c7", "modelVersionId": "00000000-0000-4000-8000-000000000211" }
→ 201 { "id": "30daa039-…", "status": "queued", … }

GET /api/retrieval/jobs/30daa039-…   → 200 { "status": "succeeded", "startedAt": "2026-11-24T17:08:29.580Z", "finishedAt": "2026-11-24T17:08:29.593Z", … }
```

Example: a result as the client receives it (shortened to one parameter):

```json
{ "id": "447fa1ec-f4bf-45b0-bd18-09632bf2b375", "jobId": "30daa039-83c8-44fe-b0b3-5e13357a38c8",
  "modelVersionId": "00000000-0000-4000-8000-000000000211", "isInDistribution": true, "oodScore": 0.8, "oodThreshold": 3,
  "visibility": "private", "createdAt": "2026-11-24T17:08:29.589Z",
  "parameters": [ { "parameterId": 1, "median": 1228.8, "ci68Low": 1138.8, "ci68High": 1318.8, "ci95Low": 1048.8, "ci95High": 1408.8 } ],
  "provenance": { "spectrumSha256": "bcca1a28…", "modelArtifactSha256": "4fa2901a…", "softwareVersion": "stub-0.1.0",
    "activityStartedAt": "2026-11-24T17:08:29.580Z", "activityEndedAt": "2026-11-24T17:08:29.587Z", "agentService": "retrieval-service" } }
```

## Forms and validation

| Form | Checked in the browser (zod, when a field is left) | Errors from the server shown in place |
|---|---|---|
| Sign in | e-mail required; "Add the part after @." for a missing domain (UX specification, Section 8); password required | 401: message above the form, e-mail kept, password cleared and marked, link to reset |
| Create account | name 1–200; e-mail; password 10–128 with a letter and a digit (same as the identity service); passwords match | 409 under the e-mail field |
| Reset password | e-mail; new password with the same rules; passwords match | expired or used link, with a link to ask for a new one |
| New retrieval | file: `.csv`, up to 100 MB, not empty, columns, number of bins, grid, value ranges | 422 from the service in the dropzone; job failure with Retry |
| New batch | every file as above, listed with its result; batch name 1–120; at most 1,000 files | 422 names the file |
| Registry filters | search up to 64 characters; numbers only (the typographic minus is accepted); lower ≤ upper value | — |

Every field has a visible label; an error is linked with `aria-describedby`, marks the field with `aria-invalid` and is
written as text next to an icon, never by colour alone.

## Error handling, loading and empty states

| Situation | What the user sees | Where |
|---|---|---|
| Network down or no answer in 15 s | "The server cannot be reached. Check your connection and try again." | `api/client.ts` |
| 401 while working | Sign-in dialog over the page; the page keeps its state | `app.tsx`, `session-dialog.tsx` |
| Token expires | The same dialog, at the expiry time | `session-timer.ts` |
| 403 / wrong role | Server message; for a section of another role a page that names the role needed | `client.ts`, `require-auth.tsx` |
| 404 | "Result not found" (also for a malformed ID); unknown address → Page not found | `result-detail.tsx`, `not-found.tsx` |
| 429 | "Too many requests. Wait a moment and try again."; batch upload waits for `Retry-After` | `client.ts`, `batch-upload.ts` |
| 500 | "Something went wrong on the server. Try again in a minute." (the server's text is replaced) | `client.ts` |
| 503 when a job is started (catalog or gateway) | "The retrieval could not start. The service did not answer. Try again in a minute." with Retry | `use-retrieval.ts` |
| Rendering error | Recovery screen with "Reload the page"; the error is logged | `error-boundary.tsx` |
| Loading | Skeletons in the shape of the content, a page skeleton while a page chunk loads, buttons with a spinner | `skeleton.tsx`, `button.tsx` |
| Nothing to show | Empty state with the reason and the next action; the registry repeats the filters and offers Clear filters | `empty-state.tsx`, `filter-schema.ts` |

Every API error is logged in the browser console with the path, the status and the correlation ID, so a problem
reported by a user can be found in the service logs.

## Tests

```bash
cd web
npm test            # unit and component tests (Vitest + Testing Library): 131 tests in 22 files
npm run test:e2e    # Playwright: 66 scenarios on desktop Chrome and Pixel 7 = 132 runs (3 belong to the other device); mocked API
npm run lint        # ESLint; npx prettier --check . for the formatting
```

The main unit and component test files:

| File | What it checks |
|---|---|
| `src/api/client.test.ts` (5) | token and JSON headers; common error format → `ApiError` with message and correlation ID; friendly text for 503; network failure → status 0; 401 handler except on sign-in |
| `src/pages/sign-in.test.tsx` (5) | empty form; e-mail checked when left ("Add the part after @."); after wrong credentials the e-mail is kept, the password cleared and marked, reset offered; success opens My results |
| `src/components/ui/file-dropzone.test.tsx` (8) | button and drop; no drop while disabled; error as an alert linked to the input; first file checks |
| `src/features/retrieval/spectrum-csv.test.ts` (6) | the browser check: row order, missing column, number of bins, value out of range, wavelength off the grid, sample file passes |
| `src/features/registry/export-dialog.test.tsx` (4) | list with training data before export, blocked result named, button with the count; CSV and JSON requests; only Cancel when nothing may be exported; Retry after a failed download |
| `src/features/registry/filter-schema.test.ts` (7) | numbers, range order, typographic minus, query parameters, empty-state text |
| `src/components/ui/pagination.test.tsx` (4) | page list with ellipses, current page, navigation |
| `src/lib/utils.test.ts` (7) | number, interval, time and duration formats |

| End-to-end scenario | File |
|---|---|
| UC-1 / S1: invalid file caught at once and nothing sent; valid file → result page with values, spectrum plot, reliability; share dialog states the consequence | `e2e/retrieval.spec.ts` |
| S1-E2: expired session → sign-in dialog over the page, file kept | `e2e/retrieval.spec.ts` |
| Sign-in validation without requests; network failure message; 404 for an unknown or malformed result and an unknown address | `e2e/retrieval.spec.ts` |
| Batches: every file checked in a Web Worker, files with errors left out, batch started and its progress page opened | `e2e/retrieval.spec.ts` |
| UC-2 / S2: selection, export dialog with the blocked result, download, confirmation | `e2e/registry.spec.ts` |
| S2-A1: empty registry repeats the filters, Clear filters; role page for a curator on a researcher section | `e2e/registry.spec.ts` |
| Privacy: after sign-out the next user on the same tab sees nothing of the previous one | `e2e/registry.spec.ts` |
| axe-core WCAG 2.1 A/AA on 17 pages in both themes (34 scenarios); keyboard reaches the main task | `e2e/accessibility.spec.ts` |
| Adaptive UI: display settings (text size, theme, same as device) applied at once and kept after a reload; device detection; contrast of all token pairs in both themes; on the phone every link and button at least 44 × 44 px and the tab bar hidden while the on-screen keyboard is open | `e2e/adaptive.spec.ts` |
| S1-E1: the service does not answer (when the job is created, or while it runs); Retry keeps the file and the model, uploads nothing twice and opens the result | `e2e/retrieval.spec.ts` |
| Dialogs return the focus to the button that opened them | `e2e/retrieval.spec.ts` |
| Page translation (simulated, as Chrome does it): the same texts as on the original page from the upload to the result and the filters, without errors | `e2e/translation.spec.ts`, `e2e/translate.ts` |

The whole stack (gateway and services) is checked separately by `scripts/e2e.sh` (37 checks).

## Directions for the maximum level

### Direction 4: Advanced UI/UX

| Item of the rubric | Evidence |
|---|---|
| Custom component design kit | `src/components/ui`: 18 components on the tokens of the UX specification; the same library is documented in the UX specification, Section 6 |
| Data visualisation | Spectrum plot (SVG, log wavelength axis, 1σ error bars, table alternative for screen readers) and interval bars (95 % line, 68 % band, median) on the result page; batch progress bar |
| Dark/light theme | Space and Science, one set of tokens as CSS variables (`src/styles.css`); chosen before the first paint, remembered |
| Accessibility: ARIA, keyboard, contrast | Labels and `aria-describedby` on every field; skip link; focus moves to the h1 after a navigation; page titles; Radix dialog, tabs and tooltip with keyboard support; dialogs return the focus to their opener; scrollable tables focusable; live regions for messages; contrast of every token pair computed in the UX specification, Section 10 |
| Evidence | axe-core: **0 violations** on 17 pages × 2 themes × 2 devices (`e2e/accessibility.spec.ts`); Lighthouse accessibility **100** on every audited page (table below) |
| Animations | A short fade-in (0.14–0.16 s, no movement) when a dialog or a message appears in answer to the user's action; the button turning into a spinner while a request runs; the loading pulse of skeletons; progress bars that grow. All switched off when the system asks for reduced motion |

### Direction 3: Performance

| Item of the rubric | Evidence |
|---|---|
| Code splitting and lazy loading | Every page is a `React.lazy` chunk (`src/app.tsx`); vendor chunks `react` and `query` are cached separately. Entry chunk 200 kB (62 kB gzip); page chunks 0.9–16 kB; shared chunks up to 38 kB (tooltip) |
| Bundle analysis | `npm run analyze` writes the treemap [bundle-report.html](bundle-report.html). The sign-in page loads the entry and vendor chunks plus two small chunks (page 1.2 kB, sign-in layout 2 kB); the code of the other 14 pages is loaded only when they are opened |
| Lighthouse ≥ 90 for desktop and mobile | [lighthouse/summary.md](lighthouse/summary.md), full reports of the result page: [desktop](lighthouse/result-desktop.html), [mobile](lighthouse/result-mobile.html) |
| Caching | nginx: hashed files cached for one year (`immutable`), `index.html` never cached; gzip |
| Component memoisation | Rows of the registry table (tablet and desktop) are memoised (`features/registry/registry-row.tsx`, `React.memo` with a stable callback): ticking one result renders only that row again |
| Web Workers | The files of a batch (up to 1,000) are checked in a Web Worker (`features/retrieval/check.worker.ts`), so the page stays responsive while they are read |
| Caching of data | Reference data (parameters, models, grid) are cached for 10 minutes and shared by all pages (TanStack Query) |

Lighthouse 12.2, 27.11.2026 (the build that is submitted, with the Adaptive UI changes), measured on the author's cloud work machine: nginx with the production build and the
configuration of `web/nginx.conf`, the services as Node.js processes, PostgreSQL 16 with the test data. With Docker
Compose the same command is `npm run lighthouse -- http://localhost:8081`.

| Page | Form factor | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|---|
| Sign in | desktop / mobile | 100 / 95 | 100 / 100 | 100 / 100 | 100 / 100 |
| My results | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
| New retrieval | desktop / mobile | 100 / 99 | 100 / 100 | 100 / 100 | 100 / 100 |
| Result | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
| Registry | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |

Mobile uses Lighthouse's simulated slow 4G and CPU slowdown; the measurement was made on a cloud machine, so the
numbers on another computer differ. The first run on 27.11 found a layout shift on the mobile result page (CLS 0.165):
the title changed from the result ID to the file name when the spectrum arrived. The page now shows its skeleton until
both have arrived (`pages/result-detail.tsx`); measured again, CLS 0. Five of the 17 pages are audited (the main ones
of each role); the other pages share their components.

## Commitments of the topic application (criterion 3)

| Promised in the application | State |
|---|---|
| SPA on a modern framework; components, pages and services; routing; state management; error and loading states | ✅ This document |
| Catalogue of datasets | ⚠️ A read-only list for administrators (Models and data → Datasets) with licence, redistribution and export terms; researchers and curators see the training data of each model version and its export terms in Reports, but cannot browse the datasets |
| Launch of the processing pipeline | ✅ New retrieval (one spectrum) and Batches (up to 1,000) |
| Visualisation of transit spectra | ✅ Spectrum plot on the result page |
| Visualisation of retrieved parameters | ✅ Table with intervals and interval bars |
| Metrics and learning curves | ❌ Planned with the evaluation service; there is no trained model yet whose training could be shown |
| Comparison of experiment runs | ❌ Planned with the evaluation service (comparison of model versions on the held-out split) |

## UX specification compliance

Every screen and state of the UX specification is built (the differences from the mockups of [version 0.1](../ux/ux-specification-v0.1.pdf) are listed below; [version 0.2](../ux/ux-specification.pdf) shows screenshots of the interface): Figures 5–12 of version 0.1 (sign in after a failed attempt, invalid file,
result, flagged result, light theme, registry, empty registry, export with a blocked result), the navigation per role
(Section 4), the page states, the messages of Section 8 and the component library of Section 6 (tabs, pagination,
tooltip, toast, session-expired dialog included). Values in the specification are illustrative (52 bins, 1.1–7.8 µm);
the interface shows the grid that is configured (8 bins of the demo grid), as the specification itself says.

The specification lists as "not in scope yet" a batch page, a calibration report page and administration pages. They are
now built, with the limits listed in "Known Limitations". Its plan of remaining screens (Section 11) also names an
account page; that page is not built yet (Known Limitations).

Differences from the mockups that remain, and why:

| Mockup | Interface | Why |
|---|---|---|
| Registry filter "Temperature, K" with one range (Figure 10) | A Parameter select plus a range "from / to" | The mockup shows one parameter; the registry has several, so the curator chooses which one the range applies to. Nothing of the mockup is left out |
| Result IDs such as `R-000121` (Figures 10–12) | The first 8 characters of the result's UUID, or its public identifier | The IDs in the mockups are illustrative; the database uses UUIDs (db/README.md) |
| Spectrum plot with 52 bins, 1.1–7.8 µm (Figure 7) | The bins of the configured grid (8 in the test data) | The specification marks the grid as a placeholder until the dataset is inspected |
| Phone layout | Not in the UX specification | Phones and tablets are designed with the Adaptive UI criterion (UX specification, Section 1); see [docs/adaptive](../adaptive/README.md) |
| Sidebar bottom: theme switch and user block (Section 4) | The same, plus a Display settings button; below 64em, where there is no sidebar, the user block is a user menu in the top bar | Adaptive UI asks for user display settings (theme, text size), and without the sidebar the name, role and Sign out need a place. Nothing of the mockup is removed |
| No design system page | A public page `/design-system` | Adaptive UI asks for a design system; the page renders the component library of Section 6 from the application itself |
| Provenance "Run" ends with "· 1 CPU core"; the flag reason explains the noise of the spectrum (Figures 7–8) | "Run" ends with the software version; the flag shows the distance score and the threshold | The interface shows what the services record: the run does not record the CPU, and the inference stub returns a score, not a reason in words |

The refused export (S2-A2, S2-A3) cannot be shown with the shared results of the test data, which all come from a model
whose training data allow export; it is covered by the export-dialog unit tests and an end-to-end scenario with a mocked
registry.

## Security in the browser

- The token is kept in `sessionStorage` (lost when the tab closes) and never written into code, logs or the repository.
  The documented password of the invented test users appears only in the test data, the tests, the e2e, Lighthouse and
  Adaptive UI scripts and the READMEs.
- nginx sends a Content-Security-Policy: scripts only from the site plus the one inline script that applies the saved theme and
  text size before the first paint (by its SHA-256 hash), no framing, connections only to the same origin. Styles allow `'unsafe-inline'` because the dialog library sets
  inline styles (scroll lock, positioning); also `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`.
- The query cache is cleared when the user changes; after sign-out the next user does not return to the previous user's
  page.

## Requirements Checklist

| # | Requirement (Frontend rubric) | Status | Evidence / Notes |
|---|---|---|---|
| 1 | SPA with a modern framework (React) | ✅ | `web/`, React 18 |
| 2 | Architecture diagram: modules, components, routes, state | ✅ | Section Decision |
| 3 | Architecture approach described | ✅ | Section Decision |
| 4 | API documentation the client works with: schemas, methods, examples | ✅ | Section "API used by the client"; `docs/api` |
| 5 | User flows / navigation diagram | ✅ | `user-flows.png`; UX specification, Figure 4 |
| 6 | Stack justification (framework, state manager, UI kit) | ✅ | Alternatives Considered |
| 7 | Components, pages, services/hooks | ✅ | `components/`, `pages/`, `features/`, `api/` |
| 8 | Routing, at least 3–4 routes | ✅ | 17 pages, role guards |
| 9 | Local and global state | ✅ | `useState`/react-hook-form; Zustand; TanStack Query |
| 10 | Clear structure: components, pages, services, models, styles | ✅ | Project Structure |
| 11 | Real API or mock; typed interfaces | ✅ | real gateway; `api/types.ts`; mocked API in e2e |
| 12 | Centralised requests | ✅ | `api/client.ts` |
| 13 | Error handling and loading states | ✅ | Section "Error handling" |
| 14 | Bundler | ✅ | Vite 5 |
| 15 | Component-based UI, reusable and layout components, UI library or own components | ✅ | `components/ui`, `components/layout` |
| 16 | Forms (controlled) with validation | ✅ | react-hook-form + zod |
| 17 | Data tables / lists | ✅ | My results, registry, batches, reports, models and data |
| 18 | Filtering / search / sorting | ✅ | Registry search and filters; My results filter and order |
| 19 | Responsive layout, desktop and mobile | ✅ | Sidebar / bottom tabs, cards on phones, tabs on the result page; e2e on Pixel 7; details in [docs/adaptive](../adaptive/README.md) |
| 20 | ESLint + Prettier | ✅ | `eslint.config.js`, `.prettierrc.json`; both pass |
| 21 | Basic logging | ✅ | `lib/logger.ts`: errors with path, status, correlation ID |
| 22 | Global error handler (interceptor / error boundary) | ✅ | `lib/query-client.ts`, `api/client.ts`, `error-boundary.tsx` |
| 23 | Clear messages (toast / dialog) | ✅ | toasts, alerts, session dialog |
| 24 | 401 / 403 / 404 / 500 handled | ✅ | Section "Error handling" |
| 25 | Skeletons / loading states for async operations | ✅ | page, table and field skeletons; button spinners; progress |
| 26 | Unit tests for at least 3 key components or services | ✅ | 22 files, 131 tests |
| 27 | Integration / e2e tests (1–2) | ✅ | 50 scenarios |
| 28 | No unjustified inline styles; CSS architecture | ✅ | Tailwind with tokens; inline `style` only for computed values (interval-bar positions, progress width, number of tab-bar columns), each explained in a comment |
| 29 | No tokens or passwords in code | ✅ | token in `sessionStorage`; `.env` not in Git |
| 30 | No unhandled API errors | ✅ | every query and mutation has a place for its error |
| 31 | No `any` | ✅ | `@typescript-eslint/no-explicit-any` is an error |
| 32 | Maximum level: 2–3 directions | ✅ | Direction 4 and Direction 3, with evidence |

Legend: ✅ fully implemented · ⚠️ partially implemented · ❌ not implemented.

## Known Limitations

| Limitation | Impact | Potential Solution |
|---|---|---|
| Public deployment | Deployed on Azure since 19 December 2026 ([docs/cloud](../cloud/README.md)); local Docker Compose remains the development stack | Keep live until the final defense (`docs/cloud` operating schedule) |
| 8-bin test fixture uses the inference stub | Local `MODEL_BACKEND=stub` results are demonstration placeholders (marked on the result page and in CSV/JSON exports); `MODEL_BACKEND=surrogate` runs the trained 52-bin surrogate (`surrogate-maf5-0.1.0`, active on Azure) | Use `MODEL_BACKEND=surrogate` + `db/scripts/load-abc-model.sh` for scientific retrievals |
| Reports show only the outcome of each calibration report | No coverage figures per parameter yet | Evaluation service |
| Metrics, learning curves, comparison of runs (topic application) | Not available | Evaluation service and the trained model |
| Models and data is read-only; no user administration page | Administrators change the catalog with migrations | Admin endpoints and forms after the evaluation service |
| No account page (UX specification 0.1, Section 11; 0.2, Section 13) | Name and password are changed only through password reset | Account page with `PATCH /identity/users/me` |
| No refresh token | After one hour the user signs in again in the dialog | Refresh tokens in the identity service |
| A batch does not list its spectra one by one | The batch page shows counts; individual results are in My results | `GET /batches/{id}/jobs` |
| Interface in English only | — | i18n library if needed |
| Data models written by hand | A change of the API is not detected by the type check or the web tests (they use a mock of the same shapes); it is caught by the contract test of the API documentation and by `scripts/e2e.sh` | Generate `types.ts` from `docs/api/reference/openapi.yaml` |
| Lighthouse measured on one cloud machine | Numbers on other hardware differ | Run `npm run lighthouse` on the target machine |

## References

- Knowledge base: Frontend criterion and Criteria Template (diploma knowledge base, read 24.11.2026).
- UX specification: [docs/ux/ux-specification.pdf](../ux/ux-specification.pdf).
- Services and contracts: [docs/architecture/README.md](../architecture/README.md), [docs/api](../api).
- React: https://react.dev · Vite: https://vite.dev · React Router: https://reactrouter.com · TanStack Query:
  https://tanstack.com/query · Zustand: https://zustand.docs.pmnd.rs · react-hook-form: https://react-hook-form.com ·
  zod: https://zod.dev · shadcn/ui: https://ui.shadcn.com · Radix: https://www.radix-ui.com · Tailwind CSS:
  https://tailwindcss.com · Vitest: https://vitest.dev · Playwright: https://playwright.dev · axe-core:
  https://github.com/dequelabs/axe-core · Lighthouse: https://developer.chrome.com/docs/lighthouse
- WCAG 2.1: https://www.w3.org/TR/WCAG21/

## Use of AI tools

The author uses Claude (Anthropic) as an assistant for drafting code and documentation, running checks and review;
the author decides the design and reviews every change. See [Use of AI tools](../../README.md#use-of-ai-tools) in the root README.
