# User research and usability test (criterion Refined UX)

**Status on 31 December 2026: the [light version](light-version.md) was held with three participants on 26 December; results in [findings.md](findings.md).
BA NFR-6: not verified by the rule fixed before the test (2 valid attempts of the 3 needed: 0:28, 1:49); counted by the BA sentence alone, all three are within 3 min (2:31 with a failure of the site reported by P1); this second reading was added after the result was known.** This folder holds the kit (plan, scripts, forms), the data tables under the codes P1–P3 and the findings. The full session was not held, because the invited people declined it.

Why: the UX specification v0.1 ([PDF](../ux-specification-v0.1.pdf), Sections 2 and 11) calls its personas
hypothetical and plans a usability test; the expert review of the criterion named the same two gaps (no primary user research,
no test). BA requirement NFR-6 sets the measurable target: at least three volunteers who have not used the platform each complete
use case UC-1 in at most 3 minutes without help.

## Files

| File | For whom | What it is |
|---|---|---|
| [research-plan.md](research-plan.md) | author, reviewers | Goals, questions, methods, sample and profiles P1–P3, ethics, analysis, limits |
| [light-version.md](light-version.md) | author, participant | Test of 5–10 minutes without a call: consent message, two tasks, four questions, time from the log |
| [interview-guide.md](interview-guide.md) | author | 10–15 minute interview about the current work, English and Russian |
| [usability-test-plan.md](usability-test-plan.md) | author, reviewers | Hypotheses, tasks T0–T4, success criteria, time limits, rules for help and errors, metrics |
| [participant-tasks.md](participant-tasks.md) | participant | Task cards, English and Russian |
| [consent-form-en.md](consent-form-en.md), [consent-form-ru.md](consent-form-ru.md) | participant | Informed consent, signed before the session |
| [sus-questionnaire.md](sus-questionnaire.md) | participant | System Usability Scale, English and Russian |
| [observer-sheet.md](observer-sheet.md) | author | One copy per participant: times, errors, answers, quotes |
| [materials/](materials) | participant | Three spectrum files for the tasks and the script that makes them |
| [findings.md](findings.md) | everybody | Results of 26 December: tasks, hypotheses, problems, changes, limits |
| [results/](results) | analysis | Tables `tasks.csv`, `problems.csv`, `statements.csv`, and `sus.csv` (empty: no SUS in the light version); columns explained in [usability-test-plan.md](usability-test-plan.md#7-data-tables) |

Summary of the filled tables: `node scripts/ux-summary.mjs`; times of the light version: `bash infra/scripts/ux-times.sh [hours]` (default 24 hours; both from the repository root).

## Order of one full session (45–60 minutes, online, the participant shares the screen)

1. Signed consent form received → 2. interview (10–15 min) → 3. tasks T0–T4 (20–30 min) → 4. SUS (3 min) → 5. closing
questions (up to 10 min).

## Technical check of the tasks (not a participant)

On 25 December 2026 the tasks were run once by a script (Playwright, Chromium, 1366 × 768) on a local stack at commit `965624e`
with the trained model `surrogate-maf5-0.1.0` and 50 shared results of held-out ABC spectra, chosen so that they include those needed for T4. All tasks can be completed.

| Step | Observed |
|---|---|
| T1a, T1b, `planet_a.csv` | accepted; flag In distribution; temperature 685 K, 95% interval 596 to 793 K; 1.7 s from Run retrieval to the result page |
| T2, `planet_b.csv` | rejected: "The column depth_err is missing. The file needs wavelength_um, depth, depth_err."; Run retrieval disabled |
| T2, `planet_c.csv` | accepted; flag Unusual input (distance score 16.53, threshold 11.7); temperature 936 K, 95% interval 550 to 1722 K |
| T3 | dialog says "A shared result cannot be changed or deleted."; after the confirmation the result is Shared |
| T4, filter In distribution, 1810 to 1830 K | 5 results (7 without the reliability filter); the CSV file holds 5 results × 6 parameters = 30 rows |

The number in T4 depends on what the registry holds; on the deployed platform the author reads it in a dry run before the first
session. These values say that the tasks work; they say nothing about usability.

## UX specification

Version 0.2 ([ux-specification.pdf](../ux-specification.pdf)) is built from [../spec/](../spec) (HTML, Graphviz, screenshots of the running application) and includes these results. No editable source of
version 0.1 existed; its PDF is kept as [ux-specification-v0.1.pdf](../ux-specification-v0.1.pdf).

## Attribution

The spectrum files are derived from the Atmospheric Big Challenge (ABC) database: Q. Changeat and K. H. Yip, RAS Techniques and
Instruments 2(1), 45–61 (2023), doi:10.1093/rasti/rzad001; data: Zenodo record 6770103, doi:10.5281/zenodo.6770103, CC BY 4.0.
Changes: one column removed (`planet_b.csv`); error bars multiplied by three and noise added (`planet_c.csv`).
The SUS questionnaire is by John Brooke (see its file).

The kit was drafted with Claude (Anthropic) for the author, who reviews it and holds the sessions himself. The findings were drafted with Claude from the answers and the log times.
