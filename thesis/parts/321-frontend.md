## Front-end {#sec:adr-frontend}

**Context.** A result must never appear without its uncertainty and flag, and a wrong file should be found before it is sent.

**Decision.** The single-page application has 17 pages, each loaded when opened, and three layers: pages, domain functions and general components. A query cache (TanStack Query) loads and refreshes server data; small stores (Zustand) hold the session and the display settings. A file is checked in the browser with the same rules as on the server, for batches in a background thread.

**Alternatives.** The chosen accessible components exist for React, not for Vue. Redux would require own code for refreshing server data.

**Requirements** (@@app:adr-frontend)**.** Routing, state, forms, performance (Lighthouse 95–100 on five main pages, 27 November); {{web_tests}} tests. *Limitation:* the data types are written by hand, not generated from the API reference.
