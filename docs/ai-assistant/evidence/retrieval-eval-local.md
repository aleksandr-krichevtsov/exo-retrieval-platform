# Retrieval evaluation (local-lsa)

Knowledge base: 76 documents, 2040 passages, about 578 pages (PDF pages as counted, text at 2,000 characters per page). 57 labelled questions.

| Mode | recall@1 | recall@3 | recall@5 | recall@10 | MRR | precision@5 | recall@5 EN / RU |
|---|---|---|---|---|---|---|---|
| bm25 | 0.421 | 0.614 | 0.667 | 0.789 | 0.528 | 0.207 | 0.633 / 0.875 |
| dense | 0.228 | 0.421 | 0.579 | 0.632 | 0.353 | 0.158 | 0.551 / 0.75 |
| hybrid | 0.316 | 0.561 | 0.632 | 0.754 | 0.458 | 0.186 | 0.612 / 0.75 |

Hybrid misses (no relevant passage in the top 10): q02, q06, q08, q10, q15, q20, q24, q25, q29, q32, q48, q49, q50, q56.

## Relevance threshold

Chosen MIN_RELEVANCE = **0.44** — the lowest threshold that rejects at least 95 % of the off-topic questions and keeps the most in-scope questions. At this value 96% of the labelled questions reach it and 95% of the off-topic questions do not.

| threshold | in-scope questions answered | off-topic questions rejected |
|---|---|---|
| 0.05 | 1.0 | 0.45 |
| 0.1 | 1.0 | 0.45 |
| 0.15 | 1.0 | 0.5 |
| 0.2 | 1.0 | 0.6 |
| 0.25 | 1.0 | 0.8 |
| 0.3 | 1.0 | 0.9 |
| 0.35 | 1.0 | 0.9 |
| 0.4 | 0.982 | 0.9 |
| 0.45 | 0.965 | 0.95 |
| 0.5 | 0.895 | 0.95 |
| 0.6 | 0.649 | 0.95 |
| 0.65 | 0.579 | 0.95 |

Best-passage relevance of each off-topic question: 0.902, 0.0, 0.144, 0.202, 0.169, 0.278, 0.438, 0.0, 0.254, 0.173, 0.201, 0.205, 0.0, 0.0, 0.2, 0.0, 0.0, 0.0, 0.0, 0.0.
