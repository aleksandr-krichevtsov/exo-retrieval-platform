# Load test (scripts/loadtest.py)

**Mode: gemini** (live API, run at 2026-12-15 10:12 UTC; the key is not recorded). Models: `gemini-3.5-flash-lite`, `gemini-3-flash-preview`, `gemini-3-flash-preview`, `gemini-3.1-flash-lite`; client-side limit MODEL_RPM = 10 per model.

12 users asked at the same time, 3 round(s), 36 requests in 30.1 s. Questions rotate over 8 different ones (documentation, a job lookup with a tool, a catalogue listing, Russian).

| Measure | Value |
|---|---|
| requests answered (HTTP 200) | 36 of 36 |
| outcomes | degraded: 12, ok: 24 |
| latency p50 | 2.80 s |
| latency p95 | 13.03 s |
| latency max | 19.64 s |
| limit for p95 | 10 s — **NOT MET** |
