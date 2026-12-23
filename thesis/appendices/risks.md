# Project risks {.appendix .landscape #app:risks}

@@tbl:risks lists the risks at the level of the project.

:::table tbl:risks Risks (P: probability, I: impact; H, M, L: high, medium, low)

| ID | Risk | P | I | Mitigation | Linked to |
|:----|:------------------------------------------|:---|:---|:-------------------------------------------------------------|:-----------|
| R1 | The surrogate misses the targets of K2 (inaccurate or overconfident posteriors) | M | H | Ensemble of models; honest report of the result, since a negative result with a sound method is acceptable | US-4.1, US-4.4 |
| R2 | Results do not transfer to real observations (dataset shift) | H | M | Reliability flag; real data only as an illustration | A4, US-4.2 |
| R3 | Free computing resources are not enough for training and evaluation | M | M | Small models and architectures that run on an ordinary processor; signal extraction is dropped first | A2 |
| R4 | Access to the challenge data or their rules change | L | M | EP3 has the priority Should; the Must scope depends only on ABC | A3, EP3 |
| R5 | The files of ABC do not have the expected content | M | H | Check of the data structure in the first week. The risk occurred: the official test set is missing, so K3b cannot be measured (section 2.1) | US-1.1, US-4.4 |
| R6 | The requirements do not match the real needs of archives | M | M | Written questions to an archive and to two researchers on 11 November 2026; the archive answered on 12 November 2026 and reported requests of users for more atmospheric parameters. The researchers had not replied by 22 December 2026, so on their side the needs remain derived from documents | A5 |
| R7 | One developer does not finish in time | M | H | MoSCoW cut order; an early deployment of a minimal Must version | A1 |
| R8 | The authors of the challenge do not allow the publication of a model trained on their data | M | M | Only the retrieval model trained on ABC is published | A3, US-3.1 |
| R9 | Parameters from the platform reach archives only through peer-reviewed papers, and an archive may decide not to include them | M | M | Every exported value is marked as derived by a model, with method and version; K4 measures readiness, not publication | A6, BG1 |

:::
