# Qualitative Testing Audit: Structured Inspections, Heuristic Evaluation and Cognitive Walkthroughs

This document covers the **qualitative testing** dimension of Criterion 17 (*Qualitative / quantitative testing*):
five retrospective thematic inspection charters (`ET-01`–`ET-05`) anchored to commit-verifiable defect discoveries,
**one live time-boxed exploratory testing session (`ET-06`, 35 minutes on 16 December 2026 against the running Docker
Compose stack)** that uncovered five previously undetected runtime and visual UX defects (`DEF-035`–`DEF-039`),
Nielsen's 10 Usability Heuristics evaluation backed by rendered UI evidence, three step-by-step cognitive walkthroughs,
and a qualitative accuracy audit of live AI Assistant transcripts.

> **Honest scope disclosure (NFR-6 & exploratory sessions):**
> 1. This audit was done without volunteers. The light usability test of 26 December (three first-time users)
>    is reported separately ([findings](../ux/research/findings.md)). BA NFR-6: not verified by the rule fixed before the test (2 valid attempts of the 3 needed: `0:28`, `1:49`); counted by the BA sentence alone, all three are within 3 min (`2:31` with a failure of the site reported by P1); this second reading was added after the result was known.
> 2. Charters `ET-01`–`ET-05` are **retrospective structured thematic audits** compiled from real defect investigations
>    across Cycles 1–5 (matching the exact discovery phases and commit hashes in
>    [`evidence/defects-and-cycles.json`](evidence/defects-and-cycles.json) and [`test-report.md`](test-report.md)).
>    **`ET-06`** is a **live time-boxed exploratory session** executed by the author on **16 December 2026 (`17:02–17:37 UTC+4`)**
>    with genuine minute-by-minute timestamps and five newly logged open defects (`DEF-035`–`DEF-039`).

---

## 1. Exploratory Testing Charters (`ET-01` – `ET-06`)

Five retrospective thematic audits (`ET-01`–`ET-05`) plus one live time-boxed exploratory session (`ET-06`) were conducted
against the built platform and recorded live artefacts. Every defect listed below matches its exact `discoveryPhase` and
status in `test-report.md`.

### ET-01 — Researcher UC-1 Upload, Validation & Failure Recovery
- **Charter:** Inspect `/retrieve`, `/batches/new`, and `/results/:id` with malformed CSVs, duplicate uploads, mid-run failures, mobile layout loading, and session expiry to uncover data loss or confusing recovery paths.
- **Scope / Environment:** Built React SPA + local Docker Compose / mocked API (Desktop Chrome 1440×900 & Pixel 7) + Lighthouse 12.2 mobile audit.
- **Dates & Discovery Sources:** 24–27 Nov 2026 (re-verified 15 Dec 2026).
- **Documented Findings:**
  - *Pre-upload validation & session expiry:* Verified instant client-side schema rejection (wrong bin count, missing column, out-of-range depth, UTF-8 BOM) with zero wasted uploads, and confirmed expired-session sign-in dialog (`S1-E2`) preserves chosen file and model.
  - *Retry HTTP 409 defect (`DEF-003`, `Code Review`, commit `5acc4b5`):* Identified that retrying after a failed retrieval re-uploaded the identical CSV checksum and failed with HTTP `409 Conflict`; fixed via idempotent `POST /jobs` re-queue semantics.
  - *Mobile layout shift (`DEF-005`, `Live API/Runtime` Lighthouse audit 27 Nov, commit `fde30cb`):* Mobile Result page exhibited Cumulative Layout Shift `CLS = 0.165` when the header swapped from UUID to spectrum filename after metadata loaded; fixed to `CLS = 0.000` (`docs/frontend/lighthouse/summary.md`).
- **Outcome:** Both defects fixed and locked with permanent regressions in `web/e2e/retrieval.spec.ts` and `docs/frontend/lighthouse/summary.md`.

