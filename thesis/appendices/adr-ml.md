# Machine learning: decision record and checklist {.appendix #app:adr-ml}

**Status.** Accepted. Protocol fixed and amended on 5 December 2026, the amendment approved on 8 December, before any training; model released on 11 December 2026.

**Context.** Nested sampling needs minutes to hours for one spectrum, so a survey of about 1,000 planets cannot be processed on ordinary processors (P1–P3). A fast estimate is useful only if its uncertainty can be trusted (BG3). Four constraints applied: a personal computer with one graphics card for training, inference on a processor (NFR-8), simulated data only, and users who upload nothing but a spectrum with its errors. A trial on 30 October 2026 had shown that the planned type of network is fast enough: a median of 0.06 seconds per spectrum on one processor thread, 0.12 seconds for five networks. The trial used artificial training data and therefore said nothing about accuracy.

**Decision.** The surrogate is an ensemble of five masked autoregressive flows trained on the ABC database (M4). Each spectrum is turned into 106 input values: the shape of the spectrum (52 values, normalised for each spectrum), its mean depth and its contrast (2), and the error of each bin relative to the contrast (52). In every pass of the training, new random noise is added according to the error bars. The five flows together give 2,000 samples of the joint posterior of six parameters, from which the medians and intervals are computed. A separate detector sets the reliability flag: it checks whether the mean depth and the noise level lie inside the training range, and measures the distance of the 106 values from the training data (Mahalanobis distance; the limit is the 95th percentile of the validation set). For the platform, the trained networks are exported to a file that needs only NumPy.

@@tbl:ml-alt lists the alternatives, @@tbl:ml-dev the deviations and the amendment, @@tbl:ml-err the errors and @@tbl:ml-check the requirements of the criterion.

:::table tbl:ml-alt Alternatives for the surrogate

| Alternative | Advantage | Disadvantage | Why not chosen |
|:-----------------|:----------------|:-------------------|:-------------------|
| Gradient-boosted trees (M1) | Simple, no graphics card | No joint posterior; largest errors of the trained models | K2(a) of 6.63 for the temperature and 1.24 for ammonia |
| Network with independent Gaussian outputs (M2) | Fast; medians as close to nested sampling as those of M4 | Cannot describe skewed or related parameters | Worse validation score: −1.56 against −2.43 |
| One flow (M3) | A fifth of the computing time | Slightly worse than the ensemble for every parameter | Validation score −2.28; the difference exceeded the limit of 1% fixed in advance |
| Training on the original spectra without noise | Temperature within 0.69σ | Fails as soon as noise is present: the 95% intervals contained the truth in 6–11% of the cases | Real spectra always contain noise |
| Stellar and planetary values as additional input | Temperature within 0.23σ on noisy spectra | The user must know nine values of the star and planet; intervals too narrow on clean spectra | Kept as an extension |
| Model with 8-bit numbers | 129 instead of 181 ms per spectrum | Needs PyTorch on the server; agreement slightly worse | The target of 1 second is met without it |

:::

:::table tbl:ml-dev Deviations from the business analysis (D1–D4) and amendment of the protocol (D5)

| No | Planned | Done | Reason |
|:----|:------------------------|:------------------------------|:----------------------------|
| D1 | K3b on the official test set | Not measured; K2 repeated on 3,529 spectra of other planets | The test set is not part of the public release, and its reference results are not public |
| D2 | Split by spectrum (US-1.1) | Split by planet | 91,392 spectra share 5,539 planets; a split by spectrum would show test planets to the model |
| D3 | – | 313 unphysical spectra removed (311 of the main set, 2 of the additional one) | Impossible simulated values |
| D4 | 2,997 test spectra | Not available | See D1 |
| D5 | Training and H2 on the given spectra | Noise added in training; H2 judged on noisy spectra | The spectra contain error bars but no noise |

:::

:::table tbl:ml-err Errors against the true values, 2,202 held-out spectra: mean absolute error / root mean square error

| Parameter | M0 (mean of the training data) | M4, no noise | M4, with noise | Nested sampling, no noise |
|:------------------|:-------------------|:-------------------|:-------------------|:-------------------|
| Temperature, K | 521.5 / 693.7 | 44.0 / 108.7 | 73.5 / 149.3 | 2.8 / 6.4 |
| H~2~O, log10 | 1.512 / 1.740 | 0.258 / 0.430 | 0.381 / 0.594 | 0.609 / 0.969 |
| CO~2~, log10 | 1.252 / 1.440 | 0.120 / 0.194 | 0.238 / 0.337 | 0.245 / 0.474 |
| CH~4~, log10 | 1.450 / 1.687 | 0.178 / 0.334 | 0.266 / 0.455 | 0.464 / 0.829 |
| CO, log10 | 0.750 / 0.866 | 0.238 / 0.347 | 0.384 / 0.509 | 0.898 / 1.364 |
| NH~3~, log10 | 1.243 / 1.441 | 0.329 / 0.522 | 0.412 / 0.628 | 0.775 / 1.135 |

