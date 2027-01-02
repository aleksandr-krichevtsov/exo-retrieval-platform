# User experience design: decision record and checklist {.appendix #app:adr-ux}

**Status.** Accepted. Specification version 0.1 on 15 November 2026; usability test on 26 December 2026; version 0.2 on 2 January 2027.

**Context.** Two groups use the platform with different aims. A retrieval scientist wants a first estimate and fears error bars that are too small to be true. A curator wants values whose origin is known. For both, the dangerous moment is not an error message but a result that looks normal although it should not be trusted. The expert's review of version 0.1 praised the scenarios and named four gaps: no clickable prototype, mockups with inconsistent values, no user research and no usability test.

**Decision.** The design follows one sentence: trust is always visible. The reliability flag has a fixed place beside the title and a fixed wording. Every value is shown with its intervals. A file is checked before the start, so that nothing wrong is computed or stored. Before a result is shared, the page says that it can no longer be changed or deleted; before an export, that the result becomes public.

**Scenarios and navigation.** Three scenarios are described from the start to the result, with alternative ways and errors: retrieve one spectrum, find and export shared results, sign in and share. Each step names its screen and its reason. The menu stands at the side and has at most three levels; a section that a role may not use does not appear.

**Style and components.** Two themes, dark for plots and light for printing, use the same set of colour variables. Every component with its states is shown on the public page /design-system of the application itself, so the description cannot become outdated.

**Prototype.** The topic application names prototypes in Figma. This work deviates from it: the prototype is the running application. The task of a user is to upload a file and to judge a computed result. A drawing cannot refuse a wrong file or flag an unusual one, and exactly these moments were to be tested. The price: variants could not be compared by clicking before the code was written.

@@tbl:ux-alt lists the alternatives.

:::table tbl:ux-alt Alternatives for the design and the research

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Prototype in Figma | Variants are quick to draw; comments on the design | Shows no real check and no real flag; a second source that can differ from the product | The application existed when the review came |
| Moderated session with interview and questionnaire | Shows hesitation and wrong turns | 45 to 60 minutes and a signed form | All invited people declined |
| Forbid the translation of the page | One attribute | Takes help from people who do not read English | The error itself was corrected |
| Reliability in a separate report | Simple result page | The warning can be missed | The flag stands beside the title |

:::

**Usability test.** The rules were fixed in the repository before the first session: two tasks, criteria of success, limits of time, and that an interrupted attempt does not count. Three people (P1 to P3) took part, alone, on the deployed platform. All are 18 or older, had not seen the platform before and agreed in writing by a chat message. One works in sales and logistics, one in software testing; the third did not say. The times come from the request log, and after each task the people rated how easy it was. Nobody watched, so errors and hesitation are unknown.

:::table tbl:ux-test Results of the usability test of 26 December 2026

| Task | P1 | P2 | P3 | Result |
|:------------------------------|:---------------|:---------------|:---------------|:---------------|
| First result (UC-1), limit 3:00 | Interrupted; 2:31 | 0:28 | 1:49 | Two valid attempts of the three needed |
| Read temperature and interval | Yes | Interval only | Yes | 2 of 3 |
| Explain a refused file and a flagged result | No reason for the file | Yes | No reason for the file | 1 of 3 |
| Ease of both tasks, 1 (hard) to 7 (easy) | 6; 7 | 7; 6 | 5; 3 | Mean 6.0; 5.3 |

:::

**How NFR-6 is to be read** (@@tbl:ux-test)**.** By the rule fixed before the test, NFR-6 is not verified, because three valid attempts are needed and there are two. Counted by the sentence of the requirement alone, all three people finished within 3 minutes; the 2:31 of P1 contain a failure of the site, reported by P1, and a second sign-in. This second reading was added after the result was known; it does not replace the first. That nobody helped P1 was reported by the author later, not by P1 in the answers.

The second task was solved by one person, so the hypothesis "at least two of three" is not confirmed. A part of the reason is the task sheet: it asked what happened with the file, but not why. All three people noticed the warning, and none would use the flagged value as it is.

