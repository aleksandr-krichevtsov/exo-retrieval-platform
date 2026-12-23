# Sources and their consequences for the requirements {.appendix #app:sources}

@@tbl:sources gives for each source the finding that matters here and its consequence.

:::table tbl:sources Sources, key findings and consequences

| Source | Key finding | Consequence for the project |
|:---------------------------|:---------------------------------------------|:-------------------------------------|
| Barstow et al. 2020 [@barstow2020comparison] | Three retrieval codes generally agree within 1σ, but deviate from the true input by several σ for spectra with errors of about 30 parts per million | Keep nested sampling as the reference; report agreement, not only error |
| Al-Refaie et al. 2021 [@alrefaie2021taurex] | TauREx 3: open-source framework; the user supplies opacity data | A classical baseline exists; opacity data are an entry barrier |
| Zhang et al. 2019 [@zhang2019platon] | PLATON: a typical retrieval takes minutes on an ordinary desktop computer | Fast classical codes exist, but each spectrum is still a separate sampling run |
| Ardévol Martínez et al. 2022 [@ardevol2022cnn] | A convolutional network retrieves a spectrum in about 1 second on a laptop; sampling needs tens to hundreds of thousands of forward models | Inference must run without a graphics processor |
| Vasist et al. 2023 [@vasist2023npe] | Neural posterior estimation is about 4,000 times faster than nested sampling over 1,000 retrievals | The speed target is realistic |
| Cranmer et al. 2020 [@cranmer2020frontier] | Simulation-based inference pays the cost once, in simulation and training | Separate training from inference in the architecture |
| Hermans et al. 2022 [@hermans2022trust] | All tested algorithms can give overconfident posteriors; ensembles reduce the problem | Measure and report calibration; consider an ensemble |
| Gebhard et al. 2025 [@gebhard2025flow] | Flow matching handles different noise levels; importance sampling can verify the results | Train for different noise levels; importance sampling is a possible extension |
| Changeat and Yip 2023 [@changeat2023abc] | ABC database: 105,887 simulated Ariel spectra, 26,109 with nested-sampling posteriors, six parameters | Main training data and ready reference posteriors |
| Mugnai et al. 2026 [@mugnai2026public] | Public instrument-level simulations; warning about dataset shift | Flagging of unusual inputs is a requirement, not an option |
| Ariel Data Challenge 2025 [@kaggle2025adc] | Detector time series for 1,100 training planets; redistribution forbidden | Data for signal extraction; the platform never publishes them |
| Cottaar 2025 [@cottaar2025first] | The winning solution is Bayesian and needed calibration factors | Classical methods are a strong baseline; calibration is critical |
| Schleich et al. 2025 [@schleich2025knobs] | Different reductions of one observation change some posteriors | Store the provenance of the spectrum with every result |
| NASA Exoplanet Archive [@nasa2025spectra; @nasa2025contribute] | Publishes spectra and parameters from peer-reviewed papers; describes no retrieved posteriors | Produce publication-ready records for papers |
| Wilkinson et al. 2016 [@wilkinson2016fair] | FAIR principles, with emphasis on use by machines | Identifiers, metadata and machine-readable export |
| Moreau and Missier 2013 [@moreau2013prov] | PROV data model: entities, activities and agents | Structure of the provenance record |

:::
