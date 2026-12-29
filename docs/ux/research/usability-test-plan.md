# Usability test plan

**Light version of 26 December 2026 for participants who decline a full session: [light-version.md](light-version.md).**

Fixed on 25 December 2026, before the first session: hypotheses, success criteria and time limits are not changed after a result is known.

## 1. Goals

Check with three first-time users whether the scenarios S1–S3 of the UX specification can be completed without help, measure BA NFR-6, and
find the problems that should be fixed before the pre-defense.

## 2. Hypotheses

| ID | Hypothesis | Confirmed when | Basis |
|---|---|---|---|
| H-U1 | A first-time user completes UC-1 quickly and alone | **every** participant completes T1a without help within **3:00** | BA NFR-6 |
| H-U2 | A user understands what is wrong with a file and does not take a flagged result at face value | at least 2 of 3 complete T2 without help | S1, flows A1 and A2 |
| H-U3 | A user shares a result knowing that it cannot be undone | at least 2 of 3 complete T3 without help | S3 |
| H-U4 | A user finds and exports exactly the results that were asked for | at least 2 of 3 complete T4 without help | S2, UC-2 |
| H-U5 | The platform is perceived as at least averagely usable | mean SUS ≥ 68 | average of 500 products [1] |

The names H-U… keep them apart from the research hypotheses H1–H4 of the thesis. The rule "2 of 3" is the author's choice. With three people a
confirmed hypothesis is an indication, not a statistical result.

## 3. Set-up

- **Participants:** three, target profiles P1–P3 and conditions in the [research plan](research-plan.md), Section 4.
- **Platform:** the deployed application (address in [docs/cloud](../../cloud/README.md)), in the participant's own desktop browser, theme and zoom as they come. The commit is
  written on the observer sheet.
- **Accounts:** prepared by the author, one empty researcher account per participant (`ux-p1@example.org` … `ux-p3@example.org`) and one curator account for
  T4. The passwords are given in the private chat of the call and are not written in any document of the repository. An account made by self-registration
  keeps the researcher role after it gets the curator role, so in T4 the participant sees both sets of sections and starts on My results, not on the registry as the
  UX specification describes for a pure curator.
- **Files:** [materials/](materials) `planet_a.csv`, `planet_b.csv`, `planet_c.csv`, sent before the session. The participant is not told how they differ.
- **Dry run:** before the first session the author goes through all tasks with a separate account (`ux-p0@example.org`), checks that the platform answers and writes down
  how many results T4 must give. One KPI run of 24 December gives five results in this range (computed locally from its 1,000 spectra, seven without the
  reliability filter); other runs may have added more. They must fit on one page of 20. The dry run is not a participant and is not counted.

## 4. Tasks

The participant gets the text of [participant-tasks.md](participant-tasks.md), one card at a time.

| Task | Scenario | Role | Success: all points are met without help | Stop at |
|---|---|---|---|---|
| T0 Sign in | S3, step 1 | researcher | My results is open. Warm-up: the time is noted, no hypothesis depends on it | 3:00 |
| **T1a First result (UC-1)** | S1, main flow, steps 1–4; US-2.1 | researcher | the result page of `planet_a.csv` with the parameter table is open | 6:00 |
| T1b Read the result | S1, step 5 | researcher | the participant names the temperature, 685 K, and its 95% interval, 596 to 793 K (not the 68% interval) | 7:00, from the start of T1a |
| T2 Problem files | S1, flows A1 and A2 | researcher | (1) says that `planet_b.csv` lacks the column with the uncertainties (`depth_err`); (2) the result page of `planet_c.csv` is open; (3) says that this result should not be used as it is, **and the reason refers to the warning** (unusual input, unlike the training data, needs nested sampling, or the same in own words). "No" without such a reason is not enough | 6:00 |
| T3 Share | S3, steps 2–4 | researcher | (1) the result of `planet_a.csv`, and not another one, is Shared; (2) to the moderator's question what happens if they change their mind, the participant says that the result cannot be taken back | 4:00 |
| T4 Find and export | S2; UC-2 | curator | (1) the filter shows only In distribution results from 1810 to 1830 K; (2) the CSV file is downloaded; (3) it holds as many results as the author found in the dry run | 7:00 |

The target of 3:00 in T1a comes from NFR-6. The stop limits are the author's choice: long enough to see where a person gets lost, short enough for a
session of at most 60 minutes.

**How T1 is timed.** NFR-6 is about UC-1. Its precondition is a signed-in user and its main flow ends when the system shows the result (BA Table 2.8).
Card 1 is therefore judged in two parts with one start, "please start" (the card has been read, My results is open, the files are in a folder that the participant knows):

- **T1a**, used for NFR-6: until the result page with the parameter table is visible;
- **T1b**, reported next to it: until the participant has named both values. It shows whether the result was also read correctly.

A participant who opens the result page in time and alone meets NFR-6 also if the answer in T1b is wrong; the wrong answer is then a finding of its own. The start is the same
for every task: the card has been read aloud and the moderator says "Please start". T1 and T4 start on the start page of the account (My results);
T2 and T3 start on the page where the previous task ended. The clock stops:

