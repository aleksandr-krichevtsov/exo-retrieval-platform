::: {custom-style="Front Heading"}
ABSTRACT
:::

::: {custom-style="Front Line"}
Aleksandr Krichevtsov
:::

::: {custom-style="Front Line"}
Neural Surrogate Models for Exoplanet Atmospheric Retrieval from Transit Spectra: A Comparison with Classical Bayesian Inference
:::

::: {custom-style="Front Text"}
Keywords: *exoplanet atmospheres, atmospheric retrieval, neural posterior estimation, uncertainty calibration, scientific web platform*
:::

::: {custom-style="Front Text"}
The object of the project is the process of exoplanet atmospheric retrieval from transit observations, up to the publication of its results. The subject is its automation by a neural surrogate model and a registry with provenance. The goal is to test whether such a model can recover atmospheric parameters with accuracy and calibration comparable to classical Bayesian retrieval at a much lower cost. Main objectives: to analyse the methods and prepare the data; to develop the surrogate and compare it with nested sampling; to extract spectra from instrument data; to evaluate reliability; to implement a platform for archives.

The requirements were gathered by document analysis, trials of analogues and a written enquiry to an archive. An ensemble of five normalizing flows was trained on the ABC database of simulated Ariel spectra, split by planet, with criteria fixed in advance.

On 2,202 unseen spectra, the surrogate agrees with nested sampling within 1σ for five gases, but not for the temperature (2.89σ). Its intervals are calibrated on noisy spectra, 99.66% of unusual inputs are flagged, and an estimate takes 0.18 seconds on one processor core. The deployed platform of eight services processed 1,000 spectra in 4.3 minutes; 95.5% of the records were ready for publication. Extraction from instrument data was deferred, and all data are simulated. The surrogate suits a fast first pass; flagged spectra and the temperature need nested sampling.
:::
