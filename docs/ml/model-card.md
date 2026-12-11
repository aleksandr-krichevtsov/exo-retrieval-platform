# Model Card — Exo Retrieval ABC Neural Surrogate (`surrogate-maf5-0.1.0`)

Following Mitchell et al. (2019), *Model Cards for Model Reporting*.

## 1. Model details

- **Name & version:** `surrogate-maf5-0.1.0` (`model_id = M4`, 5-flow Conditional Masked Autoregressive Flow ensemble)
- **Author:** Aleksandr Krichevtsov (Bachelor's Diploma Project, EHU, Topic E6; supervisor Vasili Braga)
- **Date trained:** 2026-12-08 (bundle metadata `trained_at_utc`)
- **Artifact path & SHA-256:** `services/inference/models/surrogate-abc-v1.npz` (`15,989,967` bytes, SHA-256 `abf5d7d31195eb137c40ce127b4cca723c79aa51a29f4bfa6477623efeec1618`)
- **Architecture:** Equal-weight mixture of 5 independently seeded Conditional Masked Autoregressive Flows (`seeds = 101..105`). Each member flow comprises a 2-layer residual `ContextEncoder` (`106 → 192 → 192`, `LayerNorm` + `SiLU`) and `8` conditional MADE affine blocks (`hidden_dim = 256`, alternating cyclic and reversed permutations, zero-initialised affine heads with $\tanh$-bounded log-scales).
- **Runtime:** Pure-NumPy float32 inference engine (`exo_ml.export.SurrogateBundle` / `services/inference/surrogate_backend.py`) with binary MADE masks folded into weights, hoisted context projections and spectrum-hash-seeded deterministic sampling ($5 \times 400 = 2,000$ joint posterior draws + range/Mahalanobis OOD flag in **`180.9 ms`** median on one CPU thread).
- **Code & artifact licence:** MIT License (code); trained on CC BY 4.0 data (ABC database).

## 2. Intended use

- **Primary intended use:** Fast (median `0.181 s` per spectrum on one CPU core) first-pass Bayesian atmospheric parameter screening and survey-scale triage of simulated 52-bin Ariel Tier-2 exoplanet transit spectra ($0.55$–$7.28\ \mu\mathrm{m}$), returning joint posterior medians, central 68 % and 95 % credible intervals for six parameters (`temperature`, `log_h2o`, `log_co2`, `log_ch4`, `log_co`, `log_nh3`) and an out-of-distribution reliability flag.
- **Primary intended users:** Exoplanet retrieval researchers screening large target samples before committing classical nested-sampling compute, and archive data curators inspecting provenance-complete retrieval records.
- **Out-of-scope uses:** Direct scientific claims on real JWST, HST or Ariel observations without classical nested-sampling verification; spectra outside the 52-bin $0.55$–$7.28\ \mu\mathrm{m}$ grid; non-$\mathrm{H_2/He}$ secondary atmospheres, emission spectra, or any spectrum flagged `inDistribution = false` (`oodScore > 11.6532`).

## 3. Training and evaluation data

- **Dataset:** Atmospheric Big Challenge (ABC) Database ([Changeat & Yip 2023](https://doi.org/10.1093/rasti/rzad001), Zenodo [6770103](https://doi.org/10.5281/zenodo.6770103) v1, CC BY 4.0).
- **Cleaning & leakage-free splits ([data.md](data.md)):** 311 Level-2 and 2 Level-1 unphysical simulations removed ($d_i \ge 1$ or $\bar{d} / (R_p/R_s)^2 \ge 4$). Partitioned strictly by star–planet configuration (`seed = 20261205`):
  - `train`: **73,808** spectra (4,459 planets), dynamically augmented each epoch with $d + \mathcal{N}(0, \sigma^2)$;
  - `val`: **8,086** spectra (496 planets, 1,962 with NS), used for early stopping, Optuna HPO, model selection and the 95th-percentile Mahalanobis OOD threshold;
  - `heldout`: **9,187** spectra (557 planets, **2,202** with MultiNest NS posteriors), evaluated once;
  - `level1_only`: **3,529** unseen-planet Level-1 spectra with NS posteriors, evaluated once as an independent check.
- **Noise handling (amendment D5):** the input `FeatureScaler` and the `OODDetector` are fitted on one fixed noisy realisation of the training split (`seed = 20261205`); the OOD threshold ($\tau = 11.6532$) is the 95th percentile of the noisy validation split (`seed = 2`). This is why noisy held-out spectra are flagged at `4.89 %` and noiseless held-out spectra at `0.62 %`.

## 4. Quantitative performance summary

| Metric | Held-out (`2,202` with NS) | Independent `level1_only` (`3,529` with NS) | Target |
|---|---|---|---|
| Molecular K2(a) (`log_h2o`, `log_co2`, `log_ch4`, `log_co`, `log_nh3`), clean / noisy | **`0.434–0.649`** / **`0.757–0.887`** | **`0.448–0.630`** / **`0.748–0.911`** | $\le 1.0$ (PASS 5/5 molecules) |
| Isothermal `temperature` K2(a), clean / noisy (spectrum-only vs auxiliary-conditioned NS) | `2.890` (`MAE 43.97 K`) / `4.272` (`MAE 73.47 K`) | `2.386` / `3.964` | Exceeds $1.0$ (H1 not met): the model is trained for noisy observations, under which temperature is weakly constrained without $(g, R_s)$; clean-trained ablation `0.692`, with the 9 auxiliary values `0.303` / `0.230` |
| 68 % credible-interval coverage on noisy observations (all 6 parameters) | **`68.4 % – 70.4 %`** | **`65.7 % – 70.7 %`** | `63 % – 73 %` (**PASS 6/6** held-out, 6/6 `level1_only`) |
| 95 % credible-interval coverage on noisy observations (all 6 parameters) | **`95.0 % – 96.6 %`** | **`95.1 % – 96.1 %`** | `90 % – 100 %` (**PASS 6/6** held-out, 6/6 `level1_only`) |
| OOD detection rate on B1 (`noise ×3`) / B2 (`depth range`) / combined | **`99.32 %` / `100.00 %` / `99.66 %`** | — | $\ge 90.0 \%$ (**PASS**) |
| In-distribution false-flag rate (`9,187` held-out spectra: unchanged / noisy) | **`0.62 %`** / **`4.89 %`** | — | $\le 5.0 \%$ on unchanged spectra (**PASS**) |
| Single-core CPU latency (2,000 samples + OOD flag, median / P90) | **`180.87 ms`** / **`184.16 ms`** | — | $\le 1,000\text{ ms}$ (**PASS**) |

## 5. Caveats, biases and recommendations

- **Always inspect `oodScore` vs `oodThreshold` (`11.6532`):** Any flagged spectrum must be routed to a full nested-sampling code (e.g. TauREx 3 / MultiNest).
- **Forward-model assumptions:** Predictions assume 1-D isothermal $\mathrm{H_2/He}$-dominated atmospheres as simulated in ABC; unmodeled clouds, hazes, chemical gradients or stellar activity can bias abundances even if `oodScore` remains moderate.
- **Abundance upper limits:** When a trace gas concentration lies below $\sim 10^{-7}$, the posterior spans the lower prior tail ($[-9, -7]$); check the width of `ci95` before claiming a molecular detection.
- **OOD reason in the platform:** results stored by the platform carry the distance score and threshold only; the CLI and the demo name which check fired (see `docs/ml/README.md`, §6).
