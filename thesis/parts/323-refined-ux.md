## User experience design {#sec:adr-ux}

**Context.** An overconfident result looks normal, and a wrong file is the most likely mistake. The expert's review found no user research, usability test or clickable prototype.

**Decision.** The specification describes three scenarios with their errors, the navigation and the components. The reliability flag stands beside the title of a result, a file is checked before the start, and sharing asks for a confirmation that names the consequence. On 26 December, three people who did not know the platform used it alone; the times come from its request log. By the rule fixed before the test, NFR-6 is not verified: it needs three valid attempts, and there were two (0:28 and 1:49 minutes). Counted by the wording of the requirement alone, all three stayed within 3 minutes; the third needed 2:31, with a failure of the site that the participant reported. This second reading was added after the result was known. Only one of three solved the second task, partly because the task sheet was unclear. Four of six problems led to changes; the worst was that the page broke when the browser translated it.

**Alternatives.** The working application replaces the prototypes in Figma that the topic application named: a drawing cannot refuse a wrong file. Interviews would show more, but everybody invited declined a session of 45 to 60 minutes.

**Requirements** (@@app:adr-ux)**.** Scenarios, style, key screens, test, accessibility checklist. *Limitation:* no participant said that they work in science; the later changes, among them two new required fields at the upload, were not tested with users.
