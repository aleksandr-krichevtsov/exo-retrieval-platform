# Retrieval evaluation (local-lsa)

Knowledge base: 86 documents, 2185 passages, about 631 pages (PDF pages as counted, text at 2,000 characters per page). 60 labelled questions.

| Mode | recall@1 | recall@3 | recall@5 | recall@10 | MRR | precision@5 | recall@5 EN / RU |
|---|---|---|---|---|---|---|---|
| bm25 | 0.45 | 0.617 | 0.667 | 0.817 | 0.552 | 0.213 | 0.627 / 0.889 |
| dense | 0.2 | 0.483 | 0.55 | 0.6 | 0.347 | 0.167 | 0.51 / 0.778 |
| hybrid | 0.35 | 0.55 | 0.617 | 0.733 | 0.468 | 0.19 | 0.588 / 0.778 |

Hybrid misses (no relevant passage in the top 10): q02, q06, q08, q16, q19, q20, q24, q25, q27, q29, q32, q48, q49, q50, q56, q59.

## Relevance threshold

Chosen MIN_RELEVANCE = **0.45** — the lowest threshold that rejects at least 95 % of the off-topic questions and keeps the most in-scope questions. At this value 95% of the labelled questions reach it and 95% of the off-topic questions do not.

| threshold | in-scope questions answered | off-topic questions rejected |
|---|---|---|
| 0.05 | 1.0 | 0.45 |
| 0.1 | 1.0 | 0.45 |
| 0.15 | 1.0 | 0.55 |
| 0.2 | 1.0 | 0.6 |
| 0.25 | 1.0 | 0.8 |
| 0.3 | 1.0 | 0.9 |
| 0.35 | 0.983 | 0.9 |
| 0.4 | 0.983 | 0.9 |
| 0.45 | 0.95 | 0.95 |
| 0.5 | 0.85 | 0.95 |
| 0.6 | 0.633 | 0.95 |
| 0.65 | 0.567 | 0.95 |

Best-passage relevance of each off-topic question: 0.903, 0.0, 0.149, 0.205, 0.149, 0.28, 0.442, 0.0, 0.258, 0.176, 0.201, 0.205, 0.0, 0.0, 0.2, 0.0, 0.0, 0.0, 0.0, 0.0.