### ET-02 — Curator UC-2 Registry Filtering, Privacy & Restricted-Licence Export
- **Charter:** Audit `/registry` search, cross-user tab switching, public result serialisation, and mixed-licence exports (`CC BY 4.0` + `CC BY-NC 4.0`) for privacy leaks or misleading export behaviour.
- **Scope / Environment:** Built React SPA + real NestJS services + Playwright Chromium.
- **Dates & Discovery Sources:** 24–28 Nov 2026 (re-verified 15 Dec 2026).
- **Documented Findings:**
  - *Cross-user cache leak (`DEF-001`, Critical, `Code Review`, commit `fde30cb`):* TanStack Query cache persisted after sign-out, allowing a subsequent user on the same tab to see the prior user's cached name and private results.
  - *Public PII exposure (`DEF-002`, Critical, `Code Review`, commit `5acc4b5`):* `GET /api/registry/public/results/:publicId` serialised `provenance.agentUserId`.
  - *Private-ID enumeration (`DEF-004`, High, `Code Review`, commit `5acc4b5`):* `POST /exports` returned `403` naming private result IDs while unknown IDs returned `404`; unified to `404` parity.
  - *Empty filter UX (`S2-A1`):* Verified typographic minus (`−3.5`), `min > max` guard, and empty-state repetition of active filters with **Clear filters**.
- **Outcome:** Fixed `DEF-001`, `DEF-002`, `DEF-004`; permanent regressions added in `web/e2e/registry.spec.ts` and `services/registry/src/registry.service.test.ts`.

### ET-03 — Adaptive UI, Extreme Viewports & Accessibility Inspection
- **Charter:** Visually and programmatically inspect all 16 pages across extreme screen classes (200×240 watch, 320 px reflow, 720×450 200 % zoom, QHD 2560×1440, 4K 3840×2160, ultrawide 3440×1440) at 100 % and 125 % text scale, plus keyboard-only navigation.
- **Scope / Environment:** Built React SPA + `web/scripts/adaptive-audit.mjs` + `@axe-core/playwright` + Lighthouse 12.2.
- **Dates & Discovery Sources:** 26–30 Nov 2026 (extended to `/assistant` on 15 Dec 2026).
- **Documented Findings:**
  - *Watch overflow (`DEF-008`, Medium, `Unit/Local` audit 30 Nov, commit `06671bc`):* Unbreakable `exo.test.result-0001` ID and 18 rem skeleton width pushed `/registry` to 214 px on the 200 px watch viewport.
  - *Pointer/foldable CSS precedence (`DEF-010`, Medium, `Code Review` 26 Nov, commit `d1642e1`):* Tailwind merge left 44 px `min-h-touch` active on desktop mouse buttons and foldable rule overrode keyboard state.
  - *Accessibility & `/assistant` E2E gap (`DEF-034`, Medium, `Unit/Local` 15 Dec):* Extended `web/e2e/accessibility.spec.ts` to cover `/assistant` and wired Playwright into CI `web` job.
  - *Verified limitation:* Foldable Viewport Segments and physical mobile on-screen keyboards are simulated in Chromium only, not tested on physical hardware.
- **Outcome:** Fixed `DEF-008`, `DEF-010`, `DEF-034`; `0` axe-core violations across 64 checks (`16 pages × 2 themes × 2 viewports`); 61 real screenshots archived in [`docs/adaptive/screens/`](../adaptive/screens/).

