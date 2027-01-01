# Light version of the test (26 December 2026)

**Why.** The people whom the author had invited by noon of 26 December declined the full session: a signed form, a call and a questionnaire were too much for them. Some may agree
to open the platform and go through a short scenario. No session had been held and no result was known when this version was written. It replaces the full session
([usability-test-plan.md](usability-test-plan.md), [interview-guide.md](interview-guide.md)) for everybody who prefers it; the full kit stays valid for anybody who agrees to it.

## What changes

| | Full session | Light version |
|---|---|---|
| Duration, form | 45–60 min, call with shared screen | 5–10 min, alone, messages in a chat; or the participant sits at the author's computer |
| Consent | signed form | the participant answers "I agree" to the text below. No name is stored with the answers. Item 10.4 of the thesis rules and Section 2.8 of the BA ask for written consent; the author reads a written message as such, the university has not confirmed this |
| Tasks | T0 to T4 | sign-in (not judged), **T1a, T1b, T2** with the same files and the same wording (*note of 1 January 2027: the Russian sheet that was sent did not ask why `planet_b.csv` fails, see [findings.md](findings.md), Section 3*) |
| Time | stopwatch | **request log of the platform**: from the sign-in to the first result page |
| Interview | 10–15 min | two written questions (3 and 4 below) |
| SUS | yes | no; instead the Single Ease Question after each task, 1 very difficult to 7 very easy [1] |
| Hypotheses | H-U1 to H-U5 | **H-U1 (NFR-6) and H-U2.** H-U3, H-U4 and H-U5 are not tested and stay open |

Hypotheses H-U1 and H-U2, their thresholds and the success criteria of T1a, T1b and T2 are unchanged. The profiles P1 to P3 are no longer required: whoever is 18 or older, has never seen the
platform and reads an English interface can take part. The deviation from BA risk R6 (astronomy students and researchers) grows with that.

**The author is not a participant.** He knows the platform, so his own attempts, also with a new account, are only a dry run (`ux-p0`) and never enter the tables.

## Messages

**1. Invitation and consent**

> **RU** Привет! Поможешь с дипломом? 5–10 минут, без звонка и анкет. Нужно зайти с компьютера на мой сайт, сделать два коротких задания и ответить мне на 4 вопроса. Астрономию знать не нужно, сайт на английском. Важно, чтобы ты его раньше не видел(а). Участие добровольное, остановиться можно в любой момент.
>
> Если готов(а), ответь «Согласен(на)». Это значит: тебе есть 18 лет, и я могу использовать в дипломе и открытом репозитории проекта время выполнения и твои ответы, без имени. Время возьму из технических записей сайта (в них есть и IP-адрес, они хранятся до 30 дней). Ответы разберу с помощью ИИ Claude (компания Anthropic, США). Если спросишь что-то у помощника на сайте, вопрос уйдёт в Google. Передумать можно до конца 27 декабря: тогда я удалю твоё время и ответы. Нашу переписку о тесте удалю до 28 февраля 2027 года.

> **EN** Hi! Could you help me with my thesis? 5–10 minutes, no call, no forms. You open my website on a computer, do two short tasks and answer 4 questions. No knowledge of astronomy is needed; the site is in English. It is important that you have not seen it before. Taking part is voluntary, and you can stop at any time.
>
> If you are willing, answer "I agree". This means: you are 18 or older, and I may use the time you needed and your answers in the thesis and in the public repository of the project, without your name. I take the time from the technical log of the site (it also holds IP addresses and is kept for up to 30 days). I analyse the answers with the AI tool Claude (Anthropic, USA). If you ask the assistant on the site something, the question goes to Google. You can change your mind until the end of 27 December: then I delete your time and your answers. I delete our chat about the test by 28 February 2027.

**2. After "I agree":** the task sheet, `planet_files.zip`, the address, the login of one empty account. The participant writes "I am starting" and gets the go-ahead, so that nobody else works on the platform at that time.

**3. After the answers to the tasks:** the four questions. They come last because two of them would point to the flag of T2.

## Task sheet

