# Stakeholders, users and assumptions {.appendix #app:stakeholders}

@@tbl:stakeholders lists the stakeholders, @@tbl:assumptions the assumptions and constraints of the project.

:::table tbl:stakeholders Stakeholders (H, M, L: high, medium, low)

| Stakeholder | Role | Interest | Influence | Uses the system |
|:-------------------------|:-----------------------------------|:---------|:----------|:------------------|
| Operator of a public archive, for example the NASA Exoplanet Archive (primary) | Decides whether published parameters are taken into the catalogue | H | H | Yes, as curator |
| Retrieval scientist | Needs fast and trustworthy parameters for many spectra | H | M | Yes, as researcher |
| Ariel science team | Needs results for a population of about 1,000 planets | M | M | Indirectly, through archives |
| Data reduction specialist | Provides spectra; interested in a reproducible extraction step | M | L | Optionally (EP3) |
| Authors of the datasets | Set the licences and terms of the training data | L | H | No |
| Supervisor, experts and committee | Approve the scope and evaluate the work | M | H | No |
| Project author | Builds, trains and evaluates the models | H | H | Yes, as administrator |

:::

**Personas.** Both personas are hypothetical. They were built from documents and trials of analogues, not from interviews.

- *Dr. Anna Weber, data curator at a public exoplanet archive.* She maintains the tables of planet parameters and takes values from peer-reviewed papers. She needs parameters with a stated method, traceable to the spectrum and the model version. She fears publishing numbers that later prove unreliable.
- *Tom Novak, doctoral student preparing for Ariel.* He runs TauREx on a workstation and wants to screen hundreds of simulated targets. He needs a first result in seconds and a clear warning when it should not be trusted. He fears error bars that are too small and that he cannot recognise as such.

:::table tbl:assumptions Assumptions and constraints

| ID | Statement | Consequence |
|:----|:------------------------------------------------------|:-----------------------------------------|
| A1 | The final semester and the pre-defence set fixed deadlines | MoSCoW defines the cut order: Could first, then Should |
| A2 | No graphics processors of the university are available | Small models, inference on an ordinary processor |
| A3 | ABC is open under CC BY 4.0; the Ariel Data Challenge data are non-commercial and may not be redistributed. The data sources were refined after the topic had been approved, in agreement with the supervisor (29 October 2026) | Non-commercial platform; restricted data are never exported |
| A4 | The nested-sampling posteriors of ABC are a valid reference; all data are simulated | Results on real observations may differ; the reliability flag is mandatory |
| A5 | The needs of users were derived from documents, trials and written questions, not from interviews | Personas remain hypothetical; see risk R6 |
| A6 | The NASA Exoplanet Archive accepts only reduced data and parameters from peer-reviewed, accepted publications [@nasa2025contribute] | Results reach the archive through papers; K4 measures publication-ready records |

:::