### ET-04 — Cross-Platform Developer & Operator Ergonomics (Windows + Space in Path)
- **Charter:** Audit verification, coverage, container build, and Azure deployment scripts under the real Windows workspace path containing a space (`DIPLOMA PROJECT`) to expose POSIX assumptions and fail-open errors.
- **Scope / Environment:** Windows 11, PowerShell 5.1 + Git Bash, Node 24, Python 3.12/3.13, Docker Desktop.
- **Dates & Discovery Sources:** 8–15 Dec 2026 (multiple milestone executions across Cycles 3–5).
- **Documented Findings:**
  - *Coverage path mismatch (`DEF-020`, `Cross-OS/Windows` 8 Dec, commit `1394502`):* Windows backslashes in LCOV paths broke `services/scripts/coverage.mjs` filters.
  - *Fail-open cryptographic verifier (`DEF-021`, Critical, `Cross-OS/Windows` 11 Dec, commit `f87ae33`):* Running `integrity/verify/verify.mjs` from a path with a space silently exited `0` without verifying signatures.
  - *Allow-list `.dockerignore` omission (`DEF-026`, High, `Cross-OS/Windows` 14 Dec, commit `545a38c`):* `docker compose build` failed because `artifact_store.py` was missing from `.dockerignore`.
  - *Git Bash `az` path conversion (`DEF-027`, Medium, `Cross-OS/Windows` 12 Dec, commit `59722fa`) & Windows symlink privilege crash (`DEF-032`, Low, `Cross-OS/Windows` 15 Dec):* Fixed via `cygpath -w` wrapper and `OSError` skip on non-elevated Windows (runs unconditionally on Linux CI).
- **Outcome:** All six cross-OS defects (`DEF-020`, `DEF-021`, `DEF-025`, `DEF-026`, `DEF-027`, `DEF-032`) resolved with permanent path-with-space and `.dockerignore` static regressions.

### ET-05 — AI Assistant Live Gemini Transcript & Grounding Quality Audit
- **Charter:** Inspect every live Gemini API dialog turn (`docs/ai-assistant/evidence/dialogs-gemini-2026-12-15.md`) word-for-word to assess scientific correctness, bilingual RU/EN handling, citation parsing, and graceful degradation beyond automated pipeline assertions.
- **Scope / Environment:** `services/assistant` against live Gemini API (`gemini-3-flash-preview` → fallback `gemini-3.1-flash-lite`), 75-document corpus (1,910 passages, about 532 pages including 7 CC BY papers; refreshed to 76 documents / ~578 pages after S7).
- **Date & Discovery Source:** 15 Dec 2026 (direct human review of `dialogs-gemini-2026-12-15.md` & `loadtest-gemini.md`).
- **Documented Findings:**
  - *Hidden thinking truncation (`DEF-029`, High, `Live API/Runtime`, commit `97235b1`):* Initial live run with `MAX_OUTPUT_TOKENS = 320/640` met only `7/15` expectations because most answers stopped mid-sentence as Gemini 3 hidden thinking consumed `305/320` tokens. Raising the ceiling to `2048` eliminated all cut-offs (`0` truncated turns in post-patch-4 run).
  - *Scientific polarity inversion hidden behind `Expectation: met` (`DEF-031`, Medium, `Live API/Runtime`, Open):* In **D05**, the tool returned `inDistribution: true`, `reliabilityScore: 8.68`, `reliabilityThreshold: 11.65`, yet fallback model `gemini-3.1-flash-lite` claimed `8.68 < 11.65` meant *out of distribution* — even though the automated pipeline check reported `Expectation: met`.
  - *Retrieval miss & grouped-citation regex (`DEF-031`, Open):* In **D02** (Russian OOD threshold question), retrieval missed `model-card.md` and the model falsely stated no fixed threshold exists; in **D09**, the model answered accurately (`3529` / `73,808` spectra) using grouped citations `[S1, S2, S3]` / `[S1, S2, S5]`, which single-label regex `_CITATION` ignored, emitting a false uncited warning. Additionally, 12-user concurrent burst p95 reached `13.03 s > 10 s` under free-tier RPM caps.
- **Outcome:** Fixed `DEF-029`; honestly disclosed `DEF-031` across `docs/ai-assistant/README.md` and this audit. Demonstrated why qualitative human transcript inspection is essential alongside automated pipeline checks. Follow-up of 25 Dec 2026: grouped citations are parsed and tool results carry parameter names; the re-run (`docs/ai-assistant/evidence/dialogs-gemini.md`) met 15/15 and no factual error was found in it; the latency limit is still not met.

