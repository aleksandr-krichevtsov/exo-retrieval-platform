## Automated tests {#sec:adr-tests}

**Context.** The most harmful errors are silent: a wrong value accepted from a file, a private result shown to another user, or a result stored twice.

**Decision.** Unit tests check rules, partly with random input. Integration tests use a real database, broker and cache. Contract tests compare messages and answers with their descriptions, and browser tests follow the main scenarios. Each component has a minimum coverage of 70% to 90%. Coverage is 75% for the Node.js services (87% with the integration tests), 94% for the web interface, 91–93% for the Python code and 97% for cryptography.

**Alternatives.** A simulated database is faster, but hides errors in SQL and access rights. Playwright was preferred to Cypress because it imitates touch devices.

**Requirements.** All levels run in every build. To check the tests, 24 errors were put into three important modules; 23 were found. *Limitation:* browser tests use only Chromium and a simulated server.
