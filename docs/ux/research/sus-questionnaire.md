# System Usability Scale (SUS)

Give it right after the last task and before any discussion. Ask for the first reaction to every statement, not for a long reflection. Every statement gets
an answer; whoever cannot decide marks 3.

**Participant code:** P__ (written by the moderator)

1 = strongly disagree / категорически не согласен · 5 = strongly agree / категорически согласен

| # | Statement | По-русски | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|---|
| 1 | I think that I would like to use this system frequently. | Думаю, я хотел(а) бы пользоваться этой системой часто. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 2 | I found the system unnecessarily complex. | Система показалась мне неоправданно сложной. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 3 | I thought the system was easy to use. | Мне показалось, что системой легко пользоваться. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 4 | I think that I would need the support of a technical person to be able to use this system. | Думаю, чтобы пользоваться этой системой, мне понадобилась бы помощь технического специалиста. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 5 | I found the various functions in this system were well integrated. | Мне показалось, что разные функции системы хорошо связаны между собой. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 6 | I thought there was too much inconsistency in this system. | Мне показалось, что в системе слишком много несогласованности. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 7 | I would imagine that most people would learn to use this system very quickly. | Думаю, большинство людей очень быстро научились бы пользоваться этой системой. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 8 | I found the system very cumbersome to use. | Пользоваться системой показалось мне очень неудобным и громоздким. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 9 | I felt very confident using the system. | Я чувствовал(а) себя очень уверенно, пользуясь системой. | ☐ | ☐ | ☐ | ☐ | ☐ |
| 10 | I needed to learn a lot of things before I could get going with this system. | Мне пришлось многое узнать, прежде чем я смог(ла) начать работать с системой. | ☐ | ☐ | ☐ | ☐ | ☐ |

---

*For the moderator, not shown to the participant.*

**Scoring.** Items 1, 3, 5, 7, 9: answer − 1. Items 2, 4, 6, 8, 10: 5 − answer. Sum × 2.5 = score from 0 to 100. It is not a percentage. The average of
500 products is 68 [2]. Write the answers as given (1–5) into `results/sus.csv`; `scripts/ux-summary.mjs` does the arithmetic.

**Source and terms.** The scale was written by John Brooke [1]; it may be used freely if the report names the source. The Russian column is a working translation made
for this test, shown next to the original so that the participant can read both. It is not a validated version. A validated Russian adaptation exists [3], but its authors
send the full text on request, so it could not be used in the time available.

1. J. Brooke, "SUS: A 'quick and dirty' usability scale", in P. W. Jordan et al. (eds.), *Usability Evaluation in Industry*, Taylor & Francis, 1996.
2. J. Sauro, "10 Things to Know About the System Usability Scale (SUS)", MeasuringU, 18 June 2013, <https://measuringu.com/10-things-sus/> (accessed 25 December 2026).
3. E. M. Kosova, N. R. Glebko, E. S. Gorbunova, "Adaptation of the System Usability Scale (SUS) questionnaire for Russian-speaking respondents",
   *Psikhologicheskie Issledovaniya*, vol. 17, no. 95, 2024, doi:10.54359/ps.v17i95.1593 (in Russian).
