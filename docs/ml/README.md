# Machine Learning — Neural Surrogate for Exoplanet Atmospheric Retrieval (Criterion 10)

**Status:** implemented, trained on GPU, evaluated once on locked held-out and independent splits, integrated into `services/inference` (`MODEL_BACKEND=surrogate`) and covered by automated CI gates · **Date:** 9 December 2026 · **Deployed artifact:** `services/inference/models/surrogate-abc-v1.npz` (`surrogate-maf5-0.1.0`, SHA-256 `abf5d7d31195eb137c40ce127b4cca723c79aa51a29f4bfa6477623efeec1618`).

This document reports the pre-registered comparative study of neural posterior estimation (NPE) against classical nested-sampling Bayesian retrieval on the **Atmospheric Big Challenge (ABC)** database ([Changeat & Yip 2023](https://doi.org/10.1093/rasti/rzad001); Zenodo [6770103](https://doi.org/10.5281/zenodo.6770103), CC BY 4.0) and shows how every requirement of the Machine Learning rubric, the Business Analysis (KPIs K1–K3, US-1.1, US-2.1, US-4.1–US-4.4, NFR-1) and the topic application is met and verified.

---

## 1. Claimed → where → how to check

### Minimum requirements (grade 5)

| Rubric requirement | Claimed & where in the repository | How to check |
|---|---|---|
| Modern ML method (Scikit-learn / PyTorch) | PyTorch 2.6 Conditional Masked Autoregressive Flow (`ml/exo_ml/flows.py`), Residual Gaussian MLP (`ml/exo_ml/models.py`) and Scikit-learn 1.9 `HistGradientBoostingRegressor` quantile trees (`ml/exo_ml/models.py`) | `ml/exo_ml/flows.py`, `ml/exo_ml/models.py` |
| Described dataset ≥ 1,000 records, train/val/test splits, source justified | **105,703** cleaned ABC transit spectra (91,081 Level-2 + 14,622 `level1_only`, 52 Ariel wavelength bins 0.55–7.28 µm, 6 atmospheric parameters, 26,075 with MultiNest nested-sampling posteriors); leakage-free split by star–planet configuration (`train` 73,808 / `val` 8,086 / `heldout` 9,187 + independent `level1_only` 3,529); SHA-256 manifest in [data-manifest.json](data-manifest.json) and audit in [data.md](data.md) | Read [data.md](data.md) and [data-manifest.json](data-manifest.json) |
| Data cleaning, scaling, feature extraction documented & justified by impact | Physical cleaning (311 Level-2 and 2 Level-1 unphysical spectra removed); 106-D domain-specific representation (52 self-normalised shape bins + 2 log10 scale scalars + 52 log10 relative-noise bins) + training `FeatureScaler` (`ml/exo_ml/features.py`); impact measured via two ablations (dynamic noise augmentation lifts noisy 95 % coverage from `6.4–10.9 %` to `95.0–96.6 %`; adding 9 stellar/planetary values drops temperature K2(a) from `2.890` to `0.303`). The cleaning removes unphysical simulations by definition, and the 106-D representation was chosen by design (§3.1); neither was ablated separately | [§3 Preprocessing & ablations](#3-preprocessing-feature-extraction-and-ablations); `ml/exo_ml/features.py` |
| Train model, explain hyperparameters, evaluate with suitable metrics & learning curves | Five models M0–M4 compared on identical splits across 5 training seeds with 1,000-resample 95 % bootstrap CIs: K2(a) agreement vs nested sampling, 68 % & 95 % credible-interval coverage, PIT histograms, analytical NLL, MAE, RMSE, paired Wilcoxon signed-rank test with Holm correction, and 5-seed learning curves ([figures/fig1_hpo_and_learning_curves.png](figures/fig1_hpo_and_learning_curves.png)) | [§4–§5 Models, HPO & evaluation](#4-models-hyperparameter-optimisation-and-model-selection); [evidence/heldout_evaluation.json](evidence/heldout_evaluation.json) |
| Interface to interact with the trained model (CLI, API, web app) | 1) CLI: `python -m exo_ml.cli predict` (`ml/exo_ml/cli.py`); 2) Production FastAPI service: `POST /infer` & `GET /model` (`services/inference/surrogate_backend.py`, `MODEL_BACKEND=surrogate`); 3) Standalone interactive web demo: `python ml/scripts/demo_app.py`; 4) Full microservices platform (`db/scripts/load-abc-model.sh`, `MODEL_BACKEND=surrogate`): end-to-end check `ml/scripts/platform_surrogate_check.sh` — upload through the gateway, job over RabbitMQ, result with 6 parameters and provenance in the registry (13 passed, 0 failed, [evidence/platform-surrogate-check.txt](evidence/platform-surrogate-check.txt)) | Run `cd ml && python -m exo_ml.cli predict --bundle ../services/inference/models/surrogate-abc-v1.npz --input ../docs/ml/examples/abc_heldout_planet_4.csv` |
| Structured logging of model input/output & runtime exception handling | JSON log lines: `ml/exo_ml/cli.py` per prediction; `services/inference/service.py` one line per model run for both entry points (RabbitMQ worker and HTTP API) with input SHA-256, bin count, requested parameters, `softwareVersion`, duration, OOD score and flag and the returned medians (over RabbitMQ the line carries the correlation ID, which the worker's `inference completed` line links to the job ID; [evidence/platform-surrogate-check.txt](evidence/platform-surrogate-check.txt) ends with both lines of one job); explicit `ValueError` / `FileNotFoundError` handling; HTTP 400 for input the model rejects, 411/413/500/503 otherwise | `ml/tests/test_flows_models_cli.py`; `services/inference/test_api.py`, `test_model_backend.py` |
| Git repository with commit history, reproducible installation & launch instructions | Public GitHub repository; bounded training environment specs (`ml/requirements.txt`), exact production pins (`services/inference/requirements.txt`), fixed protocol configuration (`ml/configs/protocol.json`); step-by-step reproduction guide in [§10 Reproducibility & usage](#10-reproducibility-and-usage-guide) | [§10 Reproducibility & usage](#10-reproducibility-and-usage-guide) |
| Report covering dataset, architecture, preprocessing & usage | This report (`docs/ml/README.md`), dataset audit ([data.md](data.md)) and model card ([model-card.md](model-card.md)) | Read `docs/ml/` |

### Maximum requirements (grade 10)

| Rubric requirement | Claimed & where in the repository | How to check |
|---|---|---|
| Deploy as web service / interactive app running predictions & showing evaluation metrics | Production FastAPI service (`services/inference`, `MODEL_BACKEND=surrogate`) + standalone interactive FastAPI web application (`ml/scripts/demo_app.py`) serving live 2,000-sample retrievals, OOD reliability badges, evaluation tables and diagnostic plots | `python ml/scripts/demo_app.py --port 8501` → open `http://127.0.0.1:8501`; unit test `ml/tests/test_demo_app.py` |
| Hyperparameter optimisation & multi-model comparison justifying final choice | Bayesian TPE via Optuna 5.1 (`ml/scripts/run_experiments.py`, search space in `ml/configs/protocol.json`: 10 trials for M2, 12 trials for M3); comparison of M0, M1, M2, M3, M4; pre-registered validation selection rule chose **M4** (`val_nll = -2.4282`, `min_cov95 = 94.9 %`) | [evidence/hpo_results.json](evidence/hpo_results.json), [evidence/validation_and_selection.json](evidence/validation_and_selection.json) |
| Experiment tracking (MLflow) to log runs, learning curves & compare runs | Local MLflow SQLite tracking store (`ml/exo_ml/tracking.py`) recording **37 runs** (`exo-abc-hpo` and `exo-abc-surrogate`) with hyperparameters, epoch-by-epoch `train_nll`/`val_nll` and summary metrics | [evidence/mlflow-runs.txt](evidence/mlflow-runs.txt) (run list exported from the store); the store itself is local and git-ignored — on the training machine: `mlflow ui --backend-store-uri sqlite:///ml/runs/mlruns/mlflow.db` |
| Automated testing & CI/CD pipeline with synchronised model and code versions | `.github/workflows/ci.yml` job `ml` (`pyflakes`, unit & integration tests with coverage gate `≥ 80 %`, and `ml/scripts/check_model_sync.py` verifying SHA-256 & `software_version` parity across the `.npz` bundle, evidence JSON, SQL seed and `SurrogateBackend`, and that `db/seeds/01_abc_surrogate.sql`, this report and the model card equal the text regenerated from the evidence) + job `python` (`services/inference` coverage `≥ 80 %`, `pip-audit`) blocking `images` build/push to GHCR | `python ml/scripts/check_model_sync.py`; `.github/workflows/ci.yml` |
| Inference optimisation (folding, batching, int8 quantisation) with before/after timing | Single-core benchmark (`ml/scripts/benchmark_latency.py`, `OMP_NUM_THREADS=1`, 200 held-out spectra, 2,000 samples + OOD): PyTorch eager **259.8 ms** → deployed folded-mask hoisted-context NumPy **180.9 ms** (**1.44×**, $|\Delta\text{K2a}| < 10^{-6}$, zero PyTorch in Docker) → PyTorch dynamic int8 **128.8 ms** (**2.02×**) & NumPy int8 weights **200.8 ms** (4× linear weight compression) | [§7 Inference cost & optimisation](#7-inference-cost-h4-and-runtime-optimisation); [evidence/latency_optimization.json](evidence/latency_optimization.json) |
| Feature-importance / SHAP explanations + data bias & ethical ML note | `shap.PermutationExplainer` over **300 held-out spectra** × 52 wavelength bins (`ml/exo_ml/explain.py`), with the attribution of each parameter compared with the absorption-band windows of its molecule (§8: clear for $\mathrm{CO_2}$, $\mathrm{CH_4}$, $\mathrm{CO}$ and $\mathrm{H_2O}$, least specific for $\mathrm{NH_3}$); bias & ethics analysis in [§9](#9-data-bias-ethical-considerations-and-limitations) and [model-card.md](model-card.md) | [figures/fig6_shap_wavelength_attribution.png](figures/fig6_shap_wavelength_attribution.png); [evidence/shap_attribution.json](evidence/shap_attribution.json) |
| Unit & integration tests with ≥ 70 % coverage + attached evidence | `exo_ml`: **11 tests, 92 % statement+branch coverage** (`ml/.coveragerc` gate `80 %`); `services/inference`: **65 tests, 92 % statement+branch coverage** (`services/inference/.coveragerc` gate `80 %`) *(10 Dec hash-locked release-manifest snapshot; current suites after S4/S5/S7/S8 additions: 14 `exo_ml` + 5 exporter tests at 92 %, 94 `services/inference` tests at 93 %)* | [evidence/coverage-ml.txt](evidence/coverage-ml.txt), [evidence/coverage-inference.txt](evidence/coverage-inference.txt); `cd ml && python -m coverage run -m unittest discover -s tests && python -m coverage report` |
| Meaningful visualisations & working demo app | Seven diagnostic figures in [`docs/ml/figures/`](figures/) generated from JSON evidence by `ml/scripts/make_figures.py`, embedded below and served in `ml/scripts/demo_app.py` | Inspect [`docs/ml/figures/`](figures/) |
| Compare multiple ML approaches, analyse differences & future directions | Comparison across 5 model families + 2 physical ablations, statistical testing, scale-height degeneracy analysis and concrete roadmap | [§5–§9](#5-held-out-and-independent-set-evaluation) |

### Penalty checklist

| Rubric penalty category | How it is prevented |
|---|---|
| Model fails to train or produce valid predictions (−2) | All 5 models train with fixed seeds (seeded, not bit-deterministic on GPU); `SurrogateBackend` and `check_prediction` enforce finite ordered credible intervals (`ci95_low ≤ ci68_low ≤ median ≤ ci68_high ≤ ci95_high`) and non-negative OOD scores on every call |
| No dataset description or missing metrics (−1) | Complete SHA-256 audit in [data.md](data.md) and per-parameter bootstrap CIs in [evidence/heldout_evaluation.json](evidence/heldout_evaluation.json) |
| Missing documentation / API docs (−1) | OpenAPI specification (`services/inference`), CLI `--help`, [data.md](data.md), [model-card.md](model-card.md) and this report |
| Outdated or unsupported frameworks (−1) | Training environment: Python 3.12, PyTorch 2.6, Scikit-learn 1.9, Optuna 5.1, MLflow 3.18, SHAP 0.54; the test suites also pass on Python 3.13 with the current releases of the bounded ranges (coverage evidence); the deployed runtime needs only NumPy 2.5 and FastAPI 0.165. `pip-audit` (0 vulnerabilities, CI job `python`) audits the exact production pins of the deployed runtime (`services/inference/requirements.txt`); `ml/requirements.txt` holds bounded version ranges for the offline training environment, which is not deployed |
| No consideration of data bias or explainability (−1) | SHAP 52-bin spectroscopy alignment ([§8](#8-explainability-shap-wavelength-bin-attribution)) + synthetic-to-real bias & ethical safeguards ([§9](#9-data-bias-ethical-considerations-and-limitations), [model-card.md](model-card.md)) |
| Static or hardcoded outputs instead of real predictions (−2) | Real autoregressive flow transformation over 2,000 base draws conditioned on the input spectrum (the NumPy runtime of `exo_ml.export` matches PyTorch to `< 1e-5` in `test_flow_invertibility_exact_jacobian_and_numpy_parity`; `SurrogateBackend` matches the offline bundle medians to `1e-3` in `ml/scripts/check_model_sync.py`) |
| Poorly structured or non-modular code (−1) | Modular `exo_ml` package (`abc_data`, `splits`, `features`, `flows`, `models`, `metrics`, `ood`, `export`, `explain`, `tracking`, `telemetry`, `cli`), `pyflakes` clean |
| Coverage < 70 % (−1) | **92 %** on `exo_ml` and **92 %** on `services/inference`, enforced by CI gates at `80 %` |

---

## 2. Research question, pre-registered hypotheses and summary of verdicts

The experiment protocol was fixed on **5 December 2026** before any model was trained or evaluated on the held-out split (amendments approved by the student on 8 December 2026, before training).

| ID | Protocol (5.12) → what was done | Reason |
|---|---|---|
| D1 | K3(b) on the official ABC test set → not evaluable; K2(a) and coverage reported on the independent `level1_only` set (§5.4) | The official test set is not in the Zenodo release |
| D2 | Split by instance (US-1.1) → split by star–planet configuration | 91,392 instances share 5,539 configurations; an instance split leaks the planet |
| D3 | — → 311 Level-2 and 2 Level-1 instances removed by physical cleaning rules | Unphysical simulations ([data.md](data.md) §2) |
| D4 | US-1.1 names 2,997 test instances → not available (see D1) | — |
| D5 | Training on the given spectra, H2 on clean spectra → training with noise augmentation; H2 judged on a noisy realisation; on clean spectra the coverage is compared with NS itself (M4 68 % `85.2–92.7 %`, NS `81.7–99.8 %`: on clean spectra the ±5 pp band is missed by NS and by the surrogate) | ABC spectra carry no noise realisation; a calibrated posterior of a noise-free observation over-covers |

> **Research question:** *Can a neural surrogate trained on the ABC database recover the six atmospheric parameters of a transit spectrum with accuracy and calibration comparable to nested sampling (NS), at a much lower cost per spectrum, and does it flag the inputs on which it fails?*

| Hypothesis | Pre-registered criterion (BA KPI) | Measured result on locked evaluation splits | Verdict |
|---|---|---|---|
| **H1** (K2a) | Mean over held-out spectra of $\|\text{median(surrogate)} - \text{median(NS)}\| / \sigma(\text{NS}) \le 1.0$ (stretch $\le 0.5$) for all 6 parameters | **5 of 6 parameters pass** on the spectrum-only API model **M4** (`log_co2` `0.434`, `log_h2o` `0.522`, `log_ch4` `0.523`, `log_co` `0.525`, `log_nh3` `0.649` on clean; `0.757–0.887` on noisy). Isothermal `temperature` scores `2.890` clean (`MAE = 43.97 K`) and `4.272` noisy. The clean spectrum itself constrains the temperature: the spectrum-only model trained on clean spectra reaches `0.692` (`MAE = 11.1 K`). The deployed model is trained for noisy observations (D5), and under noise the temperature is weakly constrained unless the stellar and planetary values $(R_s, R_p, M_p, g)$ are known, as they were to ABC's NS retrievals: with these 9 values as inputs (pre-registered `M3 + Aux` ablation) `temperature` drops to **`0.303`** clean and **`0.230`** noisy (`MAE = 2.06 K`), 6/6 parameters ≤ 1.0 clean and 6/6 noisy | **NOT MET as pre-registered** (5/6: `temperature` above 1.0; 5/5 molecules pass; causes in §3.2) |
| **H2** (K2b) | Empirical 68 % and 95 % credible-interval coverage within $\pm 5$ pp of nominal (`63–73 %`, `90–100 %`) for every parameter on noisy observations (D5c) | **6 of 6 parameters pass both bounds:** noisy 68 % coverage lies in **`68.4–70.4 %`** (max error `2.4 pp`) and 95 % coverage lies in **`95.0–96.6 %`** (max error `1.6 pp`); replicated on `level1_only` (`65.7–70.7 %` and `95.1–96.1 %`, 6/6 pass) | **PASSED (6/6 parameters)** |
| **H3** (K3a) | Reliability flag marks $\ge 90\%$ of the OOD benchmark (B1, B2) at $\le 5\%$ false flags on in-distribution held-out spectra | Marks **`99.32 %`** of B1 (`noise ×3`), **`100.00 %`** of B2 (`depth out of range`), and **`99.66 %`** combined (`4,389 / 4,404`), while flagging **`0.62 %`** (`57 / 9,187`) of unchanged held-out spectra and **`4.89 %`** of noisy held-out spectra | **PASSED** |
| **H4** (NFR-1 / K1) | Median inference time per spectrum (2,000 posterior samples + reliability flag, 1 CPU thread, model loaded) $\le 1\text{ s}$ | **`180.87 ms`** (`0.181 s`, P90 `184.16 ms`) for the deployed 5-flow NumPy runtime — **5.5× below the 1 s budget** and **~4,744× faster** than our 14.3 min TauREx NS trial (Business Analysis §1.3, 4 parameters) | **PASSED** |

---

## 3. Preprocessing, feature extraction and ablations

### 3.1 Feature representation (`ml/exo_ml/features.py`)

Through `POST /infer` and CSV upload (BA US-2.1), the user supplies only the 52-bin transit depth $d \in \mathbb{R}^{52}$ and $1\sigma$ uncertainty $\sigma \in \mathbb{R}^{52}$ on the Ariel wavelength grid ($0.55$–$7.28\ \mu\mathrm{m}$). Because bulk transit depth $(R_p/R_s)^2$ spans two orders of magnitude across stars while molecular absorption features are $\sim 10^{-4}$ relative modulations on top of the continuum, raw depth bins poorly condition neural layers. Each spectrum is therefore mapped into **106 physical features**:

1. **Per-spectrum normalised shape (52 values):** $z_i = (d_i - \bar{d}) / s_d$, isolating relative molecular band heights and spectral slope regardless of stellar radius.
2. **Bulk scale & contrast (2 values):** $\log_{10}(\bar{d})$ and $\log_{10}(s_d)$, preserving continuum depth and overall atmospheric modulation amplitude.
3. **Bin-wise noise-to-modulation ratio (52 values):** $\log_{10}(\sigma_i / s_d)$, informing the posterior estimator which bins are signal-dominated versus photon-noise-dominated.

All 106 inputs and 6 targets (`temperature`, `log_h2o`, `log_co2`, `log_ch4`, `log_co`, `log_nh3`) are standardised with training-split statistics (`FeatureScaler`). Consistent with amendment D5 (ABC spectra are noiseless forward models, real observations are not), the input statistics are computed on one fixed noisy realisation of the training split, $d + \mathcal{N}(0, \sigma^2)$ with `seed = 20261205`, so that the scaler describes observations rather than noiseless simulations. Note that $\sum_{i=1}^{52} z_i = 0$ identically makes the raw $106 \times 106$ feature covariance rank-deficient; `OODDetector.fit` applies Tikhonov regularisation $\Sigma + 10^{-3} I$ so Mahalanobis precision inversion is strictly positive-definite.

### 3.2 Impact of dynamic observational noise augmentation (Deviation D5) and auxiliary features

As documented in [data.md](data.md), ABC `instrument_spectrum` stores noiseless forward-model transit depths. Training a neural density estimator directly on noiseless spectra (`Ablation: M3 clean-trained`) causes it to fit an almost deterministic inverse map (`clean NLL = -20.02`, temperature `MAE = 11.1 K`), which **collapses catastrophically under realistic $1\sigma$ observational noise** (`noisy NLL = +14,023`, 95 % interval coverage `6.4–10.9 %` instead of `95 %`). Drawing fresh observational realisations $d + \mathcal{N}(0, \sigma^2)$ every training epoch restores calibration on noisy observations (`95.0–96.6 %` coverage at 95 %, `68.4–70.4 %` at 68 %).

Second, adding the 9 log-transformed stellar and planetary quantities from `AuxillaryTable.csv` (`Ablation: M3 + 9 aux features`, 115 inputs total) quantifies the information gap between spectrum-only inference and auxiliary-conditioned nested sampling: molecular K2(a) improves modestly on clean spectra (`0.434–0.649` → `0.341–0.556`; noisy `0.757–0.887` → `0.711–0.793`), whereas `temperature` K2(a) drops **about 10× on clean and 19× on noisy spectra** (`2.890` → **`0.303`** clean, `4.272` → **`0.230`** noisy; `MAE` `43.97 K` → **`3.85 K`** clean, `73.47 K` → **`2.06 K`** noisy) because knowing surface gravity $g$ and $R_p/R_s$ breaks the scale-height degeneracy $H = k_{\mathrm{B}} T / (\mu g)$, which under observational noise the spectrum alone resolves only weakly. Two caveats: (i) on clean spectra the spectrum-only clean-trained ablation already reaches temperature K2(a) `0.692`, so the clean-spectrum gap of the deployed model comes mainly from training for noisy observations (wider posteriors), not from the spectrum lacking the information; (ii) the `M3 + Aux` ablation is not calibrated on clean spectra (temperature 68 % coverage `45.9 %`, 95 % `86.5 %`), so it is evidence about information content, not a deployable alternative.

---

## 4. Models, hyperparameter optimisation and model selection

Five models were trained and compared on the exact same configuration splits (`train`: 73,808 instances / 4,459 planets; `val`: 8,086 instances / 496 planets):

| ID | Model architecture | Output representation | Hyperparameters / Optuna TPE result |
|---|---|---|---|
| **M0** | `PriorMeanModel` | Training mean + marginal quantiles | Parameter-free naive baseline (BA §2.1) |
| **M1** | `QuantileGBRModel` (`HistGradientBoostingRegressor`) | 5 quantiles $\times$ 6 parameters (30 ensembles, non-crossing sort) | `max_iter=250`, `lr=0.06`, `max_leaf_nodes=63`, `min_samples_leaf=30`, `l2=1.0` (fixed in `ml/configs/protocol.json`) |
| **M2** | `GaussianMLPModel` (PyTorch residual MLP + LayerNorm + SiLU) | Mean $\mu(x)$ and bounded diagonal $\log \sigma^2(x)$ | Optuna TPE (10 trials, [hpo_results.json](evidence/hpo_results.json)): `hidden_dim=384`, `n_layers=4`, `dropout=0.0`, `lr=0.00213`, `weight_decay=0.000440` (5 seeds $\times$ up to 70 epochs) |
| **M3** | `ConditionalMAFModel` (PyTorch Conditional Masked Autoregressive Flow) | Shared residual `ContextEncoder` + $K$ MADE affine blocks with alternating cyclic/reversed permutations; joint posterior samples | Optuna TPE (12 trials, [hpo_results.json](evidence/hpo_results.json)): `context_dim=192`, `hidden_dim=256`, `n_blocks=8`, `dropout=0.0`, `lr=0.00155`, `weight_decay=0.000020` (5 seeds $\times$ up to 80 epochs) |
| **M4** | `FlowEnsembleModel` (BA US-4.3) | Equal-weight mixture of the 5 independently seeded M3 flows ($5 \times 400 = 2,000$ samples; exact log-sum-exp density) | Inherits M3 architecture across seeds `101..105` |

![Optuna HPO and 5-seed learning curves](figures/fig1_hpo_and_learning_curves.png)

### Pre-registered validation selection rule (before touching `heldout`)

Among M2–M4, the protocol selects the candidate with the lowest validation NLL (on the fixed seed-2 noisy validation split of 8,086 spectra) whose 95 % empirical validation coverage is $\ge 85\%$ on all 6 parameters, breaking ties within 1 % relative NLL in favour of the cheaper model ([validation_and_selection.json](evidence/validation_and_selection.json)):

| Candidate | Validation NLL (8,086 noisy spectra) | Min 95 % validation coverage across 6 parameters | Cost rank | Eligible ($\ge 85\%$)? | Decision |
|---|---:|---:|---:|---|---|
| **M2** (Gaussian MLP, 5-seed mean) | `-1.5583` | `93.54 %` | 1 | Yes | Outperformed by M3/M4 (`+0.87` nats worse NLL than M4: diagonal Gaussians miss skewness & degeneracies) |
| **M3** (Single Conditional MAF, 5-seed mean / best seed `103`) | `-2.2770` (best seed: `-2.3056`) | `94.33 %` | 2 | Yes | `6.22 %` worse NLL than M4 (exceeds the 1 % tie threshold) |
| **M4** (5-flow equal mixture) | **`-2.4282`** | **`94.90 %`** | 3 | Yes | **Selected & exported (`surrogate-maf5-0.1.0`)** |

---

## 5. Held-out and independent-set evaluation

### 5.1 Multi-model comparison on K2(a) and NLL (2,202 held-out spectra with NS)

**Clean held-out spectra** (exact apple-to-apple input match with ABC's reference nested-sampling chains):

| Model | Standardised NLL | `temperature` | `log_h2o` | `log_co2` | `log_ch4` | `log_co` | `log_nh3` |
|---|---:|---:|---:|---:|---:|---:|---:|
| M0 Prior-mean | — | 44.947 | 9.530 | 5.838 | 13.630 | 1.622 | 8.499 |
| M1 HistGBR (quantile trees) | — | 6.628 | 0.989 | 0.794 | 0.924 | 0.694 | 1.240 |
| M2 Gaussian MLP (5 seeds) | -3.448 | 2.790 | 0.530 | 0.444 | 0.529 | 0.529 | 0.660 |
| M3 Conditional MAF (5 seeds) | -4.389 | 2.935 | 0.530 | 0.443 | 0.532 | 0.530 | 0.657 |
| **M4 Flow Ensemble (5 flows, deployed)** | -4.424 | 2.890 | 0.522 | 0.434 | 0.523 | 0.525 | 0.649 |
| Ablation: M3 clean-trained (D5a) | -20.024 | 0.692 | 0.386 | 0.259 | 0.370 | 0.414 | 0.474 |
| Ablation: M3 + 9 aux features (§3) | -7.313 | 0.303 | 0.450 | 0.341 | 0.428 | 0.496 | 0.556 |

**Noisy held-out spectra** (fixed observational realisation `seed = 3`, protocol D5c):

| Model | Standardised NLL | `temperature` | `log_h2o` | `log_co2` | `log_ch4` | `log_co` | `log_nh3` |
|---|---:|---:|---:|---:|---:|---:|---:|
| M0 Prior-mean | — | 44.947 | 9.530 | 5.838 | 13.630 | 1.622 | 8.499 |
| M1 HistGBR (quantile trees) | — | 8.428 | 1.305 | 1.158 | 1.339 | 0.890 | 1.530 |
| M2 Gaussian MLP (5 seeds) | -1.783 | 3.993 | 0.843 | 0.812 | 0.818 | 0.761 | 0.915 |
| M3 Conditional MAF (5 seeds) | -2.504 | 4.334 | 0.842 | 0.823 | 0.825 | 0.760 | 0.895 |
| **M4 Flow Ensemble (5 flows, deployed)** | -2.609 | 4.272 | 0.837 | 0.817 | 0.816 | 0.757 | 0.887 |
| Ablation: M3 clean-trained (D5a) | 14023.442 | 72.693 | 868.087 | 24.318 | 51.193 | 18.389 | 115.794 |
| Ablation: M3 + 9 aux features (§3) | -6.130 | 0.230 | 0.771 | 0.711 | 0.739 | 0.740 | 0.793 |

![Model comparison on K2(a)](figures/fig2_model_comparison_k2a.png)

### 5.2 Deployed model (M4) per-parameter accuracy and calibration with 95 % bootstrap CIs

Bootstrap intervals use 1,000 resamples of the 2,202 held-out spectra ([heldout_evaluation.json](evidence/heldout_evaluation.json)). On clean spectra M4's empirical 68 % coverage (`85.2–92.7 %`) tracks nested sampling's own over-coverage (`81.7–99.8 %`, US-4.4 baseline), while on noisy observations M4's coverage lies inside the nominal **68 % $\pm$ 5 pp** (`63–73 %`) and **95 % $\pm$ 5 pp** (`90–100 %`) target bands for **6 of 6 parameters**:

| Parameter | K2(a) clean [95 % CI] | K2(a) noisy [95 % CI] | 68 % cov clean (vs NS US-4.4) | 68 % cov noisy [95 % CI] (H2: 63–73 %) | 95 % cov noisy [95 % CI] (H2: 90–100 %) | Clean-trained ablation 95 % cov (noisy) | Noisy MAE / RMSE |
|---|---|---|---|---|---|---|---|
| `temperature` (K) | 2.890 [2.414, 3.623] | 4.272 [3.844, 4.840] | 90.6% (NS: 99.8%) | **70.4%** [68.6, 72.4] | **96.2%** [95.4, 97.0] | 9.8% | 73.47 / 149.30 |
| `log_h2o` (dex) | 0.522 [0.507, 0.538] | 0.837 [0.810, 0.863] | 90.7% (NS: 90.1%) | **69.3%** [67.3, 71.2] | **96.6%** [95.8, 97.4] | 7.4% | 0.381 / 0.594 |
| `log_co2` (dex) | 0.434 [0.418, 0.451] | 0.817 [0.792, 0.843] | 92.7% (NS: 99.3%) | **68.4%** [66.4, 70.3] | **95.3%** [94.4, 96.2] | 8.3% | 0.238 / 0.337 |
| `log_ch4` (dex) | 0.523 [0.505, 0.543] | 0.816 [0.790, 0.845] | 92.1% (NS: 89.6%) | **69.3%** [67.4, 71.2] | **96.3%** [95.5, 97.1] | 8.7% | 0.266 / 0.455 |
| `log_co` (dex) | 0.525 [0.508, 0.545] | 0.757 [0.734, 0.780] | 85.2% (NS: 91.3%) | **68.6%** [66.7, 70.7] | **95.0%** [94.1, 95.9] | 6.4% | 0.384 / 0.509 |
| `log_nh3` (dex) | 0.649 [0.631, 0.669] | 0.887 [0.855, 0.922] | 86.7% (NS: 81.7%) | **69.1%** [67.2, 71.0] | **95.8%** [94.9, 96.6] | 10.9% | 0.412 / 0.628 |

![Calibration coverage and PIT histograms](figures/fig3_calibration_and_pit.png)

![Posterior comparison against nested sampling on Held-out Planet_4](figures/fig4_posterior_vs_ns_example.png)

*Figure 4. Left: noisy observation (seed 3) and noiseless forward-model spectrum of held-out Planet_4. Right: posterior samples of the deployed M4 surrogate and of ABC's MultiNest retrieval; both are conditioned on the noiseless forward-model spectrum, which is the input of the ABC reference retrieval.*

### 5.3 Paired Wilcoxon signed-rank test with Holm-Bonferroni correction (M4 vs M3)

Per protocol §5, per-spectrum K2(a) of the chosen model (**M4**) is tested against the next best spectrum-only model (**M3** 5-seed mean) across all 2,202 held-out spectra using a two-sided paired Wilcoxon signed-rank test at $\alpha = 0.05$ with Holm step-down multiplicity adjustment:

| Parameter | Mean K2(a) M4 | Mean K2(a) M3 | Mean difference | Wilcoxon $W$ | Raw $p$-value | Holm-adjusted $p$ | Significant ($\alpha = 0.05$)? |
|---|---:|---:|---:|---:|---:|---:|---|
| `temperature` | 2.8904 | 2.9348 | -0.0444 | 940192 | 6.58e-20 | **3.29e-19** | Yes |
| `log_h2o` | 0.5220 | 0.5301 | -0.0080 | 986215 | 3.15e-14 | **9.45e-14** | Yes |
| `log_co2` | 0.4337 | 0.4432 | -0.0095 | 935154 | 1.36e-20 | **8.18e-20** | Yes |
| `log_ch4` | 0.5226 | 0.5321 | -0.0096 | 968643 | 2.82e-16 | **1.13e-15** | Yes |
| `log_co` | 0.5250 | 0.5302 | -0.0053 | 1039987 | 7.04e-09 | **7.04e-09** | Yes |
| `log_nh3` | 0.6494 | 0.6569 | -0.0075 | 1003572 | 2.38e-12 | **4.76e-12** | Yes |

The differences are small in practice (mean K2(a) differences `0.0053`–`0.0444`, i.e. `1.0`–`2.1` % of the M3 values), but consistent: ensembling 5 diverse flow seeds yields a statistically significant K2(a) reduction on **every parameter** ($p_{\mathrm{Holm}} \le 7.04 \times 10^{-9}$) alongside the `0.151`-nat validation NLL gain.

### 5.4 Independent `level1_only` check (3,529 unseen planet configurations with NS, Deviation D1)

Because the official 2,997-spectrum challenge test set is not part of the public Zenodo release (BA Risk R5, Deviation D1), we evaluate the deployed M4 bundle without any re-tuning on the **3,529** Level-1 instances that are absent from Level 2, carry nested-sampling retrievals, and belong to star–planet configurations never seen in `train`:

| Parameter | K2(a) clean | K2(a) noisy | 68 % cov clean (vs NS) | 68 % cov noisy (H2: 63–73 %) | 95 % cov noisy (H2: 90–100 %) | Noisy MAE / RMSE |
|---|---:|---:|---|---:|---:|---|
| `temperature` | 2.386 | 3.964 | 92.0% (NS: 99.9%) | 70.7% | 96.1% | 68.09 / 110.93 |
| `log_h2o` | 0.526 | 0.852 | 90.6% (NS: 89.6%) | 68.1% | 95.1% | 0.387 / 0.606 |
| `log_co2` | 0.448 | 0.810 | 92.3% (NS: 99.3%) | 68.7% | 95.5% | 0.245 / 0.353 |
| `log_ch4` | 0.525 | 0.844 | 92.1% (NS: 90.1%) | 67.7% | 95.4% | 0.269 / 0.447 |
| `log_co` | 0.528 | 0.748 | 84.8% (NS: 90.3%) | 65.7% | 95.9% | 0.408 / 0.533 |
| `log_nh3` | 0.630 | 0.911 | 88.4% (NS: 82.6%) | 67.9% | 95.3% | 0.424 / 0.643 |

The `level1_only` results replicate the held-out split: all five molecular abundances satisfy $\text{K2(a)} \le 0.630$ clean ($\le 0.911$ noisy), `temperature` scores `2.386` clean / `3.964` noisy, and 6 of 6 parameters lie within the nominal 68 % $\pm$ 5 pp (`65.7–70.7 %`) and 95 % $\pm$ 5 pp (`95.1–96.1 %`) calibration bands.

---

## 6. Reliability flag and out-of-distribution detection (H3 / K3a)

`OODDetector` (`ml/exo_ml/ood.py`) combines:
1. **Physical range check:** $\log_{10}(\bar{d}) \notin [-3.9907, -1.1581]$ or $\log_{10}(\text{median}(\sigma_i / d_i)) \notin [-4.3214, -1.5105]$ (the $0.1$–$99.9\%$ training range);
2. **Spectral-shape Mahalanobis check:** regularised Mahalanobis distance in 106-D feature space exceeding the 95th percentile of the validation split ($\tau = 11.6532$), fixed before touching the evaluation benchmarks.

Consistent with amendment D5, the detector is fitted on the fixed noisy realisation of the training split (`seed = 20261205`) and $\tau$ is the 95th percentile of the noisy validation split (`seed = 2`). Real observations carry noise, so calibrating on noiseless simulations would flag almost every real spectrum. As a consequence, noisy in-distribution held-out spectra are flagged close to the nominal 5 % calibration rate (`4.89 %`), while the unchanged (noiseless) held-out spectra required by protocol §6 lie deeper inside the noisy covariance ellipsoid and are flagged far less often (`0.62 %`).

| Evaluation set | Instances | Flagged | Share flagged [95 % bootstrap CI] | Breakdown (range / shape) | Target (H3 / K3a) |
|---|---:|---:|---|---|---|
| Held-out in-distribution (unchanged, §6) | 9,187 | 57 | **`0.62 %`** [`0.47 %`, `0.76 %`] | 11 range / 46 shape | **$\le 5.0 \%$ (PASS)** |
| Held-out in-distribution (noisy seed 3) | 9,187 | 449 | **`4.89 %`** [`4.44 %`, `5.32 %`] | 12 range / 438 shape | $\le 5.0 \%$ (point estimate PASS; informative, not part of the §6 gate) |
| **B1:** Noise $\times 3$ + $\mathcal{N}(0, (3\sigma)^2)$ (seed 1) | 2,202 | 2,187 | **`99.32 %`** [`98.96 %`, `99.64 %`] | 1347 range / 1,893 shape | **$\ge 90.0 \%$ (PASS)** |
| **B2:** Mean transit depth outside training range ($1.5\times\max$ / $0.5\times\min$; caught by the range rule by construction) | 2,202 | 2,202 | **`100.00 %`** [`100.00 %`, `100.00 %`] | 2,202 range / 30 shape | **$\ge 90.0 \%$ (PASS)** |
| **Combined OOD benchmark (B1 $\cup$ B2)** | 4,404 | 4,389 | **`99.66 %`** [`99.48 %`, `99.82 %`] | — | **$\ge 90.0 \%$ (PASS)** |

![OOD reliability flag performance](figures/fig5_ood_detection.png)

**Reasons in the CLI, the demo and the platform.** `python -m exo_ml.cli predict` and `ml/scripts/demo_app.py` report the two protocol §6 reasons ("transit depth or noise level outside the training range", "spectrum shape unlike the training data"). The platform's `InferenceCompleted` message (Stage 2 AsyncAPI contract, unchanged) carries only `oodScore` and `oodThreshold`, so `SurrogateBackend` encodes a range violation as a score above the threshold (`oodScore > oodThreshold` exactly when the range check or the shape check fires), and the retrieval service stores the generic reason "Distance score … is above the threshold …". Passing the specific reason through the platform needs an additive optional field in the message contract (future work).

---

## 7. Inference cost (H4) and runtime optimisation

Single-core CPU latency was measured in an isolated single-thread process (`OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, `OPENBLAS_NUM_THREADS=1`, `torch.set_num_threads(1)`, `AMD64 Family 25 Model 116 Stepping 1, AuthenticAMD`, Python `3.12.4`) over **200 held-out spectra** after 10 warm-up calls, drawing **2,000 posterior samples** ($5 \times 400$) plus the OOD reliability flag per spectrum, and evaluating K2(a) across all 2,202 held-out spectra ([latency_optimization.json](evidence/latency_optimization.json)):

| Runtime variant | Median latency (1 core) | P90 latency (1 core) | Speedup vs eager | Mean K2(a) ($\Delta$) | Max K2(a) ($\Delta$) | Implementation notes |
|---|---:|---:|---:|---:|---:|---|
| PyTorch eager (baseline) | 259.82 ms | 267.75 ms | 1.00× | 0.9232 (+0.0000) | 2.8866 (+0.0000) | Unfolded masks multiplied per step; context repeated across 2,000 samples |
| **Optimised NumPy (deployed)** | 180.87 ms | 184.16 ms | 1.44× | 0.9232 (+0.0000) | 2.8866 (+0.0000) | Folded masks, hoisted context encoder/projections, 2-row active head slicing, no PyTorch |
| PyTorch folded + dynamic int8 | 128.84 ms | 133.13 ms | 2.02× | 0.9534 (+0.0302) | 2.9963 (+0.1097) | `FoldedConditionalMAF` + `torch.ao.quantization.quantize_dynamic` (`qint8` `nn.Linear`) |
| Optimised NumPy (int8 weights) | 200.78 ms | 205.56 ms | 1.29× | 0.9274 (+0.0042) | 2.9053 (+0.0188) | Symmetric per-channel int8 weight storage (~4× smaller linear weights: 20.6 MB → 5.15 MB) |

*Note:* all variants in this table use the same per-spectrum, hash-seeded base draws of the deployed runtime, so their K2(a) differences measure only the optimisation. §5 uses one batch-seeded draw for the whole held-out set; the resulting Monte Carlo difference of the worst-parameter K2(a) between §5.1 and this table is `0.0038`.

![Single-core CPU latency and quantisation trade-off](figures/fig7_latency_optimization.png)

**Why the fp32 folded-mask NumPy bundle is deployed in `services/inference`:**
- It satisfies H4 / NFR-1 with a **5.5× safety margin** (`180.9 ms` vs `1,000 ms`, ~3.0 min of model compute for a 1,000-spectrum K1 survey batch), leaves accuracy unchanged ($|\Delta\text{K2a}| < 10^{-6}$ against PyTorch eager), and keeps PyTorch out of the `exo/inference` Docker image (the runtime needs only `numpy` and the `15.25 MiB` compressed `.npz` bundle).
- `pytorch_dynamic_int8` reaches `128.8 ms` (**2.02×** faster than eager), demonstrating native `qint8` GEMM acceleration when PyTorch is resident, at a `+0.030` mean K2(a) shift caused by dynamic 8-bit activation quantisation across 8 autoregressive blocks.

---

## 8. Explainability: SHAP wavelength-bin attribution

Using `shap.PermutationExplainer` (`ml/exo_ml/explain.py`), we attributed each parameter's predicted posterior median across **300 held-out spectra** (background of 50 training spectra) to the 52 normalised spectral-shape bins, holding bulk depth and noise scale constant so coalitions perturb only local absorption features ([shap_attribution.json](evidence/shap_attribution.json)):

| Parameter | Strongest individual bin (`mean \|SHAP\|` share) | Alignment with known molecular / physical bands |
|---|---|---|
| `temperature` | 1.1564 µm (8.9%) | Rayleigh / optical slope (14.3%, peak 0.95 µm), IR continuum / H2O wings (67.9%, peak 1.4056 µm) |
| `log_h2o` | 1.4056 µm (26.4%) | H2O 1.4 um (26.4%, peak 1.4056 µm), H2O 1.9 um (3.5%, peak 1.8836 µm), H2O 2.7 um (9.9%, peak 2.7081 µm), H2O 6.0 um (1.2%, peak 5.5968 µm) |
| `log_co2` | 4.3055 µm (27.3%) | CO2 2.0 um (4.0%, peak 2.0908 µm), CO2 2.7 um (3.0%, peak 2.7081 µm), CO2 4.3 um (27.3%, peak 4.3055 µm) |
| `log_ch4` | 0.7000 µm (8.2%) | CH4 1.7 um (3.5%, peak 1.7085 µm), CH4 2.3 um (6.7%, peak 2.3559 µm), CH4 3.3 um (22.2%, peak 3.3044 µm) |
| `log_co` | 4.5973 µm (16.2%) | CO 2.35 um (8.6%, peak 2.3559 µm), CO 4.67 um (25.9%, peak 4.5973 µm) |
| `log_nh3` | 1.5497 µm (11.9%) | NH3 1.5 um (11.9%, peak 1.5497 µm), NH3 2.0 um (8.0%, peak 1.9696 µm), NH3 3.0 um (4.2%, peak 2.9914 µm), NH3 6.1 um (2.5%, peak 6.3812 µm) |

![SHAP wavelength attribution across 52 Ariel bins](figures/fig6_shap_wavelength_attribution.png)

How to read the table: the principal absorption bands in the Ariel window are CO at 4.7 µm, CO$_2$ at 4.3 µm, CH$_4$ at 3.3 µm, H$_2$O at 2.7 µm, and NH$_3$ (with HCN) near 3 µm (Venot et al. 2026, RAS Techniques and Instruments, [doi:10.1093/rasti/rzag053](https://doi.org/10.1093/rasti/rzag053), §3.5.2); the other windows in `KNOWN_ABSORPTION_BANDS_UM` (`ml/exo_ml/explain.py`) are secondary bands chosen by the author and are used only descriptively. Against these bands the attribution is **consistent but not uniformly specific**: $\mathrm{CO_2}$ has its strongest single bin at 4.31 µm and 27.3 % of its attribution in the 4.3 µm window; $\mathrm{CO}$ has 25.9 % in the 4.5–4.95 µm window (strongest bin 4.60 µm); $\mathrm{CH_4}$ has 22.2 % in the 3.3 µm window, although its strongest single bin is the optical bin at 0.70 µm; $\mathrm{H_2O}$ draws most on the 1.4 µm band (26.4 %) and 9.9 % on the 2.7 µm band; $\mathrm{NH_3}$ is spread over windows at 1.5 µm (11.9 %), 2.0 µm (8.0 %) and 3.0 µm (4.2 %) that overlap water bands, so its attribution is the least specific. The temperature draws 67.9 % from the 1.3–4.8 µm continuum and band wings, as expected for a parameter that sets the scale height of every feature. Optical bins (0.55–0.95 µm) carry weight for several parameters because the features are measured relative to the continuum level ($z_i$ is normalised per spectrum). SHAP shows which inputs the model uses, not that it reproduces the radiative transfer; the agreement with the known bands is evidence against purely spurious correlations, not proof of physical correctness.

---

## 9. Data bias, ethical considerations and limitations

1. **Synthetic forward-model bias (sim-to-real gap):** The ABC database is generated with TauREx 3 assuming 1-D isothermal, cloud-free (or grey-deck), free-chemistry hydrostatic $\mathrm{H_2/He}$-dominated atmospheres without stellar spots/faculae (unocculted starspot contamination) or 3-D terminator limb asymmetries. Applying the surrogate blindly to real JWST or future Ariel observations of cloudy, non-isothermal or high-mean-molecular-weight secondary atmospheres can yield biased posteriors.
2. **Prior-range and target-selection bias:** The training abundances span fixed ranges of $\log_{10} X$ ([data.md §4](data.md#4-parameter-prior-ranges-in-the-training-split): $[-9, -3]$ for H$_2$O and CH$_4$, $[-9, -4]$ for CO$_2$ and NH$_3$, $[-6, -3]$ for CO). Where a molecule's features are below the noise its posterior follows these ranges, so wide lower tails are upper limits, not detections.
3. **Temperature from a noisy spectrum alone:** isothermal temperature $T$ is coupled to surface gravity $g$ through the scale height $H = k_{\mathrm{B}}T/(\mu g)$; ABC's nested-sampling retrievals knew $g$ and $R_s$, the platform's users supply only the spectrum. The deployed (noise-trained) model has a temperature MAE of `43.97 K` on clean held-out spectra, against `2.78 K` for the nested-sampling medians, `11.1 K` for the spectrum-only clean-trained ablation (not usable on real, noisy data) and `3.85 K` with the 9 auxiliary values; the planned fix is optional auxiliary inputs (future directions).
4. **Unreleased shifted challenge test set (Deviation D1 / BA Risk R5):** Because the 2,997-spectrum NeurIPS 2022 test set is not publicly released on Zenodo, K3(b) on chemical-equilibrium/cloudy shifts built by the challenge organisers could not be evaluated; out-of-domain safety relies on the conservative `OODDetector` (`99.66 %` detection on B1 $\cup$ B2).
5. **Ethical safeguards in the platform:** No personal or human-subject data exist in exoplanet spectra. To prevent scientific misreporting of fast ML estimates in astronomical literature or public archives (BA BG1, BG3, A6), every prediction carries (a) full 68 % and 95 % credible intervals, (b) an automatic OOD reliability flag recommending full nested sampling whenever `oodScore > oodThreshold`, (c) an immutable W3C PROV provenance record naming the exact `softwareVersion` (`surrogate-maf5-0.1.0`), `modelArtifactSha256` and `datasetVersionId`, and (d) dataset-licence enforcement blocking export of restricted data (US-1.3).

### Future improvement directions

- **Optional auxiliary conditioning in the API:** Extend `POST /infer` and the upload form to accept optional stellar/planetary priors $(R_s, M_p, R_p, g)$ with uncertainties, closing the temperature precision gap demonstrated by `M3 + Aux` while keeping spectrum-only inference available when planetary mass is unknown.
- **Neural Spline Flows (NSF) & physical domain adaptation:** Replace affine MADE couplings with rational-quadratic splines for sharper multimodal posteriors, and expand training simulations with TauREx cloudy, non-isothermal and stellar-contamination forward models.
- **Conformal / temperature-scaled recalibration under shift:** Pair the Mahalanobis OOD detector with split-conformal credible regions for guaranteed finite-sample marginal coverage.
- **Specific OOD reason in the platform:** add an optional `oodReason` field to `InferenceCompleted` so the stored result names which §6 check fired.

---

## 10. Reproducibility and usage guide

### 10.1 Install and run tests & coverage

```bash
cd ml
python -m venv .venv
# Linux/macOS: source .venv/bin/activate   |   Windows PowerShell: .\\.venv\\Scripts\\Activate.ps1
pip install -r requirements.txt
python -m pyflakes exo_ml scripts tests
python -m coverage run -m unittest discover -s tests -v
python -m coverage report          # fails below 80 % (.coveragerc); measured: 92 %
python scripts/check_model_sync.py # bundle, evidence, DB seed, inference service and generated docs in sync
```

### 10.2 Command-line predictions and interactive web demo (no Docker required)

```bash
# Inspect the exported model bundle:
cd ml
python -m exo_ml.cli info --bundle ../services/inference/models/surrogate-abc-v1.npz

# Run 2,000-sample retrieval + OOD check on a 52-bin transit spectrum CSV:
python -m exo_ml.cli predict \
  --bundle ../services/inference/models/surrogate-abc-v1.npz \
  --input ../docs/ml/examples/abc_heldout_planet_4.csv

# Launch the standalone interactive FastAPI demo & evaluation viewer on http://127.0.0.1:8501:
python scripts/demo_app.py --port 8501
```

### 10.3 Plugging into the full platform (`services/inference` + PostgreSQL)

```bash
# 1. Seed PostgreSQL with the 52-bin ABC grid (abc-52), 6 parameters and the active surrogate version
#    (after `docker compose up -d db` and `docker compose run --rm migrate`):
docker compose run --rm dbtools bash db/scripts/load-abc-model.sh
#    or, with a local psql client:
DATABASE_URL=postgres://exo_admin:<password>@127.0.0.1:5432/exo bash db/scripts/load-abc-model.sh

# 2. Set MODEL_BACKEND=surrogate in .env (or pass it to Docker Compose) and start the stack:
MODEL_BACKEND=surrogate docker compose up -d --build

# 3. Clear the services' Redis cache (grid, parameters and model versions are cached for up to 300 s); the script
#    does it itself when REDIS_URL is set and redis-cli is available, otherwise:
docker compose restart redis

# 4. End-to-end check through the gateway (prints Passed/Failed):
bash ml/scripts/platform_surrogate_check.sh http://localhost:8080
```

The seed replaces the 8-bin `demo-8` test fixture and **empties the data tables** (all spectra, jobs, results, exports and provenance records): use it on a test or new database. `db/scripts/verify.sh`, `scripts/e2e.sh` and the contract tests check that fixture, so before running them load it again with `docker compose run --rm dbtools bash db/scripts/load-test-data.sh` and start the inference service with `MODEL_BACKEND=stub` (the default).

### 10.4 Full data preparation and training from raw Zenodo archives

```bash
# Unpack Zenodo 6770103 Level1Data.zip and Level2Data.zip into <ABC_RAW_DIR>, then:
python ml/scripts/prepare_abc.py --root <ABC_RAW_DIR> --out <ABC_PROCESSED_DIR>
python ml/scripts/run_experiments.py --data-dir <ABC_PROCESSED_DIR>
python ml/scripts/make_figures.py --docs-dir docs/ml
python ml/scripts/write_db_seed.py && python ml/scripts/write_ml_docs.py
```

---

## 11. Use of AI tools

Claude (Anthropic) drafted the initial ABC archive reader and split module (`abc_data.py`, `splits.py`, `prepare_abc.py`) and the pre-registered protocol (`S3-protocol fixed-2026-12-05.md`); Antigravity (Google) implemented the remaining `exo_ml` modules (`features`, `ood`, `metrics`, `flows`, `models`, `export`, `explain`, `tracking`, `telemetry`, `cli`), `SurrogateBackend`, the test suites, the CI sync check, the interactive demo and this report, and executed all GPU training and single-core benchmarks on the student's workstation. An independent read-only AI review checked the diff against the rubric and evidence files before delivery, and its findings were fixed. Every measured value in this document (metrics, counts, timings, hashes) is generated by `ml/scripts/write_ml_docs.py` from [`docs/ml/evidence/`](evidence/), [data-manifest.json](data-manifest.json), `ml/configs/protocol.json` and the exported bundle; protocol settings, library versions and literature band positions are part of the template, and the CI job `ml` fails when this file differs from the regenerated text. The student reviews, commits and defends the work.