### ET-06 — Live Time-Boxed End-to-End UI & Assistant Exploratory Session (Author, 16 Dec 2026)
- **Charter:** Perform an unscripted live walkthrough across researcher (UC-1), curator (UC-2), AI Assistant (`/assistant`), display controls, and public pages on the live Docker Compose stack to catch visual glitches, interaction friction, and live runtime errors missed by mocked automated suites.
- **Scope / Environment:** Live local Docker Compose stack (`web` on `http://localhost:8082`, `gateway` on `http://localhost:8080`, PostgreSQL 16 + RabbitMQ + Redis + FastAPI `inference` + `assistant`), desktop browser on Windows 11.
- **Session Window (real wall-clock timestamps):** **16 December 2026, `17:02–17:37 UTC+4` (35 minutes, time-boxed)**.
- **Timestamped Findings Log:**
  - **`17:02` (Sign-in / Register layout — `DEF-036`, Low, Open):** The `/sign-in` and `/register` views exceed the desktop browser tab height and force vertical scrolling; an authentication screen should fit comfortably within a single viewport height without scrolling.
  - **`17:12` (UC-1 Retrieval Result readability — UX observation):** The retrieved parameter table reads clearly overall; however, column headers `Median`, `68% interval`, and `95% interval` have no `?` info tooltip explaining statistical credible intervals for non-specialist readers (acceptable for domain astrophysicists, recommended as a minor onboarding improvement).
  - **`17:17` (Curator `/registry` filters, table, navigation & sidebar — `DEF-037`, Low, Open):**
    1. Across the entire application, native `<select>` dropdown arrows sit flush against the right input border with minimal padding (`web/src/components/ui/field.tsx:48` uses native `<select>` with `pr-8` rather than a custom-positioned icon), contrasting visibly with the search input's properly inset magnifying-glass icon (`right-3`).
    2. The registry table provides no column sorting controls.
    3. Opening a result detail from `/registry` offers no filter-preserving **Back** button — returning via breadcrumbs resets active filter state.
    4. The desktop sidebar cannot be collapsed or resized.
  - **`17:20` (Curator Export modal clarity — UX observation):** Selecting result `a0ef2589` displayed `Atmospheric Big Challenge (ABC) database · CC-BY-4.0 Included`. Because `CC BY 4.0` permits export, no warning banner rendered — leaving it unclear at a glance whether a restricted-licence check is active when all selected rows are permitted (an explicit positive confirmation note such as `"All selected results are cleared for export"` would improve confidence).
  - **`17:22` (AI Assistant composer alignment — `DEF-038`, Low, Open):** On `/assistant`, the question input and **Send** button do not sit on the same baseline — the button drops lower than the textarea (`web/src/pages/assistant.tsx:187-226`: `flex items-end` aligns the button with the `0 / 4000` counter below the textarea instead of the textarea itself).
  - **`17:27` (AI Assistant live chat failure — `DEF-035`, High, Open):** Both clicking a built-in example prompt and submitting a typed question failed on the live Docker Compose stack with **`The question was not answered — The answer could not be completed.`** (originating from the catch-all `except Exception` SSE handler in `services/assistant/api.py:296-298`). As a direct consequence, live SSE streaming and the collapsible `Sources (n)` disclosure could not be verified visually in this session.
  - **`17:29` (AI Assistant "Add document" dialog — `DEF-039`, Low, Open):** In `web/src/features/assistant/upload-dialog.tsx:59-81`, the file upload control passes `type="file"` into the styled text `<Input>`, rendering the unstyled native browser file button inside the custom border; the **Licence** field is free text rather than a controlled `<select>` / combobox of accepted open licences (`CC BY 4.0`, `MIT`, etc.).
  - **`17:32` (AI Assistant conversation naming — UX observation):** Conversations always appear as hardcoded `"New conversation"` with no inline rename control.
