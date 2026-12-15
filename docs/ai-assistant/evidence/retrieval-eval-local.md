# Retrieval evaluation (local-lsa)

Knowledge base: 75 documents, 1928 passages, about 537 pages (PDF pages as counted, text at 2,000 characters per page). 57 labelled questions.

| Mode | recall@1 | recall@3 | recall@5 | recall@10 | MRR | precision@5 | recall@5 EN / RU |
|---|---|---|---|---|---|---|---|
| bm25 | 0.421 | 0.614 | 0.667 | 0.807 | 0.533 | 0.207 | 0.633 / 0.875 |
| dense | 0.175 | 0.491 | 0.596 | 0.649 | 0.334 | 0.165 | 0.571 / 0.75 |
| hybrid | 0.316 | 0.561 | 0.667 | 0.754 | 0.462 | 0.2 | 0.653 / 0.75 |

Hybrid misses (no relevant passage in the top 10): q02, q08, q15, q20, q24, q25, q29, q32, q33, q48, q49, q50, q56, q57.

## Relevance threshold

Chosen MIN_RELEVANCE = **0.44** — the lowest threshold that rejects at least 95 % of the off-topic questions and keeps the most in-scope questions. At this value 96% of the labelled questions reach it and 95% of the off-topic questions do not.

| threshold | in-scope questions answered | off-topic questions rejected |
|---|---|---|
| 0.05 | 1.0 | 0.45 |
| 0.1 | 1.0 | 0.45 |
| 0.15 | 1.0 | 0.5 |
| 0.2 | 1.0 | 0.65 |
| 0.25 | 1.0 | 0.8 |
| 0.3 | 1.0 | 0.9 |
| 0.35 | 1.0 | 0.9 |
| 0.4 | 0.982 | 0.9 |
| 0.45 | 0.965 | 0.95 |
| 0.5 | 0.895 | 0.95 |
| 0.6 | 0.649 | 0.95 |
| 0.65 | 0.561 | 0.95 |

Best-passage relevance of each off-topic question: 0.902, 0.0, 0.145, 0.203, 0.176, 0.27, 0.431, 0.0, 0.251, 0.17, 0.199, 0.203, 0.0, 0.0, 0.207, 0.0, 0.0, 0.0, 0.0, 0.0.
