# Research plan

Written on 25 December 2026, before the first session. If anything changes later, the change and its reason are added in Section 9;
the text above is not rewritten.

## 1. Goals

1. Replace the hypothetical basis of the two personas (Tom Novak, Dr Anna Weber) with what real people say about their work.
2. Find out whether a person who sees the platform for the first time can complete the scenarios S1–S3 of the UX specification, and what stops them.
3. Measure BA NFR-6.
4. Get a list of problems, ordered by severity, that can be fixed before the pre-defense (9 January 2027).

## 2. Research questions and where the answers come from

| ID | Question | Method |
|---|---|---|
| RQ1 | How do the participants get from measured data to a number they can use today, and where do they lose time? | Interview |
| RQ2 | How do they decide that a computed value can be trusted? | Interview; T2 |
| RQ3 | What do they need to know about a value that somebody else computed before they reuse it? | Interview; T4 |
| RQ4 | Can a first-time user complete S1, S2 and S3 without help, and how long does it take? | Tasks T1–T4 |
| RQ5 | Is the flag "Unusual input" noticed and understood correctly? | T2 |
| RQ6 | Is it clear before the confirmation that sharing cannot be undone? | T3 |
| RQ7 | Should researchers also be able to browse the registry? (open question of the UX specification, Section 4) | Closing questions |

## 3. Methods and why these

| Method | Why | Not chosen |
|---|---|---|
| Semi-structured interview, 10–15 min | Shows how people work now and why; needs few people; the order of questions may follow the talk | Survey: with three people it gives counts without explanations |
| Moderated usability test, online, screen shared | The author sees where a person hesitates and can ask why; NFR-6 needs a time measured by an observer | Unmoderated test: no chance to ask, and one more service that receives personal data |
| SUS questionnaire | Ten standard questions, two minutes, a score that can be compared with published averages | A home-made questionnaire: nothing to compare it with |

The interview comes **before** the tasks, so that the answers about current work are not shaped by the platform.

## 4. Sample

**Three participants**, chosen by the author among people he can reach within two days (convenience sample). Three is the minimum
of NFR-6. Nielsen recommends five users for a qualitative test and accepts as few as two for projects where a study costs little to set up [1];
three people can show serious problems, they cannot give percentages for a population.

**Must be true for everybody:** 18 or older; has not used the platform and has not seen a demonstration of it; reads an English
interface; has a computer with a current browser, a microphone and the possibility to share the screen; has signed the consent form.

**Target profiles.** They describe whom to look for, not who took part. The actual profile is written down after the session, in general
words that do not identify the person.

| Code | Target profile | Closest persona | What this person adds | Actual profile |
|---|---|---|---|---|
| P1 | Student, researcher or serious amateur in astronomy or physics; has worked with measured data | Tom Novak | Judges content: parameters, intervals, the flag | *filled after the session* |
| P2 | Works with tables or records that others produce: data analyst, librarian, archive, laboratory or database work | Dr Anna Weber | Judges the registry, provenance and export | *filled after the session* |
| P3 | Student or specialist of another field, comfortable with web applications, no astronomy | none; first-time user without domain knowledge | Shows what the interface explains by itself | *filled after the session* |

BA risk R6 planned to recruit all volunteers of NFR-6 among astronomy students and researchers. This plan deviates: only P1 has that profile, because three such people
cannot be found within two days and because P2 and P3 show what other users need. P2 stands in for the curator persona and is not an archive curator. If nobody can be found for a profile, the
session is held with the person available and the difference is reported as a limitation.

Data collected about a participant: field of work or study, experience with measured data (none / some / regular), experience with
exoplanet or spectral data (yes / no). Not collected in the notes: name, age, employer, contact data.

## 5. Ethics and personal data

- Withdrawal must stay possible: no data of a participant are pushed to the public repository or put into the thesis before 28 December 2026.
- Written consent before the session (thesis rules 2026/27, item 10.4): [English](consent-form-en.md), [Russian](consent-form-ru.md).
- **No audio, video or screen recording.** The author takes notes. The notes carry only the code. The built-in AI assistant sends a question to Google (Gemini); the consent form says so.
- The name appears only on the consent form. The forms and the list "code – person" stay with the author, outside the repository.
- The participants work with accounts prepared by the author (`ux-p1@example.org` and so on), so they enter no personal data in the platform.
- A participant may stop at any time without giving a reason; the rules for deleting the data are in the consent form.
- Quotes are published only with the consent of the participant (separate tick), without details that identify the person.
- The BA (Section 2.8) announced that only anonymised task times would be recorded. The kit collects more: answers of the interview, errors,
  short quotes and SUS answers. The consent form says so.