- **Outcome:** Five real, previously undetected defects (`DEF-035` High; `DEF-036`, `DEF-037`, `DEF-038`, `DEF-039` Low) plus four UX enhancement items were logged openly in `test-report.md` and `defects-and-cycles.json`. Crucially, **all 103 Vitest tests, 106 Playwright E2E checks (mocked `/api/*`), 64 `axe-core` WCAG checks, and 140 assistant unit tests passed** while missing every one of these live runtime and visual alignment issues — providing direct empirical proof of the necessity of live qualitative exploratory testing alongside automation.
- **Resolution follow-up (29 Dec 2026):** All five `ET-06` defects were reproduced, fixed, and covered by regression tests:
  - `DEF-035` (High): root cause reproduced empirically — restarting `services/assistant` on a persisted `DATA_DIR` with `LocalEmbedder` took the unchanged Qdrant fast-path in `KnowledgeBase.load_corpus` without calling `LocalEmbedder.fit()`, raising `RuntimeError('the embedder is not fitted')` on the first search (`api.py:298`); fixed in `services/assistant/retrieval.py` (plus mid-stream `LlmError` handling in `orchestrator.py`) with 2 regression tests in `services/assistant/tests/test_api.py`.
  - `DEF-036`–`DEF-039` (Low): fixed desktop `/sign-in` & `/register` viewport height (`auth-layout.tsx`, `register.tsx`), inset `<Select>` chevron (`field.tsx`), `/registry` URL-synced filters, column sorting & filter-preserving **Back to registry** (`registry.tsx`, `result-detail.tsx`; desktop sidebar kept fixed per UX spec Section 4), `/assistant` Send button baseline alignment (`assistant.tsx`), and styled file picker + controlled open-licence `<Select>` (`upload-dialog.tsx`), each with automated regression tests.

---

## 2. Heuristic Evaluation (Nielsen's 10 Usability Heuristics)

Severity scale (Nielsen 1994): **0** = No usability problem · **1** = Cosmetic · **2** = Minor · **3** = Major · **4** = Usability catastrophe.

