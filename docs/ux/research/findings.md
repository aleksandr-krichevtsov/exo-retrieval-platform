# Findings of the light usability test (26 December 2026)

Written on 31 December 2026 from the answers of three participants and the request log of the platform, by the rules of
[light-version.md](light-version.md), which were fixed before the first session. Tables: [results/](results). Summary of the tables:
`node scripts/ux-summary.mjs`.

**In short.** Three people took part and all three obtained their first result within 3:00: 0:28, 1:49 and 2:31, the last one with a failure of the site, reported by the participant, and a second sign-in inside that time.
**By the rule fixed before the test, BA NFR-6 is not verified:** 2 valid attempts, 3 are needed. Counted by the sentence of the BA alone, all three attempts are within 3:00. This second reading was added after the result was known; it does not replace the first, and both are always given together (Section 2).
H-U2 is not confirmed (1 of 3). Six problems were found; four led to changes, which have not been tested with users.

## 1. Who took part and how

| Code | What the participant said about work and data | Profile of the research plan |
|---|---|---|
| P1 | Sales and logistics; never works with data | closest to target profile P3 (another field) |
| P2 | Software testing in the financial sector; how often with data: not answered | closest to target profile P3 (another field) |
| P3 | Described the task instead of the own work: occupation and work with data not answered | unknown |

- All three agreed in writing by a chat message, are 18 or older and had not seen the platform before. The author states that each worked alone, on the deployed platform, and that he gave no help or hints; he was not present. The answers about help: P2 had none; P3 wrote "no, only to get to know the context and the domain", which is ambiguous and is read as "no help"; P1 did not answer that part; on 1 January 2027 the author reported that nobody helped P1.
- Nobody said that they work in astronomy or physics. BA risk R6 planned astronomy students and researchers, so the results say nothing about how a scientist would do.
- The codes are the order of the sessions, not the target profiles P1 to P3 of the plan.
- Light version: T1 and T2 with four written questions. T3, T4, the SUS and the interview were not done, and nobody watched, so errors and hesitation are unknown.

## 2. Results per task

| Task | P1 | P2 | P3 | Without help |
|---|---|---|---|---|
| T1a: first result page (NFR-6, at most 3:00) | not counted: interrupted; raw time 2:31 | success, 0:28 | success, 1:49 | 2 of 2 counted |
| T1b: 685 K and 596 to 793 K | success | fail: interval without the temperature | success | 2 of 3 |
| T2: refused file and flagged result | fail: no reason for `planet_b.csv` | success | fail: no reason for `planet_b.csv` | 1 of 3 |
| Ease of Task 1 / Task 2 (1 very difficult, 7 very easy) | 6 / 7 | 7 / 6 | 5 / 3 | mean 6.0 / 5.3 |

The ease of Task 1 stands in the T1b rows of `tasks.csv`, because P1 has no T1a row.

**The attempt of P1.** The retrieval finished 1:56 after the sign-in, but the result page did not open. P1 signed in again at 2:26 and saw the result at 2:31, both counted from the first sign-in.

**NFR-6: the result by the rule, and a second reading.**

| Reading | P1 | P2 | P3 | Result |
|---|---|---|---|---|
| **Rule fixed before the test** ([light-version.md](light-version.md)): who took a break in Task 1 does not count; with fewer than three participants NFR-6 stays unverified | not counted | 0:28 | 1:49 | **not verified**: 2 valid attempts of the 3 needed |
| Sentence of the BA alone: at least three volunteers who have not used the platform, each completes UC-1 in at most 3 min without help | 2:31 | 0:28 | 1:49 | all three within 3:00 |

- **The rule** was in the repository before the first session (commit `90316bd` of 26 December, less than an hour earlier). The tables of this folder follow it, so P1 has no T1a row.
- **A rule for failures of the platform exists too,** in the plan of the full session ([usability-test-plan.md](usability-test-plan.md), Section 5): stop the clock and repeat the task once. It was not applied, because nobody watched and the task was not repeated.
- **The second reading** was added by the author on 31 December 2026, after the result was known. It is additional information. What speaks for it: the sentence of the BA does not mention interruptions, P1 reached the result, and nothing was subtracted for the failure.
- **What weakens it:** that nobody helped P1 is not in the written answers of 26 December; the author, who was not present, reported it on 1 January 2027, after the result was known. The sentence of the BA names no profession, but BA risk R6 planned astronomy students and researchers, and none is known to have taken part.
- **After the sessions,** on 29 December, `scripts/ux-times.mjs` was changed: it now attaches a result that opens after a second sign-in to the first one, and prints 2:31 with a mark. The rule "the clock starts at the first sign-in" is from 26 December.

## 3. Hypotheses

| ID | Result | Why |
|---|---|---|
| H-U1 (NFR-6: every participant completes UC-1 alone within 3:00) | **open** | 2 valid attempts, 3 are needed |
| H-U2 (at least 2 of 3 complete T2) | **not confirmed** | 1 of 3 |
| H-U3, H-U4, H-U5 | **open** | not tested in the light version |

**A fault of the instrument affects H-U2.** Card 2 of the plan says "If that does not work, tell me why". The Russian task sheet that the participants received asked only what happened with
`planet_b.csv`. P1 and P3 answered that question ("does not load"), but the criterion, which was not changed, asks for the reason. The test therefore does not show whether they had read the message; P2 quoted it word for word.
The part of T2 about the flag counts as met by all three: nobody would use the temperature of `planet_c.csv` as it is. P1 and P2 repeat the reason of the warning; P3 only says that a warning appeared and that the value should be double-checked, which is a lenient reading of the criterion.

## 4. What the answers say about the research questions

