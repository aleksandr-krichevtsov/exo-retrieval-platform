# API documentation: decision record and checklist {.appendix #app:adr-api}

**Status.** Accepted. Version 1.0.0 on 27 November 2026, present version 2.0.0 on 2 January 2027.

**Context.** Three groups need the interface of the platform: scientists who call it from scripts, an archive that wants to read results, and the web interface itself. They cannot ask the author, and a description that differs from the real behaviour costs more time than none.

**Decision.** The code is the source of the description. Paths, fields, roles and explanations are written once, next to the program code of each service, and a tool collects them into one OpenAPI file for the public interface: 27 operations with 29 data models. What only the gateway knows, such as the common prefix and its own errors, is added from a separate file; the tool stops when this file and the code disagree.

The examples are real. A script sends requests to a running system and records the answers. Cases that cannot be produced safely, such as a service that is down, take the message from the code and are marked "not recorded" (100 of the 202 examples of answers).

The documentation has four parts, each in its own folder: *reference* (every operation, as a web page), *guides* (first steps, a tutorial, and pages about sign-in, errors, paging, rate limits, repeated requests and versions), *examples* (the tutorial as a program for curl, JavaScript and Python) and *schemas* (data models). A separate file in the AsyncAPI format describes the nine types of messages between the services.

**Rules.** Paths are in lower case and name collections in the plural, fields use lowerCamelCase, times are in UTC. All errors have one form with code, message and correlation identifier. Version numbers follow semantic versioning. A change that breaks clients of others will get a new path (/api/v2) beside the old one. Version 2.0.0 was released without this step, because all known clients are part of this project: since then an upload must name the source and the reduction pipeline of the spectrum.

**Quality.** Two linters check the description, one of them with rules written for this project, for example that every operation names the roles that may use it. A contract test sends requests to the running services and compares every answer with the description. A simulated server answers with the examples, so that clients can be written before the platform is available.

@@tbl:api-alt, @@tbl:api-lim and @@tbl:api-check contain the alternatives, limitations and requirements.

:::table tbl:api-alt Alternatives for the documentation

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Reference written by hand | Free structure | Differs from the code after the first change | The code is the only source |
| Only the page that each service generates | No additional work | A separate page for each service, no common workflow, internal operations included | Still available, but not the main reference |
| Contracts written by the clients (Pact) | Shows which client a change would break | Needs tests in every client | Only one client is maintained here; planned if more appear |

:::

**Consequences.** *Positive:* a change of the interface appears in the version history together with the code; the build fails when an answer differs from the description. *Negative:* the tools for generation and checking are themselves code to maintain. *Neutral:* the reference is one file of 3.5 MB that opens without a network connection.

:::table tbl:api-lim Known limitations of the documentation

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| The assistant and the analytics service are not in the common reference | Their operations are described only on their own pages | Add both to the collecting tool |
| Example values come from the test model with 8 wavelength bins | They show the form of an answer, not science | Record a second set with the trained model |
| The data types of the web interface are written by hand | A change is found only by tests, not by the compiler | Generate the types from the reference |
| The file names only the local address as server | Users must replace it by the public one | Add the public address when it is permanent |

:::

{{paths}} The detailed documentation is in docs/api/README.md.

:::table tbl:api-check Requirements of the criterion API Documentation

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: structured set of documents | Met | docs/api/README.md | Read the contents |
| Complete, validated specification | Partly | docs/api/reference/openapi.yaml | npm run lint in docs/api/tools: no findings; two later services are missing |
| Examples, codes, errors, data models for every operation | Met | docs/api/examples/captured; docs/api/schemas | Open any operation in the reference |
| First steps and a tutorial | Met | docs/api/guides/getting-started.md, tutorial-retrieval-to-export.md | Run docs/api/examples/tutorial.sh |
| Overview of the architecture, contracts between the services | Met | docs/api/guides/architecture.md | Read |
| Published form | Met | aleksandr-krichevtsov.github.io/exo-retrieval-platform | Open the page |
| Strategy, tools, conventions, gaps | Met | docs/api/README.md | Read |
| Consistent folders and names | Met | reference, guides, examples, schemas | List docs/api |
| Maximum: guides, release notes, versions | Met | docs/api/guides; docs/api/CHANGELOG.md | Read |
| Advanced topics, security warnings for tokens | Met | Guides on paging, rate limits, authentication, errors, idempotency, versioning | Read |
| Diagrams of sequences, components, dependencies | Met | docs/api/guides/diagrams | Read |
| Linting, contract test, recorded examples, simulated server, test environment | Met | docs/api/tools | npm run contract: {{contract_checks}} checks; npm run mock |

:::