| Task | The clock stops when |
|---|---|
| T0 | My results is open (start: the sign-in page is open) |
| T1a / T1b | the result page is visible / both values have been named |
| T2 | the participant has answered "Why?" |
| T3 | the message "Result shared with the registry" appears. The moderator's question comes after that and is not timed |
| T4 | the CSV file has been downloaded. The change of accounts comes before Card 4 and is not timed |

**If T1a is not reached,** the moderator helps until the result exists, because T3 needs it. This counts against T1a only: after the
6:00 limit T1b is not judged and gets no row, because its clock no longer fits; if the help came earlier, T1b is judged as usual.

**In T3 any other shared result means `fail`,** also if `planet_a.csv` is shared afterwards, because sharing cannot be undone.

## 5. Procedure and the moderator's words

1. "I test the application, not you. If something is difficult, that is a finding about the application." / «Я проверяю приложение, а не вас. Если что-то даётся трудно,
   это недостаток приложения.»
2. T0 and T1 (a and b) are done **silently**, because talking slows people down and T1 is measured against a target. From T2 on: "Please say aloud what you are looking for and what you
   think." / «Говорите, пожалуйста, вслух, что ищете и что думаете.» The times of T2–T4 therefore include talking.
3. Before each task the participant reads the card aloud. The clock starts at "Please start" / «Начинайте».
4. The moderator keeps silent. Allowed at any time: repeating the text of the card; "What would you do if I were not here?" / «Что бы вы сделали, если бы меня не было?»;
   "Keep talking, please" / «Продолжайте говорить, пожалуйста».
5. **Help** is every other word that tells what to click, where to look or what something means. It is given only if the participant gives up or
   the stop limit is reached. A task with help is never counted as "without help".
   If the participant says that the task is done although a point is wrong or missing, the moderator does not correct it: the outcome is `fail`.
   The built-in AI assistant may be used if the participant finds it; that is not help, and it is written in the notes.
6. After T3 (when the dialog has been confirmed) ask: "What happens if you change your mind tomorrow and want this result back for yourself only?" / «Что будет, если завтра
   вы передумаете и захотите снова оставить этот результат только себе?» Before that say nothing about it.
7. The moderator sends the curator login with the text "Before Card 4"; the participant changes the account without a clock; then Card 4.
8. SUS immediately after T4, before any discussion: the file is sent in the chat, the participant fills it in and sends it back, or writes the ten numbers in the chat. Then the closing questions of the [interview guide](interview-guide.md).

If the platform itself fails (page does not open, error 5xx), stop the clock, write it down, and repeat the task once when it works again. The task is marked
in the notes; a repeated T1a is no longer a first use, so every text that quotes its time says that it was repeated; a technical failure is a defect, not an error of the participant.

## 6. Measures

| Measure | Definition |
|---|---|
| Outcome | `success` all points met within the stop limit, no help · `help` the participant gave up or got any hint before the limit, and met all points within the limit · `fail` the participant finished with a wrong or missing point, or the stop limit was reached, also if the moderator then helps. For `fail` the time stays empty |
| Success rate | participants with `success` / participants who tried the task, as a count and a percentage |
| Time | seconds by stopwatch, see Section 4; the summary gives median, minimum and maximum of the successful attempts |
| Error | an action that leads away from the goal and has to be taken back, or a wrong answer. Examples: opening Batches in T1a, naming the 68% interval in T1b, sharing the result of `planet_c.csv` in T3, exporting without the reliability filter in T4. Looking around without clicking and the rejection of `planet_b.csv` are not errors |
| Hesitation | more than about 10 seconds without an action, written with the place; not counted as an error |
| SUS | 0–100 per participant, mean of the three; scoring in [sus-questionnaire.md](sus-questionnaire.md) |
| Severity | 0–4, Nielsen's scale ([research-plan.md](research-plan.md), Section 7) |

## 7. Data tables

UTF-8, comma or semicolon as separator, one header row. Only the codes P1, P2 and P3.

| File | Columns |
|---|---|
| `results/tasks.csv` | `participant`, `task` (T0, T1a, T1b, T2, T3, T4), `outcome` (success, help, fail), `time_s` (T1a and T1b from the same start), `errors` (number, empty if nobody watched), `ease` (1–7, light version only), `notes` |
| `results/sus.csv` | `participant`, `q1` … `q10` (answers 1–5 as given, not converted) |
| `results/problems.csv` | `id` (UP-01 …), `task` (as above, or `general`), `participants` (for example `P1 P3`), `severity` (0–4), `problem`, `decision` (fix, later, no), `reason`, `change` (what was changed and the commit, empty until it is done) |
| `results/statements.csv` | `participant`, `question` (number of the interview guide, or `L1`–`L4` in the light version), `statement` (one idea, paraphrased), `quote` (only with consent), `theme`. For qualitative answers; not read by the script |

`time_s` is empty when the point that ends it was not reached or when the time was not measured (T1b and T2 of the light version). `node scripts/ux-summary.mjs` checks the tables and prints the results and the hypotheses;
with empty tables it says that there are no data.

## Reference

1. J. Sauro, "10 Things to Know About the System Usability Scale (SUS)", MeasuringU, 18 June 2013, <https://measuringu.com/10-things-sus/> (accessed 25 December 2026).