:::table tbl:ux-prob Problems found and what was done

| No | Severity (0–4) | Problem | Decision |
|:---------|:----------|:------------------------------------------|:------------------------------------------|
| UP-02 | 3 | P1: the site "crashed" after the upload | Corrected. The browser had translated the page and so removed texts that the program wanted to change; now a translated page works. In addition, a lost page file is requested up to three times, and then the document is loaded again once |
| UP-01 | 2 | P1: the place for the upload had to be searched | Button "Upload a spectrum" on the start page, a real button for the file |
| UP-03 | 2 | P3: the description of the file was taken for something to fill in | First sentence "Nothing to fill in here" and an example |
| UP-05 | 2 | P2 gave the interval instead of the value | Column renamed to "Value (median)" |
| UP-04 | 1 | P1, P3 did not name the reason for the refused file | Later: ask for the reason in the next test |
| UP-06 | 1 | P3 called the warning an error | No change: the conclusion was right |

:::

The author confirmed the severity ratings of @@tbl:ux-prob; they are the judgement of one person. The changes were checked by automated tests, among them one with a simulated translation, but not with users. After the test, on 2 January, the page for the upload also received the fields for source, pipeline and target. The measured times belong to the version without them.

**Consequences.** *Positive:* the test found an error that no automated test had shown. *Negative:* the group is small, chosen by convenience and not from science. *Neutral:* interviews, the questionnaire for a usability score and the scenarios of sharing and export remain untested, so three of the five hypotheses were not examined.

@@tbl:ux-lim gives the limitations and @@tbl:ux-check the checklist.

:::table tbl:ux-lim Known limitations of the user experience design

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| NFR-6 is not verified by its rule | The ease of use is not proven | One more person who does not know the platform; all attempts are reported |
| No scientist or curator took part | The two personas stay hypothetical | Sessions with people of both groups |
| Scenarios 2 and 3 were not tested with users | Problems there are unknown | The same test with further tasks |
| No page for the own account | The account can be deleted, but name and password cannot be changed on the site | Account page |
| The interface is only in English | Others depend on the translation of the browser | Translated texts |

:::

{{paths}} The specification is docs/ux/ux-specification.pdf; rules, tables and findings of the test are in docs/ux/research.

:::table tbl:ux-check Requirements of the criterion Refined UX

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: 2–3 scenarios with errors and reasons | Met | Specification, section 3 | Follow S1 in the application |
| Steps linked to the navigation | Met | Specification, sections 1 and 4 | Read |
| Colours, type, grid, components, states | Met | Specification, sections 5 and 6; docs/ux/design-tokens.json | Page /design-system |
| At least three key screens with errors and checks | Met | Specification, sections 7 and 8 | Upload a file without the column depth_err |
| Maximum: goals, method and sample of the research | Partly | docs/ux/research/research-plan.md, light-version.md | No interviews; written answers of three people |
| One or two personas linked to the research | Partly | Specification, section 2 | Hypothetical; each statement names its basis |
| Usability test: goals, hypotheses, tasks, profiles | Met | docs/ux/research/usability-test-plan.md, light-version.md | Read; the history in Git shows the date |
| Success, time, errors recorded | Partly | docs/ux/research/results | node scripts/ux-summary.mjs; errors were not observed |
| Problems with priorities, improvements | Met | @@tbl:ux-prob | web/e2e/translation.spec.ts |
| Navigation scheme with roles and states | Met | Specification, section 4 | Sign in as researcher and as curator |
| Interactive prototype | Met | The application; reasons in section 11 of the specification | Open the public address |
| Contrast, size of buttons, keyboard | Met | Specification, section 12 | {{axe_checks}} automatic checks without a violation |
| Empty pages, network errors, loading | Met | Specification, sections 4 and 8 | web/e2e/retrieval.spec.ts |
| Document with labels, links and reasons | Met | 26 pages; section 9 gives the reasons | Read |
| Accessibility checklist at the end | Met | Specification, section 12 | Read |

:::
