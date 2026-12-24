# Retrieval evaluation (local-lsa)

Knowledge base: 84 documents, 2159 passages, about 620 pages (PDF pages as counted, text at 2,000 characters per page). 60 labelled questions.

| Mode | recall@1 | recall@3 | recall@5 | recall@10 | MRR | precision@5 | recall@5 EN / RU |
|---|---|---|---|---|---|---|---|
| bm25 | 0.433 | 0.633 | 0.683 | 0.8 | 0.54 | 0.223 | 0.647 / 0.889 |
| dense | 0.233 | 0.5 | 0.567 | 0.65 | 0.37 | 0.167 | 0.529 / 0.778 |
| hybrid | 0.35 | 0.567 | 0.617 | 0.783 | 0.474 | 0.193 | 0.588 / 0.778 |

Hybrid misses (no relevant passage in the top 10): q02, q06, q08, q15, q20, q24, q25, q29, q32, q48, q49, q50, q56.

## Relevance threshold

Chosen MIN_RELEVANCE = **0.45** — the lowest threshold that rejects at least 95 % of the off-topic questions and keeps the most in-scope questions. At this value 95% of the labelled questions reach it and 95% of the off-topic questions do not.

| threshold | in-scope questions answered | off-topic questions rejected |
|---|---|---|
| 0.05 | 1.0 | 0.45 |
| 0.1 | 1.0 | 0.45 |
| 0.15 | 1.0 | 0.5 |
| 0.2 | 1.0 | 0.65 |
| 0.25 | 1.0 | 0.85 |
| 0.3 | 1.0 | 0.9 |
| 0.35 | 0.983 | 0.9 |
| 0.4 | 0.967 | 0.9 |
| 0.45 | 0.95 | 0.95 |
| 0.5 | 0.883 | 0.95 |
| 0.6 | 0.65 | 0.95 |
| 0.65 | 0.567 | 0.95 |

Best-passage relevance of each off-topic question: 0.902, 0.0, 0.146, 0.204, 0.155, 0.279, 0.442, 0.0, 0.245, 0.175, 0.202, 0.203, 0.0, 0.0, 0.197, 0.0, 0.0, 0.0, 0.0, 0.0.
