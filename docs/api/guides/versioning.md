# Versioning

## What has a version

| Thing | Version now | Where |
|---|---|---|
| The public API contract | **1.0.0** | `info.version` in [`reference/openapi.yaml`](../reference/openapi.yaml), and the [Changelog](../CHANGELOG.md) |
| Each service's own description | 1.0.0 | `info.version` in [`reference/services/*.openapi.json`](../reference/services) |
| The URL | not versioned yet: `/api/<service>/...` | the gateway routes |

## Rules

The contract follows **semantic versioning**:

- **Patch** (1.0.x): wording, examples, fixes that do not change what a client sends or receives.
- **Minor** (1.x.0): additions a client can ignore: a new endpoint, a new optional query parameter or request field,
  a new field in an answer, a new value in an answer that a client must already tolerate (for example a new reason
  text). Existing clients keep working.
- **Major** (x.0.0): anything that can break a client: a removed or renamed field or endpoint, a new required field,
  a changed type or meaning, a new error status for an existing case.

What clients must tolerate so that minor versions do not break them: unknown fields in answers, new endpoints, new
items in lists of reasons. Clients must not depend on the order of fields.

## How a breaking change would be released

1. The new version is served under a new prefix, `/api/v2/<service>/...`, next to the old one.
2. Answers of the old version get the headers `Deprecation` and `Sunset` (with the date it will be removed), and the
   Changelog announces the change with a migration note.
3. The old version stays for at least one semester (the length of a diploma stage), then it is removed.

This process has not been needed yet: version 1.0.0 is the first published contract. It is written down now so that a
change after the diploma review follows it.

## How the reference keeps up with the code

The reference is generated, not written by hand, so it cannot drift from the code:

1. Each service generates its OpenAPI description from its code (NestJS decorators) at start-up.
2. `npm run fetch` saves them; `npm run capture` records real answers; `npm run bundle` builds the reference and
   **stops with an error** if the code and the overlay disagree (an operation, a status, a public flag).
3. `npm run lint` (Redocly, Spectral) and `npm run contract` (real answers against the schemas) must pass before a
   commit. Commands: [`tools/package.json`](../tools/package.json).

A change of the contract therefore shows up as a diff of `reference/openapi.yaml` in Git, next to the code change that
caused it; the Changelog explains it in words.
