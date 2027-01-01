## CI/CD pipeline {#sec:adr-cicd}

**Context.** A faulty release would put wrong numbers next to identifiers that papers cite.

**Decision.** After every push to the main branch, GitHub Actions runs nine groups of checks, from style and tests to dependency audits and infrastructure. Images are published only if all pass, and the release uses exactly these. After manual approval, it updates the database, starts the new versions, and checks their health and one complete retrieval; if this fails, the previous version returns. GitHub signs in to Azure with short-lived tokens, so no cloud password is stored.

**Alternatives.** A second build during the release would deploy something untested. Two parallel environments would double the cost.

**Requirements** (@@app:adr-cicd)**.** Checks, artefacts, approval, migration. On 18 and 19 December, four check runs failed and published no images. The first release succeeded only after four failed attempts; a later one with a missing image was refused while the platform kept running. *Limitation:* the return to the previous version was tested only with a simulated cloud, and the web interface has no dependency audit.