## 6. Schedule

| When | What |
|---|---|
| 25 December | Kit ready; dry run by the author; invitations and consent forms sent |
| 25–26 December | Three sessions, 45–60 minutes each |
| 26–27 December | Analysis, problem list, fixes, UX specification v0.2 |
| 28 December, 12:00 | Last moment for interface fixes that come from this test |

## 7. Analysis

1. Within an hour after each session the author completes the observer sheet from his notes.
2. The sheets are transferred to `results/tasks.csv` and `results/sus.csv`, the statements of the interview to `results/statements.csv`; `node scripts/ux-summary.mjs` computes success, times, errors, SUS and the hypotheses.
3. Interview: the answers are split into single statements, similar statements are grouped, and each group gets a one-sentence finding with
   the codes behind it (for example "P1, P3"). A finding of one person is marked as such.
4. Problems go to `results/problems.csv`: what happened, task, who met it, severity 0–4 on Nielsen's scale [2] (0 not a problem, 1 cosmetic,
   2 minor, 3 major, 4 must be fixed before release), decision (`fix` / `later` / `no`) with the reason.
5. Order of work: severity first, then the number of participants who met the problem.
6. Personas: every goal, need and fear of a persona is marked "supported by P…", "contradicted by P…" or "still an assumption".

## 8. Limits known in advance

- Three people chosen by convenience, some of them possibly acquaintances of the author; politeness can raise the SUS score.
- The author designed the interface, moderates and takes notes. To limit his influence, the moderator's words are scripted and help is
  defined strictly ([usability-test-plan.md](usability-test-plan.md), Section 5).
- One person, the author, rates the severity of the problems; Nielsen calls the ratings of a single evaluator unreliable [2].
- The fixes that follow are not tested again with users before the pre-defense.
- The interview asks about trust in computed values before the tasks. This may make a participant more attentive to the flag in T2.
- The order of the tasks is fixed, because T3 uses the result of T1; later tasks profit from what was learned earlier.
- Without a recording, times are taken with a stopwatch and cannot be checked again.
- The interface is in English; for most participants it is a foreign language.
- A SUS mean of three people is weak: even with five users Sauro calls the confidence intervals wide [3]. It is reported as three single scores and
  a mean, without a claim about all users. The Russian text of the SUS is a working translation, not a validated one.

## 9. Changes after 25 December 2026

- **26 December 2026, before the first session:** the invited people declined the full session. A light version of 5–10 minutes was added: [light-version.md](light-version.md). It keeps T1 and T2 with their
  criteria, takes the time from the log of the platform, and drops T3, T4, the SUS, the interview, the signed form and the profiles. RQ1 to RQ3 are then answered only by two written questions, RQ4 and RQ5
  only for S1, RQ6 and RQ7 not at all. The last day for sessions moved to the morning of 27 December.
- **29 December 2026:** the participants confirmed that their anonymised answers may also be analysed with Antigravity (Google) in addition to Claude (Anthropic); the same deletion deadline applies (chats containing raw answers deleted by 28 February 2027).
- **29 December 2026, after the sessions:** `scripts/ux-times.mjs` attaches a result that opens after a second sign-in to the first sign-in and marks it; the light version describes this and the codes L1 to L4 of the written questions.
- **31 December 2026, after the sessions:** three people took part in the light version on 26 December ([findings.md](findings.md)). The column "Actual profile" of Section 4 stays empty, because the profiles were dropped; what the
  participants said about their work is in the findings. The Russian task sheet asked what happened with `planet_b.csv` but not why, unlike Card 2; the criterion of T2 was not changed.
- **31 December 2026, after the result was known:** by the counting rule of the light version NFR-6 is not verified (2 valid attempts of 3). The author added a second reading by the sentence of the BA alone (all three within 3:00); reasons and weak points are in the findings, Section 2. The tables follow the rule.

## References

1. J. Nielsen, "How Many Test Users in a Usability Study?", Nielsen Norman Group, 3 June 2012, <https://www.nngroup.com/articles/how-many-test-users/> (accessed 25 December 2026).
2. J. Nielsen, "Severity Ratings for Usability Problems", Nielsen Norman Group, 1 November 1994, <https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems/> (accessed 25 December 2026).
3. J. Sauro, "10 Things to Know About the System Usability Scale (SUS)", MeasuringU, 18 June 2013, <https://measuringu.com/10-things-sus/> (accessed 25 December 2026).