| # | Heuristic | Observation in Exo Retrieval Platform | Supporting Evidence | Severity | Status / Recommendation |
|---|---|---|---|---:|---|
| **H1** | Visibility of system status | Stepper (`Upload → Validate → Retrieve → Result`), batch progress bar, assistant SSE status line (`searching → calling tools → writing`), live `/analytics` SSE dashboard (Criterion 9), skeleton loaders and `"Placeholder values"` banner when running stub backend. | [`desktop-space-retrieve.jpg`](../adaptive/screens/desktop-space-retrieve.jpg), `web/src/pages/assistant.tsx`, `e2e/retrieval.spec.ts` | **0** | Good. Live `/analytics` SSE pipeline added for Criterion 9; individual job status on `/retrieve` and `/batches` still polls at 1.5 s. |
| **H2** | Match between system and the real world | Uses domain units (`µm`, `K`, `log10 mixing ratio`), `"a to b"` interval notation (avoids ambiguous `−` dash between negative log abundances), W3C PROV labels, and plain-language OOD recommendation for nested sampling. | [`desktop-science-result.jpg`](../adaptive/screens/desktop-science-result.jpg), [`ux-specification.pdf`](../ux/ux-specification.pdf) §9 | **1** | Cosmetic gap: `/reports` currently shows calibration pass/fail outcome only without per-parameter coverage plots in the main SPA (available in standalone `ml/scripts/demo_app.py`). |
| **H3** | User control and freedom | Share and Export actions open explicit confirmation modals with Cancel; Assistant has **Stop** streaming cancel, **New conversation**, per-session delete, and GDPR **Delete all my assistant data**; expired session overlay restores workflow without losing file. | `e2e/retrieval.spec.ts` (S1-E2), `e2e/assistant.spec.ts`, `settings-dialog.tsx`, `ET-06` (`17:17`, `17:32`) | **2** *(DEF-037 resolved 29 Dec)* | Filter-preserving Back button from `/results/:id` to `/registry` added on 29 Dec (`8fb95e1`, `DEF-037`); desktop sidebar stays fixed per UX spec §4; remaining minor gaps: no conversation rename on `/assistant` and no dedicated Account page outside password-reset email (`docs/frontend/README.md`). |
| **H4** | Consistency and standards | Single design token set (`docs/ux/design-tokens.json`) powering Space (dark) and Science (light) themes; living `/design-system` page; unified `ErrorBody` `{statusCode, error, message, correlationId}` across all 6 services + gateway + assistant. | [`ds-space-desktop-full.jpg`](../adaptive/screens/ds-space-desktop-full.jpg), [`ds-science-desktop-full.jpg`](../adaptive/screens/ds-science-desktop-full.jpg), `ET-06` (`17:17`, `17:22`, `17:29`) | **2** *(16 Dec; resolved 29 Dec)* | Contrast tokens (16/16) and OpenAPI contracts (103/103) pass; the three visual consistency defects found in `ET-06` (`DEF-037` flush `<Select>` arrows, `DEF-038` Assistant Send alignment, `DEF-039` unstyled `type="file"` inside `<Input>`) were fixed on 29 Dec (`8fb95e1`). |
| **H5** | Error prevention | Client-side CSV validator blocks bad files before upload; **Run retrieval** stays disabled until valid; usable model dropdown lists only active calibrated stage-2 models; batch Web Worker filters out invalid files automatically. | `spectrum-csv.ts`, `e2e/retrieval.spec.ts` (A1 & Batches) | **0** | Strong prevention; backend enforces identical rules for direct API callers. |
| **H6** | Recognition rather than recall | Example spectrum file download on `/retrieve`; 3 clickable example prompts on `/assistant`; collapsible `Sources (n)` with titles, sections and licences; empty registry repeats active filters with **Clear filters**. | `e2e/registry.spec.ts` (S2-A1), `e2e/assistant.spec.ts`, [`desktop-space-registry.jpg`](../adaptive/screens/desktop-space-registry.jpg) | **1** | Minor: batch detail page shows aggregate job counts rather than clickable per-spectrum rows (`GET /batches/{id}/jobs` planned). |
| **H7** | Flexibility and efficiency of use | Batch upload up to 1,000 CSVs in Web Worker; keyboard skip link + `Enter` submit in Assistant; persistent theme & text-size display settings (100/112.5/125 %) applied pre-first-paint; single-click Copy JSON & Download CSV. | [`desktop-display-settings.jpg`](../adaptive/screens/desktop-display-settings.jpg), `e2e/adaptive.spec.ts`, `e2e/accessibility.spec.ts`, `ET-06` (`17:17`) | **2** *(DEF-037 resolved 29 Dec)* | `/registry` column sorting added on 29 Dec (`8fb95e1`, `DEF-037`); desktop sidebar stays fixed per UX spec §4; display settings are stored per browser (`localStorage`), not synced to user account. |
| **H8** | Aesthetic and minimalist design | Clean hierarchy putting reliability flag directly below page title; mobile result page uses 3 tabs (`Parameters / Spectrum / Provenance`) to prevent vertical overload; Lighthouse Performance 100 desktop / 95–100 mobile, Accessibility 100. | [`phone-science-result.jpg`](../adaptive/screens/phone-science-result.jpg), [`lighthouse/summary.md`](../frontend/lighthouse/summary.md), `ET-06` (`17:02`, `17:22`) | **1** *(16 Dec; resolved 29 Dec)* | Verified after fixing mobile CLS `0.165 → 0.000` (`DEF-005`), watch overflow (`DEF-008`), desktop `/sign-in` & `/register` viewport fit (`DEF-036`), and Send button alignment (`DEF-038`). |
| **H9** | Help users recognise, diagnose and recover from errors | Actionable validation messages (`"This file has 6 wavelength bins. The model needs 8 bins..."`), Retry button keeping uploaded file/model on 503/job failure, 429 countdown (`"Try again in 9 s"`), correlation ID logged in console. | `docs/frontend/README.md` (Error handling), `e2e/retrieval.spec.ts`, `e2e/assistant.spec.ts`, `ET-06` (`17:27`) | **3** *(16 Dec; resolved 29 Dec)* | **Major live defect (`DEF-035`, `ET-06` 17:27):** `/assistant` live Docker Compose SSE stream returned generic `"The question was not answered — The answer could not be completed."` (`api.py:298`) — fixed on 29 Dec (`6c4ed47`) with restart `LocalEmbedder` refit & regression tests. **Minor AI defect (`DEF-031`):** grouped citations fixed (`83b8007` + `rich-text.tsx`) and 25 Dec re-run passed `15/15`; free-tier concurrent latency (`13.03 s > 10 s`) remains open. |
| **H10** | Help and documentation | Inline descriptions under page headers, `/design-system`, OpenAPI Redoc site (`docs/api/reference/index.html`), Getting Started & Tutorial guides, and built-in RAG AI Assistant answering questions about methods and runs. | [`docs/index.html`](../index.html), [`docs/ai-assistant/README.md`](../ai-assistant/README.md) | **0** | Public GitHub Pages documentation site verified live on 27 Nov 2026 (`2d1a17d`). |