One or two sentences per person are not an interview. Each line names the codes behind it.

| Question | Finding | Codes |
|---|---|---|
| RQ2: when is a computed value trusted? | By checking it again or comparing it with other results | P1 |
| | By the statistics and the warnings that come with it; more if the processing pipeline is clear | P3 |
| | Without a condition | P2 |
| RQ4: can a first-time user complete S1? | All three obtained the result of the first file, in 0:28, 1:49 and 2:31 (with a failure of the site) | P1 P2 P3 |
| | Own estimate for everything, with signing in and getting to know the interface and the tasks: 7 to 8 minutes. Found a result again through My results | P3 |
| RQ5: is the flag noticed and understood? | Noticed by all three. Understood by P1 and P2, who repeat the reason; P3 was careful but called the warning an error | P1 P2 P3 |
| RQ1, RQ3, RQ6, RQ7 | No answer from this test | |

## 5. Problems

Severity on Nielsen's scale 0 to 4. The ratings were drafted with Claude from the written answers and confirmed by the author without changes on 1 January 2027. Ratings of a single evaluator are unreliable ([research-plan.md](research-plan.md), Section 8).

| ID | Severity | Who | Problem | Decision |
|---|---|---|---|---|
| UP-02 | 3 | P1 | The site "crashed" after the upload; the result page opened only after a second sign-in | changed: the interface works when the browser translates it; cause, see Section 6 |
| UP-01 | 2 | P1 | Had to look for the place where files are uploaded; where the participant looked is not known | changed; the start page already had a button "Upload your first spectrum", so the cause is not known |
| UP-03 | 2 | P3 | Did not understand what to do with the panel "What the file must contain" | changed |
| UP-05 | 2 | P2 | Named the interval but not the temperature | changed; that the word "Median" was the reason is an assumption |
| UP-04 | 1 | P1 P3 | Did not name the reason for the refusal of `planet_b.csv` | later: ask "why" in the next test |
| UP-06 | 1 | P3 | Called the warning an error; ease 3 of 7 "because of the errors" | no change: the warning led to the right conclusion |

| Before (`e1e6788`) | After |
|---|---|
| UP-01 ![Start page before](../spec/screens/before-start-page.jpg) | ![Start page after](../spec/screens/start-page.jpg) |
| UP-03 ![Upload page before](../spec/screens/before-new-retrieval.jpg) | ![Upload page after](../spec/screens/new-retrieval.jpg) |
| UP-02 ![Page error before](../spec/screens/before-page-error.jpg) | ![Page error after](../spec/screens/page-error.jpg) |

The changes have not been tested with users.

## 6. Two events in the log

On 1 January 2027 the logs of the gateway and of the web server were read for both moments. The version of 26 December (commit `9b95399`) was built again; the names of its files are those in the log, so it is the version that the participants used.

1. **The failure of P1 (UP-02): the page translation of the browser.**
   - *The translation was on,* as the author reported on 1 January 2027. What P1 saw on the screen is not known.
   - *What the log shows.* The retrieval finished, and the browser then asked neither for the result nor for the files of its page. 20 seconds later the site was opened again from its start address. All answers were successful. On the first page the browser loaded the three Cyrillic font files. The site
     is in English and contains no Cyrillic letter; in a test these files are loaded only when a translation puts Cyrillic letters on the page.
   - *What a test shows.* A browser test that replaces the texts as a page translation does, on the same version: the address changes to the result, the whole interface is replaced by the error screen "This page could not be shown", and nothing is requested. This is the trace of P1.
   - *The mechanism* is known for React: the translation puts its own text nodes in place of those that React keeps references to. When React removes such a node, the page breaks; when it changes one, the old value stays on the screen. No data are lost: they are in the cache of the page, but do not reach the screen.
     That one lost file is the cause, the first explanation, is therefore dropped.
   - *The same trace* is in the session of P3 after `planet_c.csv`: the result was requested only when its page was loaded again, 17 seconds later. P3 did not clearly name such a failure.
   - *What was changed* (commit "fix(web): the interface works when the browser translates it"). Before React changes a text, it gets its own text node back; the new value appears and is translated again (library `translation-resilience`, with one correction). The translation stays allowed; only the names of the columns and the example of a file are not
     translated. A browser test does the same steps on the original and on a translated page and compares all texts. The translation is simulated: the real translator needs the service of Google, and a check by hand in Chrome is still to be done.
2. **The second sign-in of P3,** 16:43 after the first and after both results, followed an answer 401. It was the answer to the list of results, not to a sign-in, so it was not a wrong password; the sign-in lasts 60 minutes, so it had not expired. Signing out did not reproduce it. The cause is not known; it changes no result.

**What this means for the test.** P1, and perhaps others, read a machine translation and not the texts of the interface. The platform has no Russian interface, and the browser filled this gap. What the answers say about words (UP-03 to UP-06) may therefore be about the translation. The log also shows which pages were opened; this is not used here, because the participants agreed to the use of their times and answers.

## 7. What may be said, and what not

- May be said: "By the rule I fixed before the test, NFR-6 is not verified: two valid attempts, 0:28 and 1:49, and three are needed. The third person needed 2:31, with a failure of the site inside that time. Counted by the sentence of the requirement alone, all three are within three minutes; I added this reading after I knew the result."
- Not: that NFR-6 is met; that P1 had no help, without saying that the author reported it later; that researchers or curators were tested; success rates for a population; a SUS score; numbers of errors; that the changes solved the problems.
- To verify NFR-6: one more person who has never seen the platform and completes UC-1 alone within 3:00, by the same light version. That person would use the changed interface, and the text must say so. All attempts are reported, also a slow one. No such session is planned before the pre-defense; it may follow after it.
