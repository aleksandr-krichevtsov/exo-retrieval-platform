# Retrieval evaluation (local-lsa)

Knowledge base: 87 documents, 2123 passages, about 612 pages (PDF pages as counted, text at 2,000 characters per page). 60 labelled questions.

| Mode | recall@1 | recall@3 | recall@5 | recall@10 | MRR | precision@5 | recall@5 EN / RU |
|---|---|---|---|---|---|---|---|
| bm25 | 0.417 | 0.617 | 0.667 | 0.817 | 0.539 | 0.21 | 0.627 / 0.889 |
| dense | 0.2 | 0.467 | 0.533 | 0.617 | 0.339 | 0.157 | 0.49 / 0.778 |
| hybrid | 0.333 | 0.55 | 0.633 | 0.75 | 0.458 | 0.187 | 0.608 / 0.778 |

Hybrid misses (no relevant passage in the top 10): q02, q06, q08, q16, q20, q24, q25, q29, q32, q33, q48, q49, q50, q56, q59.

## Relevance threshold

Chosen MIN_RELEVANCE = **0.44** — the lowest threshold that rejects at least 95 % of the off-topic questions and keeps the most in-scope questions. At this value 97% of the labelled questions reach it and 95% of the off-topic questions do not.

| threshold | in-scope questions answered | off-topic questions rejected |
|---|---|---|
| 0.05 | 1.0 | 0.45 |
| 0.1 | 1.0 | 0.45 |
| 0.15 | 1.0 | 0.45 |
| 0.2 | 1.0 | 0.65 |
| 0.25 | 1.0 | 0.85 |
| 0.3 | 1.0 | 0.9 |
| 0.35 | 0.983 | 0.9 |
| 0.4 | 0.983 | 0.9 |
| 0.45 | 0.967 | 0.95 |
| 0.5 | 0.867 | 0.95 |
| 0.6 | 0.65 | 0.95 |
| 0.65 | 0.6 | 0.95 |

Best-passage relevance of each off-topic question: 0.901, 0.0, 0.15, 0.204, 0.156, 0.28, 0.438, 0.0, 0.249, 0.176, 0.203, 0.187, 0.0, 0.0, 0.209, 0.0, 0.0, 0.0, 0.0, 0.0.
