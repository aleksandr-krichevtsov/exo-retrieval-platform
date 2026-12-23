## Analysis of analogues {#sec:analogues}

The planned platform combines three functions: fast retrieval, reliability reporting and a registry with provenance. No product with all three was found, so analogues were chosen for each function. No commercial software for exoplanet retrieval was found; Weights & Biases represents commercial products for the registry.

The analogues were tried on 30 October 2026. For one simulated Ariel-like spectrum with four free parameters, TauREx 3 needed 3,195 forward models and 14.3 minutes on one processor core, after a download of about 390 MB of opacity data. PLATON was installed but not run, because it requires about 10 GB of such data. On a simple analytic model, neural posterior estimation needed 125 seconds of training and then about 0.1 seconds per spectrum; nested sampling needed 3.7 seconds. @@tbl:analogues gives the comparison by function, and @@app:analogues the full table and the details of the trials.

:::table tbl:analogues Analogues and the functions they cover

| Analogue | Time per spectrum | Uncertainty | Reliability flag | Registry with provenance |
|:---------------------|:-----------------|:-------------|:-------------|:-------------|
| TauREx 3, PLATON | Minutes to hours | Full posterior | No | No |
| Neural posterior estimation (sbi library) | About 0.1 s after training | Approximate posterior | No | No |
| Winner of the Ariel Data Challenge 2025 | 9-hour limit for the whole test set | Spectrum ± σ | No | No |
| NASA Exoplanet Archive | – | Errors of spectra | No | Spectra with references |
| MLflow, Weights & Biases | – | – | No | Runs and models only |
| **Planned platform** | **Up to 1 s** | **Approximate posterior** | **For every result** | **Spectrum, model, run, parameters** |

:::

Four gaps remain. No analogue gives both a fast answer and a measured reliability. None tells the user that an input lies outside the conditions for which the method was built. Tracking platforms store runs, but have no notion of a spectrum or a posterior. The classical codes demand large opacity data before the first run; a trained surrogate does not need them.