---

## 3. Cognitive Walkthroughs

Each step is evaluated against the four Wharton et al. (1994) cognitive walkthrough questions:
**(Q1)** Will the user try to achieve the right effect? · **(Q2)** Will the user notice the correct control? ·
**(Q3)** Will the user associate the control with the desired effect? · **(Q4)** If performed, will the user see progress?

### CW-01 — Researcher Persona (Tom Novak): Retrieve & Interpret an Atmospheric Spectrum (UC-1)

| Step | User Action | Q1 | Q2 | Q3 | Q4 | Observations & Evidence |
|---|---|---|---|---|---|---|
| 1 | Sign in on `/sign-in` | Yes | Yes | Yes | Yes | Redirects straight to `/results` (`My results`). Failed login keeps email, clears password and shows reset link (`sign-in.test.tsx`). |
| 2 | Navigate to **New retrieval** | Yes | Yes | Yes | Yes | Always visible in left sidebar (desktop) or bottom tab bar (phone/tablet, [`phone-science-retrieve.jpg`](../adaptive/screens/phone-science-retrieve.jpg)). |
| 3 | Drop or select transit spectrum CSV | Yes | Yes | Yes | Yes | Dropzone supports drag-and-drop plus keyboard-accessible `choose a file` button and sample file link. Instant validation prints bin count or exact row error. |
| 4 | Click **Run retrieval** | Yes | Yes | Yes | Yes | Disabled until file passes validation; stepper progresses `Upload → Validate → Retrieve → Result` and redirects to `/results/:id`. |
| 5 | Inspect parameters, OOD flag & provenance | Yes | Yes | Yes | Yes | Reliability badge (score + threshold + NS recommendation if flagged) appears directly below title; 68 %/95 % interval bars + SVG spectrum plot + W3C PROV panel visible. |
| 6 | Share result with registry | Yes | Yes | Yes | Yes | Confirmation dialog warns `"A shared result cannot be changed or deleted"` before freezing record. |

### CW-02 — Archive Curator Persona (Dr Anna Weber): Filter & Export Shared Results (UC-2)

| Step | User Action | Q1 | Q2 | Q3 | Q4 | Observations & Evidence |
|---|---|---|---|---|---|---|
| 1 | Sign in as curator | Yes | Yes | Yes | Yes | Opens directly on `/registry`; researcher-only sections (`New retrieval`, `Batches`) are absent from navigation (`e2e/registry.spec.ts`). |
| 2 | Filter by model version, reliability & range | Yes | Yes | Yes | Yes | Filter bar provides ID/checksum search, model select, reliability toggle, parameter + min/max inputs; empty search repeats active filters with **Clear filters**. |
| 3 | Select rows & click **Export selected** | Yes | Yes | Yes | Yes | Live counter (`2 selected`) enables export button and opens Export dialog listing dataset licences for every selected result. |
| 4 | Handle blocked restricted-licence item (UC-2 A1) | Yes | Yes | Yes | Yes | Alert clearly explains `"1 of 2 results cannot be exported"` with `Not allowed` row badge; primary button updates dynamically to `Export 1 result`. |
| 5 | Download CSV and JSON provenance bundle | Yes | Yes | Yes | Yes | Downloads both files and displays toast `"CSV and JSON files downloaded"`; failed download keeps dialog open with Retry (`export-dialog.test.tsx`). |

