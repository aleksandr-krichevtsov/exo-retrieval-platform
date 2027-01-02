## Automated tests {#sec:adr-tests}

**Context.** The most harmful errors are silent: a wrong value accepted from a file, a private result shown to another user, or a result stored twice.

**Decision.** Unit tests check rules, partly with generated input (fast-check, Hypothesis). Integration tests use a real database, broker and cache. Contract tests compare messages and answers with their descriptions, and browser tests follow the main scenarios. Each component has its own minimum coverage, from {{gate_range}}; below it the build fails. Coverage is {{node_cov}} for the Node.js services ({{node_cov_int}} with the integration tests), {{web_cov}} for the web interface, {{python_cov}} for the Python code and {{crypto_cov}} for cryptography.

**Alternatives.** A simulated database is faster, but hides errors in SQL and access rights. Playwright was preferred to Cypress because it imitates touch devices.

**Requirements** (@@app:adr-tests)**.** All levels run in every build. To check the tests, 24 errors were put into three important modules; {{mutants}} were found. *Limitation:* browser tests use only Chromium and a simulated server.
