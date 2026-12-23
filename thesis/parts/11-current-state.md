# ANALYTICAL PART

## Current state of the process {#sec:current}

Atmospheric retrieval infers the properties of an atmosphere (molecular abundances, temperature, clouds) from an observed spectrum. It is an inverse problem. A *forward model* computes the spectrum that a given atmosphere would produce, and a sampling algorithm, such as nested sampling, searches for the parameter values whose spectra match the observation. The result is a *posterior distribution*: it shows which values are plausible and how certain they are.

@@fig:asis shows the process today. An observation team records a transit: the planet passes in front of its star, and its atmosphere absorbs part of the starlight. A data reduction specialist converts the detector frames into a transit (transmission) spectrum, that is, transit depth against wavelength with uncertainties. A retrieval scientist chooses the forward model, the opacity data (how strongly each gas absorbs at each wavelength) and the prior ranges, runs the sampler on a workstation or a cluster and inspects the fit. If the model is inadequate, the whole retrieval is repeated. Finally, the results are published in a paper, and the spectrum is deposited in a public archive.

:::figure fig:asis as-is-process.png 17cm
Current process of atmospheric retrieval and its problem points P1–P5
:::

Time and data are lost at five points:

- **P1. The process does not scale.** Spectra are retrieved one at a time, while Ariel alone is planned to observe about 1,000 exoplanets in four years [@esa2022ariel].
- **P2. Large runs need a cluster.** For the benchmark mentioned in the Introduction, 1,000 retrievals would take about 15 years on 440 processors [@vasist2023npe, 7].
- **P3. Each retrieval is slow.** A transmission spectrum takes from about 10 minutes to several hours [@ardevol2022cnn, sec. 6]. Even the lower value means about 167 hours for 1,000 spectra.
- **P4. Every change means a full re-run.** Results depend on the code and on the data reduction. Three retrieval codes generally agree within 1σ, but for spectra with errors of about 30 parts per million they disagreed, and retrieved values were wrong by several σ [@barstow2020comparison]. Three reductions of one JWST observation gave results that generally agreed within their 95% intervals, but the posteriors of sulphur dioxide and acetylene differed in shape [@schleich2025knobs, 10]. Every such check repeats the cost of P3.
- **P5. Results are hard to reuse.** The NASA Exoplanet Archive publishes spectra, and its documentation describes no retrieved parameters or posteriors [@nasa2025spectra]. The archive takes some retrieved values, such as masses and radii, from papers as general planet parameters, without a flag that they come from a retrieval.^[NASA Exoplanet Archive Helpdesk, e-mail message, November 12, 2026.]

The target process adds a fast first pass. A neural surrogate, trained once on simulated spectra, returns the parameters with uncertainties in about a second. Each result carries a reliability flag and is stored with its provenance. Nested sampling remains the reference and the recommended next step for flagged spectra.
