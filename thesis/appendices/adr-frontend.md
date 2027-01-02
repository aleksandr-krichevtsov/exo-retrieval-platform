# Front-end: decision record and checklist {.appendix #app:adr-frontend}

**Status.** Accepted. Present form since 27 November 2026; pages for analytics and the assistant added on 15 and 16 December, corrections after the review on 29 December 2026; origin of the spectrum, search by target, deletion of the account and formulas on 2 January 2027.

**Context.** A scientist wants a first estimate within seconds, a curator wants values with their origin. Both must see at once how far a value can be trusted; a number without its interval and flag must never appear. A wrong file is the most likely mistake, so it should be found before anything is sent. Each role works with different pages. The interface must meet the accessibility guidelines at level AA (NFR-7).

**Decision.** The interface is a single-page application in React and TypeScript, built with Vite and delivered by the web server nginx, which also forwards all calls to the gateway. The browser therefore talks to one address only. The code has three layers (@@fig:frontend): pages, domain functions and general components. A layer uses only those below it; the frame around the pages is the exception, because it also shows the sign-in window and the display settings. Calls go through one function that adds the token and turns every failure into one type of error; only the two streams, of analytics and of the assistant, have functions of their own; one place decides whether a message appears beside the field, as a short notice or as a sign-in window.

:::figure fig:frontend frontend-layers.png 17cm
Layers of the web interface
:::

**State.** Data of the server, such as results and jobs, are kept in a query cache that loads, repeats and refreshes them. Only three small stores remain for the program itself: the session, the display settings and the notices. The cache is emptied when another user signs in, so nobody sees data of the previous user.

**Checks in the browser.** A spectrum is checked with the same rules and messages as on the server: columns, number of bins, wavelengths and ranges. The source and the reduction pipeline of the spectrum must be entered as well, because every result names them. A batch of up to 1,000 files is checked in a background thread, so the page stays usable. After a lost session, a sign-in window opens over the page and the chosen file remains. If the file of a page is lost on the way, it is requested up to three times; then the document is loaded again once, provided that the server answers.

@@tbl:fe-alt, @@tbl:fe-lim and @@tbl:fe-check contain the alternatives, limitations and requirements.

:::table tbl:fe-alt Alternatives for the front end

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Vue | Small, simple components | Fewer ready accessible components | The chosen component basis (Radix, shadcn/ui) is made for React |
| Angular | Complete framework | More structure than 17 pages need | The services already give the structure |
| Redux for all data | One store, well known | Loading, repeating and refreshing of server data must be programmed | The query cache does it |
| Ready component library (MUI, Ant Design) | Many components at once | Its own look; two themes are hard to apply | Components are copied into the project and use its colours |
| Pages rendered on a server (Next.js) | Faster first view | One more server; most pages need a sign-in | Static files reach a performance of 95–100 |

:::

**Consequences.** *Positive:* the user sees the exact reason of an error before sending; each page loads only its own code. *Negative:* the rules for a file exist twice, in the browser and on the server. *Neutral:* the token lies in the session storage of the browser tab, where a foreign script could read it; a strict content policy allows only scripts of the site, and the token is valid for one hour.

:::table tbl:fe-lim Known limitations of the front end

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| Learning curves and the comparison of runs, promised in the topic application, are missing | Only "passed" or "not passed" is shown; it stands for the intervals (H2) and the flag (H3), not for the agreement in temperature (H1) | Pages of an evaluation service |
| No page for the account and for users | A user can delete the own account, but not change the name; the operator changes names and roles | Pages with the matching operations |
| A batch shows only counts | Single results are found under "My results" | List of the jobs of a batch |
| Performance was measured on five of 17 pages on 27 November | Later pages were not measured | Repeat the measurement |
| Known vulnerabilities in packages of the interface; no audit in the pipeline | On 1 January there were 22 findings (4 critical, 9 high, 7 moderate, 2 low). Three of them, two high and one moderate, concern delivered packages (React Router 6, Zod 3); the others concern tools for development | Change to the next main versions, then add the audit |

:::

{{paths}} The detailed documentation is in docs/frontend/README.md.

:::table tbl:fe-check Requirements of the criterion Front-end

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: diagram, approach, reasons | Met | @@fig:frontend; docs/frontend/README.md | Read |
| Used operations and user flows described | Met | docs/frontend/README.md, user-flows.png | Read |
| Components, pages, functions; clear folders | Met | web/src: pages, features, components, api, stores | List the folder |
| At least 3–4 routes | Met | web/src/app.tsx: 17 pages | Read |
| Local and global state | Met | web/src/stores; query cache | Read |
| Bundler; own components on a component library | Met | Vite; web/src/components/ui | npm run build in web |
| Restrictions: type any forbidden, no tokens in the code | Met | web/eslint.config.js | npm run lint in web |
| Real interface, typed data, central calls | Met | web/src/api/client.ts, endpoints.ts, types.ts | client.test.ts |
| Forms with validation; tables; search and filter | Met | web/src/features/registry; web/src/pages/retrieve.tsx | Open the registry as curator |
| Desktop and mobile layout | Met | @@app:adr-adaptive | web/e2e/adaptive.spec.ts |
| Style checks, logs of errors | Met | web/eslint.config.js; web/src/lib/logger.ts | npm run lint in web |
| Global handling of errors, messages, loading states, codes 401 to 500 | Met | web/src/lib/query-client.ts; web/src/components/layout/error-boundary.tsx | client.test.ts; stop a service and use the page |
| Unit and end-to-end tests | Met | {{web_tests}} unit and component tests; {{browser_tests}} browser test runs | npm run coverage; npm run test:e2e |
| Maximum, direction 3: performance | Met | Lazy pages, background thread; docs/frontend/lighthouse | summary.md: 95–100 on five pages |
| Maximum, direction 4: advanced interface | Met | Own component set, two themes, plots, accessibility | web/e2e/accessibility.spec.ts: {{axe_checks}} checks without a violation |
| Maximum, directions 1 and 2 | Not claimed | Lazy pages and domain folders cover a part of direction 1 | – |
| Demonstration values marked in every export (review) | Met | services/registry/src/export-format.ts; web/src/features/results/result-csv.ts | export-format.test.ts |
| Processed batch explained instead of "0 of 0" (review) | Met | web/src/pages/batch-detail.tsx, batch-new.tsx | Send the same batch twice |

:::

The criterion asks for two or three of the directions; directions 3 and 4 are claimed.