Before: use a computer; unpack `planet_files.zip`; read Task 1 to the end; write "I am starting" and wait for the answer; only then open the site and sign in. Do the tasks without help and without a break. Whoever is stuck for 6 minutes
stops and writes where; that is a useful result too. The introduction about the spectrum is that of [participant-tasks.md](participant-tasks.md).

1. **Task 1** = Card 1 (`planet_a.csv`). Answer: the temperature and its 95% interval; how easy the task was, 1 to 7.
2. **Task 2** = Card 2 (`planet_b.csv`, then `planet_c.csv`). Answer: what happened with `planet_b.csv`; would you put the temperature of `planet_c.csv` into your report, and why; how easy the task was, 1 to 7.

## Questions after the tasks

| # | English | Russian | Serves |
|---|---|---|---|
| 1 | What was unclear, or what did you have to look for? | Что было непонятно или что пришлось искать? | Problems |
| 2 | Did anybody help you, and did you take a break in Task 1? | Помогал ли тебе кто-нибудь, и прерывался(-лась) ли ты в задании 1? | Conditions of NFR-6 |
| 3 | What do you do, in general words, and how often do you work with data? | Чем ты занимаешься (в общих словах) и как часто работаешь с данными? | Actual profile, RQ1 |
| 4 | How do you decide whether to trust a number that somebody else computed? | Как ты решаешь, можно ли верить числу, которое посчитал кто-то другой? | RQ2, RQ3 |

## How it is measured

- **T1a, NFR-6:** `bash infra/scripts/ux-times.sh [hours]` (default 24 hours; pass a larger window such as `96` for sessions from earlier days, within the 30-day / 720-hour Log Analytics retention) reads the request log of the gateway and prints, for each sign-in, the time until the first result page after a started retrieval, rounded up to a second. The precondition of UC-1 is
  a signed-in user, so the clock starts at the end of the sign-in; everything after it counts, also a second look at the task sheet.
- If a participant signs in more than once, the clock starts at the **first** sign-in after the go-ahead, not at the last one. If the second sign-in happens *after* a retrieval was started and *before* the result opens, `scripts/ux-times.mjs` attaches the result to the earlier sign-in and marks it `*` with a footnote; if the second sign-in happens *before* any retrieval was started, the earlier sign-in shows `none` and the author adds the gap between the two sign-ins manually.
- The log holds no user. A row belongs to a participant because only one works at a time; the author checks it with the first 8 characters of the result ID in the
  participant's account. The title of that result must be `planet_a.csv`; if another file was processed first (or several spectra were submitted in one batch), the time of the later result of `planet_a.csv` counts.
- **T1a** is `success` when the result page of `planet_a.csv` opened within 6:00 without help (question 2), `help` if somebody helped, `fail` otherwise. NFR-6 is met within 3:00.
- **T1b** is `success` when the answer is 685 K and 596 to 793 K. **T2** is `success` under the criteria of the test plan, judged from the written answers. Neither gets a time.
- Written answers to Questions 1–4 go to `results/statements.csv` under codes `L1`–`L4` (keeping them distinct from the full interview guide numbers); any usability issue goes to `results/problems.csv`.
- Who took a break in Task 1 gets no T1a row. The attempt is still reported, with its raw time and the reason, and does not count towards the three participants of NFR-6. *(Note of 1 January 2027: the rule is unchanged; how it was applied to P1 is in [findings.md](findings.md), Section 2.)*
- `planet_b.csv` is refused by the page itself before the upload, so the log does not show it.
- `errors` stays empty, because nobody watched. If the participant sat next to the author, the author counts errors as in the test plan and keeps silent.

## Limits of the light version

- Both tasks are in one file (on two pages), so a participant can read Task 2 early and be more attentive to the flag.
- Nobody sees where a participant hesitates or takes a wrong way; problems are known only from the answers. "Without help" is the participant's own statement.
- Two written questions are not an interview, so they support a persona only in the points that somebody named.
- Everything else of the [research plan](research-plan.md), Section 8, applies. With fewer than three participants NFR-6 stays unverified, and the text says so.

## Reference

1. J. Sauro, "10 Things To Know About The Single Ease Question (SEQ)", MeasuringU, 30 October 2012, <https://measuringu.com/seq10/> (accessed 26 December 2026).