:::

For the gases, the medians of M4 lie closer to the true values than those of nested sampling, for the temperature much farther. The reference is therefore not exact either: for CO its mean error is larger than that of M0, which ignores the spectrum. The reason was not examined. Agreement with nested sampling (H1) and closeness to the truth are two different questions.

**Consequences.** *Positive:* one spectrum takes a fraction of a second on one processor core; the intervals are calibrated on noisy spectra; unusual inputs are flagged. *Negative:* the temperature misses the limit of H1; the five flows need five times the computing time of one. *Neutral:* nested sampling stays the reference and the advised method for flagged spectra.

@@tbl:ml-lim lists the known limitations.

:::table tbl:ml-lim Known limitations of the surrogate

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| The temperature differs from nested sampling by more than 1σ (H1) | The estimate suits only a first pass | Optional stellar and planetary input |
| One simulator with simplified atmospheres: one temperature, no star spots | Accuracy on real observations is unknown | Training spectra with clouds, temperature profiles and star spots |
| Where the signal of a gas is weaker than the noise, the posterior repeats the training range | The result is only an upper limit | A note beside such results |
| The flag does not say which of the two checks failed | The user sees only the distance and the limit | An additional field in the message |

:::

**Data and ethics.** The data contain no personal information. The main ethical risk is that a fast estimate is taken for a measurement. Every result therefore carries intervals, the flag, the model version and the origin of the data.

{{paths}} The detailed documentation is in docs/ml/README.md. The training runs were tracked with MLflow on the author's computer; the repository contains the exported list of 37 runs.

:::table tbl:ml-check Requirements of the criterion Machine Learning

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: modern method and framework | Met | ml/exo_ml/flows.py, models.py (PyTorch, scikit-learn) | Read the two files |
| At least 1,000 described records, three splits, source justified | Met | docs/ml/data.md, data-manifest.json; ml/exo_ml/splits.py | Tests in ml/tests/test_data_and_splits.py |
| Cleaning, scaling, features, each justified by its effect | Partly | ml/exo_ml/features.py; docs/ml/README.md, section 3 | The effect of the noise and of extra inputs was measured; cleaning and the choice of features were not varied separately |
| Trained model, hyperparameters, metrics, learning curves | Met | docs/ml/evidence/hpo_results.json, heldout_evaluation.json; figure 1 in docs/ml/figures | Compare with @@tbl:mlresults |
| Interface for predictions | Met | Web interface; services/inference/api.py; ml/exo_ml/cli.py | Upload docs/ml/examples/abc_heldout_planet_4.csv |
| Structured logs of input and output, handling of errors | Met | services/inference/service.py | One log line per run; tests in test_api.py |
| Git history, instructions, short report | Met | docs/ml/README.md, model-card.md | Follow section 10 of the README |
| Maximum: web service with metrics | Met | services/inference; ml/scripts/demo_app.py | Start the demonstration page |
| Optimised hyperparameters, several models compared | Met | ml/scripts/run_experiments.py; hpo_results.json | 22 automatic trials, five models |
| Tracking of experiments | Met | ml/exo_ml/tracking.py; docs/ml/evidence/mlflow-runs.txt | List of 37 runs |
| Tests and delivery in the pipeline, model and code in step | Met | ci.yml, job ml; ml/scripts/check_model_sync.py | Run the script: it compares hashes and versions |
| Faster inference, measured before and after | Met | docs/ml/evidence/latency_optimization.json | 260 ms before, 181 ms after |
| Explanation of the model, bias and ethics | Met | ml/exo_ml/explain.py; docs/ml/README.md, sections 8–9 | shap_attribution.json |
| Coverage of at least 70% | Met | Training code: {{ml_tests}} tests, {{ml_cov}}; service: {{inf_tests}} tests, {{inf_cov}} | coverage report in ml and services/inference |
| Meaningful figures, working demonstration | Met | docs/ml/figures; the platform | Seven figures, drawn from the evidence files |
| Approaches compared, future work named | Met | @@tbl:ml-alt | Paired Wilcoxon test of M4 against M3 in heldout_evaluation.json |

:::
