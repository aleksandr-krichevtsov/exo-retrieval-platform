# Load test (scripts/loadtest.py)

**Mode: fake.** The model is a scripted stand-in that answers instantly, so these numbers are the overhead of the service around the model (retrieval, tool calls, checks, storage), measured in process on a 2-core cloud workspace. They are not the latency a user sees with the live API: see `loadtest-gemini.md` once the student has run it.

12 users asked at the same time, 3 round(s), 36 requests in 0.4 s. Questions rotate over 8 different ones (documentation, a job lookup with a tool, a catalogue listing, Russian).

| Measure | Value |
|---|---|
| requests answered (HTTP 200) | 36 of 36 |
| outcomes | ok: 36 |
| answered by | gemini-3-flash-preview: 36 |
| degraded answers (reason) | none |
| answers cut off by the output limit | 0 |
| latency p50 | 0.10 s |
| latency p95 | 0.16 s |
| latency max | 0.17 s |
| limit for p95 | 10 s — met |
