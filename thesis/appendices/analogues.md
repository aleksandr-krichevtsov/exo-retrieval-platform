# Comparison of analogues {.appendix .landscape #app:analogues}

@@tbl:analogues-full compares the analogues by nine criteria.

:::table tbl:analogues-full Full comparison of the analogues

| Criterion | TauREx 3 | PLATON | Neural posterior estimation (sbi) | Winner of the Ariel Data Challenge 2025 | NASA Exoplanet Archive | MLflow | Weights & Biases |
|:------------|:-------------|:-------------|:--------------|:--------------|:--------------|:------------|:------------|
| Type, licence | Retrieval code, BSD | Retrieval code, GPL-3.0 | Library, Apache-2.0 | Public competition code | Public archive service | Tracking platform, Apache-2.0 | Commercial tracking platform with a free academic tier |
| Input | Spectrum | Spectrum | Spectrum | Instrument time series | – | Any run | Any run |
| Time per spectrum | 14.3 min in the trial; about 10 min to hours in the literature | Minutes on an ordinary desktop computer | About 0.1 s after training (simple model) | 9-hour limit for the whole test set | – | – | – |
| Uncertainty | Full posterior | Full posterior | Approximate posterior | Spectrum ± σ | Errors of spectra | – | – |
| Reliability | Manual check of convergence | Manual check of convergence | None by default | Calibration factors after fitting | – | – | – |
| Entry barrier | Opacity files, about 390 MB for H₂O and H₂–H₂ | Opacity archive, about 10 GB | Training data | 264 GB of data, rules of the challenge | None | Local installation | Account |
| Registry with provenance | No, output files | No, output files | No | No | Spectra with references | Runs and models without a schema for spectra | Runs with lineage, without a schema for spectra |
| Record ready for publication | No | No | No | No | Spectra only | No | No |
| How it was tried | Full retrieval | Installed, not run | Trial on a simple model | Write-up reviewed | Used in the browser | Six runs logged | Documentation only |

:::

**Details of the trials (30 October 2026).** The trials were carried out under the author's direction; the tool Claude ran the commands and made the screenshots (see the statement on the use of AI tools).

- *TauREx 3, version 3.3.2* [@alrefaie2021taurex]. Without opacity data the program stops with the message "No active absorbing molecules". After the water cross-sections of the ExoMol project [@chubb2021exomolop; @polyansky2018water] and the hydrogen absorption data of HITRAN [@terragni2025cia] had been downloaded, a full retrieval was run (@@fig:taurex). The spectrum was simulated: 52 bins, 1.1–7.8 µm, errors of 50 parts per million, four free parameters. Nested sampling with 100 live points (points that the algorithm keeps at a time; a fast setting) needed 3,195 forward models and 14.3 minutes on one processor core. All four parameters were recovered within 1σ.
- *PLATON, version 6.3* [@zhang2019platon]. The opacity archive could not be transferred in the available time.
- *Nested sampling and neural posterior estimation* on an analytic model with three parameters, with the libraries dynesty [@speagle2020dynesty] and sbi [@tejero2020sbi]. Nested sampling needed 20,496 likelihood evaluations (3.7 s) for one spectrum. The neural method needed 125 s of training and then about 0.1 s per spectrum. The posteriors were close to each other.
- *NASA Exoplanet Archive* [@nasa2025spectra]. The spectroscopy table contained 1,875 spectra, 31 of them for WASP-39 b, without retrieved parameters.
- *Ariel Data Challenge 2025* [@cottaar2025first]. The solution was not run again, because it needs 264 GB of data.
- *MLflow, version 3.17.2* [@mlflow2026], was installed locally; *Weights & Biases* [@coreweave2026wandb] was assessed from the documentation of the vendor.

:::figure fig:taurex taurex-trial.png 17cm
TauREx 3 trial: the simulated spectrum and the retrieved parameters
:::