### CW-03 — Researcher/Curator: Query the AI Assistant About Methods & Runs

| Step | User Action | Q1 | Q2 | Q3 | Q4 | Observations & Evidence |
|---|---|---|---|---|---|---|
| 1 | Open **Assistant** from navigation | Yes | Yes | Yes | Yes | Introductory panel explains read-only scope and offers 3 clickable example questions (`assistant.tsx`). |
| 2 | Ask a question & watch streaming status | Yes | Yes | Yes | Yes | Status line updates through retrieval/tool/writing stages; **Stop** cancels in-flight SSE stream cleanly. |
| 3 | Verify citations & licence attribution | Yes | Partial | Yes | Yes | Inline `[S1]` superscripts render in text (grouped `[S1, S2]` brackets fixed in backend `83b8007` and frontend `rich-text.tsx`); full titles & licences sit inside a collapsed `<details>` (`Sources (n)`) — clicking expands them cleanly (verified in `e2e/assistant.spec.ts`), though a first-time user might overlook the collapsed disclosure until noticing `[S1]`. **Residual live risk:** under free-tier throttling (`DEF-031`), a small fallback model has less margin on numeric comparisons (mitigated by explicit OOD polarity text in `83b8007`, verified `15/15` on 25 Dec). |
| 4 | Review privacy & adjust preferences | Yes | Yes | Yes | Yes | **Settings** dialog explicitly states questions and required job data are sent to Google's Gemini API, lists remembered notes, and offers full data deletion (`DELETE /v1/profile`). |

---

## 4. Summary of Qualitative Findings & Priority Recommendations

1. **Completed high-impact fixes from qualitative checks:** eliminated cross-user query-cache leak (`DEF-001`), stripped `agentUserId` from public responses (`DEF-002`), fixed mobile Result page CLS `0.165 → 0.000` (`DEF-005`), eliminated watch-screen overflow (`DEF-008`), added `Sources (n)` click-through E2E & axe-core checks for `/assistant` (`DEF-034`), resolved grouped `[S1, S2]` citations in backend (`83b8007`) and frontend (`rich-text.tsx`), added explicit parameter names and OOD polarity text to tool outputs (`83b8007`, 25 Dec re-run `15/15` with no factual errors in D02/D05), and fixed all five live `ET-06` defects (`DEF-035` High restart `LocalEmbedder` crash, `DEF-036` desktop auth viewport fit, `DEF-037` inset `<Select>` + `/registry` sorting & filter-preserving Back, `DEF-038` `/assistant` Send button alignment, `DEF-039` styled file picker & controlled licence selector) on 29 December 2026.
2. **Remaining qualitative improvements & follow-ups:**
   - **NFR-6:** light usability test held on 26 December, not verified by the rule fixed before the test (2 valid attempts of the 3 needed: `0:28`, `1:49`); counted by the BA sentence alone, all three are within 3 min (`2:31` with a failure of the site reported by P1); this second reading was added after the result was known ([findings](../ux/research/findings.md)); one more first-time user is needed.
   - Re-evaluate concurrent live AI assistant latency under higher-tier API quotas if the 10 s p95 concurrent limit (`DEF-031`, `13.03 s` on free-tier `MODEL_RPM = 10`) is required under load.
   - Consider expanding `Sources (n)` by default on desktop viewports, adding inline conversation renaming, optional `?` tooltips for statistical interval headers, and an explicit positive confirmation note in `ExportDialog` when all selected licences permit export.
   - Test on real mobile hardware (Android/iOS on-screen keyboard) and Safari/Firefox alongside Chromium.
