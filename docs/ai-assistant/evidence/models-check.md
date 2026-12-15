# Gemini model check (scripts/check_models.py)

Run at 2026-12-15 09:40 (UTC) against the live API with the student's key (the key is not recorded). ListModels returned 70 models for this key.

| Role | Identifier | Offered to this key | Generation call |
|---|---|---|---|
| fast | `gemini-3.5-flash-lite` | yes | ok (9 in / 2 out tokens) |
| main + strong | `gemini-3-flash-preview` | yes | ok (9 in / 1 out tokens) |
| fallback | `gemini-3.1-flash-lite` | yes | ok (9 in / 2 out tokens) |
| embedding | `gemini-embedding-001` | yes | not run |

All configured identifiers are offered to this key and every generation model answered the test call.

Quotas (requests per minute / per day) are not part of this answer: they are read for the project on https://ai.google.dev/gemini-api/docs/rate-limits and `MODEL_RPM` is set to a value below them.
