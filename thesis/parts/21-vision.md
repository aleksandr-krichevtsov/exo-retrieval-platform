# SYSTEM REQUIREMENTS

## Vision, goals and key performance indicators {#sec:vision}

**Vision.** For public exoplanet archives and their users, the platform turns a transit spectrum into atmospheric parameters with uncertainties in about a second, reports how far each result can be trusted, and stores it with full provenance, ready for a peer-reviewed paper and, through it, for an archive.

Four business goals follow from the problems:

- BG1: make retrieved parameters publication-ready, with uncertainties, method and provenance (P4, P5);
- BG2: make a first-pass retrieval cheap enough for survey-size samples on ordinary processors (P1–P3, P8);
- BG3: make fast results trustworthy (P6, P7);
- BG4, lower priority: extract the spectrum from instrument data in a reproducible way (P9).

:::table tbl:kpi Key performance indicators

| KPI and goal | How it is measured | Baseline | Target |
|:----------------|:-------------------------------------|:---------------------------|:------------------|
| K1 Survey turnaround (BG2) | Time from submitting 1,000 held-out spectra to stored results, deployed platform, one processor core | About 238 hours: 1,000 × 14.3 min of the TauREx trial (four parameters, a lower bound) | ≤ 20 min |
| K2 Agreement and calibration (BG3) | For each parameter: (a) mean of \|median of the surrogate − median of nested sampling\| / σ of nested sampling; (b) coverage of the 68% and 95% intervals | (a) Prediction by the mean of the training data; (b) coverage of nested sampling itself | (a) ≤ 1.0; (b) within ±5 percentage points |
| K3 Detection of unusual inputs (BG3) | Share of a benchmark of unusual spectra that is flagged; share of ordinary spectra flagged by mistake | 0%: no analogue flags its results | ≥ 90%; ≤ 5% |
| K4 Publication-ready share (BG1) | Share of the 1,000 spectra of K1 that receive a complete, valid record for publication, marked as inside the training domain | 0%: no analogue produces such a record | ≥ 90% |

:::

K1 and K4 in @@tbl:kpi express value for users: the time for a survey sample and the share of results ready for a paper. K2 and K3 express trust and correspond to H1–H3. A second part of K3, K3b, was planned on the official test set of the ABC database, which contains unseen planets and atmospheres with another type of chemistry. The reference results of this set are not public [@adc2022data], so K3b cannot be measured, and K3 rests on a benchmark built by the author. Unseen planets are still covered: before any evaluation, 3,529 spectra of planets that do not occur in the training data were added as a second test of K2.

## Stakeholders and users {#sec:stakeholders}

The primary stakeholder, agreed with the supervisor, is the operator of a public archive, who decides whether published parameters are taken into the catalogue. Retrieval scientists need fast and trustworthy values for many spectra. The system has three roles. A *researcher* uploads spectra and sees only their own results until they share them. A *curator* searches shared results and exports them. An *administrator* is responsible for models, datasets and users. Visitors without an account can open only the public pages of published results. @@app:stakeholders contains all stakeholders, two personas and the assumptions.

## Project scope {#sec:scope}

**In scope:** the ABC data with fixed splits; the surrogate for single spectra and batches; the calibration report and the reliability flag; the registry with provenance; export and a web interface; deployment with a public address. The approved topic application adds an AI assistant and real-time analytics.

**Out of scope:** a production service for real observations, new forward models, emission and direct-imaging spectra, integration into the internal systems of an archive, commercial use, and redistribution of the challenge data.

Priorities follow the MoSCoW method (Must, Should, Could, Won't). If time is short, Could stories are dropped first, then Should stories, starting with signal extraction (EP3). This rule was applied: EP3 was deferred. Two constraints shaped the work most: one developer with a fixed deadline, and simulated data only, so results on real observations may differ.

## Solution concept {#sec:concept}

The solution is a web platform around a neural surrogate (@@fig:context). A catalogue records the source and licence of every dataset and the calibration of every model version. The inference part runs a model, trained offline, on an ordinary processor and computes the reliability flag. The registry stores each result with a provenance record that follows W3C PROV [@moreau2013prov]: the spectrum and the model are *entities*, the run is an *activity*, the user or service is an *agent*. Results leave the platform as CSV and JSON files.

Two alternatives were rejected. *Classical retrieval as a service* (TauREx behind a job queue) gives reference-quality posteriors, but at 14.3 minutes per spectrum it cannot reach K1. *One network from instrument data directly to parameters* would avoid the separate extraction step, but the instrument data of the Ariel Data Challenge come without atmospheric parameters [@kaggle2025adc], and there would be no intermediate spectrum to check.

:::figure fig:context context-diagram.png 17cm
Context of the platform: users, main functions and external systems
:::
