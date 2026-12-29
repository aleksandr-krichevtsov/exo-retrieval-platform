# ABC Dataset Audit, Cleaning and Leakage-Free Splits

**Source:** Atmospheric Big Challenge (ABC) Database — Changeat, Q. & Yip, K. H. (2023), *RAS Techniques and Instruments*, 2(1), 45–61, doi:[10.1093/rasti/rzad001](https://doi.org/10.1093/rasti/rzad001); Zenodo record [6770103](https://doi.org/10.5281/zenodo.6770103) (version 1).
**Licence:** Creative Commons Attribution 4.0 International (**CC BY 4.0**). Raw HDF5/CSV files stay outside the repository; exact SHA-256 checksums and byte counts of all eight raw files and four processed arrays are recorded in [data-manifest.json](data-manifest.json).

---

## 1. Archive layout and cross-level audit

The Zenodo deposit provides two archives (`Level1Data.zip` and `Level2Data.zip`) without a file-level schema on the landing page. Direct programmatic inspection by [`ml/exo_ml/abc_data.py`](../../ml/exo_ml/abc_data.py) and [`ml/scripts/prepare_abc.py`](../../ml/scripts/prepare_abc.py) established the exact layout and verified internal consistency:

| Archive & file | Size (bytes) | SHA-256 (first 16 hex) | Verified contents |
|---|---:|---|---|
| `Level2Data/.../SpectralData.hdf5` | 413,416,472 | `5963672d0f9ad54f` | **91,392** `Planet_<id>` groups; `instrument_wlgrid`, `instrument_spectrum`, `instrument_noise`, `instrument_width` (52 bins each, 0.55–7.28 µm, stored descending in wavelength) |
| `Level2Data/.../AuxillaryTable.csv` | 12,634,710 | `decb9a17fa446d51` | 91,392 rows × 9 stellar & planetary parameters in SI units (`star_distance`, `star_mass_kg`, `star_radius_m`, `star_temperature`, `planet_mass_kg`, `planet_orbital_period`, `planet_distance`, `planet_radius_m`, `planet_surface_gravity`) |
| `Level2Data/.../FM_Parameter_Table.csv` | 10,920,800 | `e37cb60fa5c6aeae` | Forward-model generation parameters for all 91,392 instances: `planet_temp` (K) and $\log_{10}$ volume mixing ratios `log_H2O`, `log_CO2`, `log_CH4`, `log_CO`, `log_NH3` |
| `Level2Data/.../QuartilesTable.csv` | 9,313,346 | `24dd38416ae33bf1` | 16 / 50 / 84 % posterior quantiles for the **21,988** instances with a nested-sampling retrieval (empty cells otherwise) |
| `Level2Data/.../Tracedata.hdf5` | 3,419,737,352 | `3c8ce921ea8ac748` | Weighted MultiNest posterior chains `tracedata` $(n, 6)$ and `weights` $(n,)$ for the 21,988 retrieved instances (scalar `NaN` otherwise) |
| `Level1Data/.../observations.hdf5` | 478,596,600 | `dcb86302422bf18e` | **105,887** `Planet_<id>` groups on the identical 52-bin wavelength grid (own `planet_ID` numbering) |
| `Level1Data/.../all_target.hdf5` | 4,183,126,496 | `1c0c7c6f917a8629` | Weighted nested-sampling posterior chains for **26,109** Level-1 instances (counted by `ml/scripts/data_checks.py --root`, [evidence/data-checks.json](evidence/data-checks.json)) |
| `Level1Data/.../all_data.csv` | 38,934,643 | `d22ef78b258f29e0` | Generation and auxiliary table for all 105,887 Level-1 instances (note: columns `planet_mass_kg` and `planet_radius_m` in `all_data.csv` actually store Jupiter units equal to `planet_mass` and `planet_radius`; `abc_data.level1_aux` converts them with IAU 2015 nominal $M_{\mathrm{J}}$ and $R_{\mathrm{J}}$) |

### Key empirical findings from the data audit

1. **Exact byte-level matching between Level 1 and Level 2:** **91,263** Level-1 spectra match a Level-2 spectrum byte-for-byte (`max_abs_diff_level1_vs_fm_on_matched = 0.0`, `noise_identical_on_matched = true`). Only **129** Level-2 instances have no match in Level 1, and **14,624** Level-1 instances (`4,124` raw, `4,123` after physical cleaning, with nested-sampling retrievals) are absent from Level 2 (`level1_only`).
2. **Trace quantiles match `QuartilesTable.csv`:** Weighted medians computed from `Tracedata.hdf5` agree with `QuartilesTable.csv` to a median absolute difference of `0.0091 K` on temperature and `0.00012–0.00044 dex` across the five $\log_{10}$ abundances (`data-manifest.json`). From `Tracedata.hdf5` we also extract the 2.5 % and 97.5 % quantiles needed for the 95 % credible intervals (K2b), which `QuartilesTable.csv` omits.
3. **Absence of the 2,997 official challenge test set (Deviation D1 / BA Risk R5):** Neither `Level2Data` nor `Level1Data` contains the shifted 2,997-spectrum NeurIPS 2022 competition test set (chemical-equilibrium / cloudy forward models). The 14,624 `level1_only` instances share the same parameter ranges and SNR distribution as Level 2; after excluding planet configurations present in `train`, **3,529** `level1_only` instances with nested-sampling retrievals serve as an independent unseen-planet evaluation set.
4. **Spectra store noise-free forward-model depths plus $1\sigma$ error bars (Deviation D5):** Measuring the normalised second difference across adjacent bins gives a median ratio of `0.27` (`0.2747` in [evidence/data-checks.json](evidence/data-checks.json)) against the `0.67` expected for independent Gaussian white noise, confirming that `instrument_spectrum` holds the clean noiseless forward-model transit depth $d(\theta)$ while `instrument_noise` gives the observational $1\sigma$ uncertainty $\sigma$. Consequently, even the reference nested-sampling posteriors (computed with likelihood $\mathcal{N}(d_{\mathrm{clean}} \mid f(\theta), \sigma^2)$) over-cover the generation parameters on clean spectra (82–99.7 % at nominal 68 %, 99.9–100 % at nominal 95 % on the 1,962 validation spectra with NS, `data-checks.json`). Training therefore uses dynamic observational noise augmentation $d + \mathcal{N}(0, \sigma^2)$ per epoch, and calibration is reported both on clean spectra against the NS coverage baseline (US-4.4) and on noisy realisations against the nominal 68 / 95 % $\pm 5$ pp bands (K2b / H2).

---

## 2. Physical cleaning rules (Deviation D3)

Three deterministic physical validity checks (`abc_data.cleaning_mask`) filter out corrupted forward-model simulations before splitting:

| Rule | Physical rationale | Removed in Level 2 | Removed in `level1_only` |
|---|---|---:|---:|
| 1. Finite values & $\sigma_i > 0$ | Every bin depth and uncertainty must be finite with positive error bar | 0 | 0 |
| 2. $d_i < 1.0$ in all 52 bins | A transiting planet cannot occult $\ge 100\%$ of the stellar disc | **76** | 0 |
| 3. $\bar{d} / (R_p / R_s)^2 < 4.0$ | Mean effective transit radius $< 2 R_p$; beyond this limit the runaway scale height violates the plane-parallel hydrostatic assumption of the forward model (the raw tail reaches $8 \times 10^5$) | **235** | **2** |
| **Total removed / Kept** | — | **311 removed** (36 with NS) / **91,081 kept** | **2 removed** / **14,622 kept** |

---

## 3. Leakage-free group split by planet configuration (US-1.1, Deviation D2)

The 91,392 Level-2 instances reuse only **5,539** distinct star–planet configurations (up to 19 atmospheric compositions per planet). A naive instance-level random split leaks the host star and bulk planet radius $(R_p/R_s)^2$ and surface gravity across splits. `exo_ml.splits.group_split` (seed `20261205`) partitions the cleaned Level-2 data strictly by **planet configuration** (`splits.check_disjoint` verifies zero configuration overlap):

| Split | Role | Instances | With NS retrieval | Distinct planet configurations |
|---|---|---:|---:|---:|
| `train` | Model fitting, feature scaler & OOD range/covariance estimation | **73,808** | 17,788 | 4,459 |
| `val` | Early stopping, Optuna HPO, model selection (§4), OOD 95th-percentile threshold | **8,086** | 1,962 | 496 |
| `heldout` | Locked final in-distribution evaluation (H1–H4, K2, K3a, SHAP) — **used once** | **9,187** | **2,202** | 557 |
| `level1_only` (unseen configs) | Independent check on Level-1 planets absent from Level 2 and `train` (D1) | 14,622 total | **3,529** (unseen config + NS) | — |

---

## 4. Parameter prior ranges in the training split

Values from `ml/scripts/data_checks.py` ([evidence/data-checks.json](evidence/data-checks.json)).

| Code | Physical quantity | Unit | Train min | Train max | Train median |
|---|---|---|---:|---:|---:|
| `temperature` | Isothermal atmospheric temperature $T$ | K | 101.02 | 5,159.72 | 1,073.42 |
| `log_h2o` | $\log_{10}$ volume mixing ratio of $\mathrm{H_2O}$ | dex | −9.00 | −3.00 | −6.01 |
| `log_co2` | $\log_{10}$ volume mixing ratio of $\mathrm{CO_2}$ | dex | −9.00 | −4.00 | −6.51 |
| `log_ch4` | $\log_{10}$ volume mixing ratio of $\mathrm{CH_4}$ | dex | −9.00 | −3.00 | −6.01 |
| `log_co` | $\log_{10}$ volume mixing ratio of $\mathrm{CO}$ | dex | −6.00 | −3.00 | −4.50 |
| `log_nh3` | $\log_{10}$ volume mixing ratio of $\mathrm{NH_3}$ | dex | −9.00 | −4.00 | −6.48 |
