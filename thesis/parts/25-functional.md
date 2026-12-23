## Functional requirements {#sec:functional}

The backlog has six epics and 21 user stories: 11 Must, 7 Should and 3 Could (@@tbl:epics). @@app:backlog contains all stories with acceptance criteria.

:::table tbl:epics Epics, priorities and traceability

| Epic | Purpose | Priority | Goal, KPI |
|:---------------------------|:------------------------------------------------|:---------|:----------|
| EP1 Data preparation | Versioned datasets with sources, licences and fixed splits | Must | BG2, BG3 |
| EP2 Fast retrieval | Parameters with intervals for single spectra and batches | Must | BG2, K1 |
| EP3 Signal extraction | Spectrum and uncertainties from instrument data | Should | BG4 |
| EP4 Reliability reporting | Agreement, calibration and a flag for every result | Must | BG3, K2, K3 |
| EP5 Results registry | Results with provenance, search, roles and private results | Must | BG1, K4 |
| EP6 Archive export and views | Machine-readable export, plots, public pages | Must | BG1, K4 |

:::

Two stories carry the main value of the platform.

**US-2.1 (Must).** As a retrieval scientist, I want to upload one transmission spectrum and receive the parameters with credible intervals, so that I get a first-pass result in about a second instead of a sampling run.
*Given* a spectrum on the wavelength grid of the ABC data, *when* I submit it, *then* the platform returns the median and the 68% and 95% intervals of all six parameters with a reliability flag, with an inference time of at most 1 second, and shows the plots.

**US-4.2 (Must).** As a retrieval scientist, I want every result to carry a reliability flag, so that I know when a fast result must be checked by full nested sampling.
*Given* a benchmark of spectra with tripled noise or with transit depths outside the training range, *when* it is processed, *then* at least 90% of them are marked "out of distribution", with the reason and the advice to run nested sampling, and at most 5% of ordinary spectra.

Two functions come from the approved topic application rather than from the backlog. The AI assistant answers questions about methods and the user's own results, with sources, in less than 10 seconds. Real-time analytics shows the state of the processing pipeline with a delay of at most 2 seconds.

## Use case scenarios {#sec:usecases}

Two scenarios are central; @@app:usecases gives them in full with a sequence diagram.

**UC-1. Retrieve parameters for a spectrum.** Actor: a signed-in researcher. (1) The user uploads a spectrum file. (2) The system checks the format and the wavelength grid. (3) It runs the surrogate and computes the flag. (4) It stores the result with its provenance. (5) It shows the parameters, intervals, plots and the flag. *Alternative A1:* the file is invalid; the system shows the error and the expected format and stores nothing. *Alternative A2:* the input is out of distribution; the result is stored and shown with the flag, the reason and the advice.

**UC-2. Prepare results for a paper.** Actor: a curator. The user searches the shared results and requests an export of some of them. The system checks the licence of every source dataset and creates a CSV file with values and a JSON file with provenance. Results based on restricted data are refused, and the terms are shown.
