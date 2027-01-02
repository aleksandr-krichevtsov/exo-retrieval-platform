# INTRODUCTION

**Relevance and problem.** Exoplanet science is moving from single objects to large samples. The James Webb Space Telescope (JWST) already delivers transmission spectra in which molecules can be identified, such as carbon dioxide on the gas giant WASP-39 b [@jwst2023co2]. The Ariel mission of the European Space Agency (ESA) is planned to observe about 1,000 exoplanets [@esa2022ariel]; its launch is now expected in 2031 [@cowan2026ariel].

Turning a spectrum into temperature and molecular abundances is called *atmospheric retrieval*. It is usually done by Bayesian sampling, which computes tens to hundreds of thousands of physical models for every spectrum; for a transit spectrum this takes from about 10 minutes to several hours [@ardevol2022cnn, secs. 1, 6]. In a harder benchmark, with an emission spectrum and 16 parameters, one retrieval took about 134 hours on 440 processors [@vasist2023npe, 7]. Retrieval scientists therefore cannot process survey-size samples fast enough. The results are also hard to compare, reproduce and reuse: the NASA Exoplanet Archive, for example, links each value to its paper, but does not mark values that come from a retrieval.^[NASA Exoplanet Archive Helpdesk, e-mail message to the author, November 12, 2026.]

**Object and subject.** The object of the study is the process of exoplanet atmospheric retrieval from transit observations, up to the publication of its results. The subject is its automation: replacing the slow sampling step with a neural surrogate model (a network trained to imitate its result) and storing the results with full provenance.

**Goal.** To test whether a neural surrogate model can recover exoplanet atmospheric parameters from transit spectra with accuracy and uncertainty calibration comparable to classical Bayesian retrieval, at substantially lower computational cost.

**Objectives:**

1. Analyse the existing retrieval methods and prepare the data with leakage-free training, validation and test splits.
2. Develop a neural surrogate model "spectrum → atmospheric parameters" with uncertainty estimates and compare it with nested sampling, the classical Bayesian algorithm, in accuracy, calibration and computing time.
3. Develop a model that extracts the spectrum and its uncertainties from instrument data and compare it with classical detrending (removal of instrument effects).
4. Evaluate reliability: detection of inputs outside the training distribution, the effect of dataset shift between simulators, and an end-to-end check of the two stages.
5. Implement a prototype platform for public archives: a registry of retrieval results with model configuration and data provenance.

Work on instrument data (objective 3 and, in objective 4, dataset shift and the end-to-end check) had a lower priority and was deferred (@@sec:scope, section 4).

**Research question and hypotheses.** Can a neural surrogate trained on simulated spectra serve as a fast first pass before nested sampling, and does it show where it fails? Four hypotheses were fixed on 5 December 2026, before any model was trained; one amendment, made the same day (section 3), sets the noise in H2:

- H1, agreement: for each of six parameters, the median differs from that of nested sampling by at most 1σ of the nested-sampling result on average.
- H2, calibration: for each parameter, on spectra with simulated noise, the 68% and 95% intervals contain the true value in 68% and 95% of cases, within ±5 percentage points.
- H3, reliability: at least 90% of unusual spectra are flagged, with at most 5% false flags on ordinary ones.
- H4, speed: the median time per spectrum is at most 1 second on one processor core.

A criterion that is not met is reported as a result.

**Methods.** The requirements were gathered by document analysis, hands-on trials of analogues, analysis of datasets, consultations with the supervisor and a written enquiry to the NASA Exoplanet Archive, without interviews. The model was built by neural posterior estimation (a network learns the distribution of the parameters from simulated examples) and compared with nested sampling and simpler models on spectra kept aside from training. The platform was developed iteratively and checked by automated and manual tests and by a small test with users. @@app:statements states how tools of artificial intelligence were used.

**Scientific and practical significance.** The scientific contribution is a comparison with criteria fixed in advance that reports agreement, calibration and failure detection for every parameter, on planets the model has never seen. The practical result is an open-source platform: scientists can screen many spectra on an ordinary processor and learn which of them need nested sampling, and archive curators receive machine-readable records that state how each value was obtained.
