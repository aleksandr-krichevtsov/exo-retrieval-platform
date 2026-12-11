"""exo_ml — the machine-learning part of the platform (criterion Machine Learning, topic E6).

Neural surrogate for exoplanet atmospheric retrieval trained on the Atmospheric Big Challenge (ABC) database
(Changeat & Yip 2023, Zenodo 10.5281/zenodo.6770103, CC BY 4.0) and compared with its nested-sampling posteriors.

Modules
  abc_data   reading and checking the ABC release, nested-sampling summaries, data cleaning
  splits     leakage-free split by planet configuration
  features   spectrum -> feature vector (numpy only, shared with the inference service)
  flows      conditional masked autoregressive flow (MAF) in PyTorch
  models     the compared models with one interface (prior-mean, gradient boosting, Gaussian MLP, flow, ensemble)
  metrics    K2 agreement with nested sampling, coverage, PIT, NLL, MAE/RMSE, bootstrap confidence intervals
  ood        reliability flag: training-range checks and Mahalanobis distance
  export     model bundle for the inference service (numpy runtime, no PyTorch in the service image)
  explain    SHAP wavelength-bin attribution against molecular absorption bands
  tracking   MLflow helpers (local file/SQLite store)
  cli        command-line prediction and bundle inspection tool with structured JSON logging
"""

PARAMETERS = ["temperature", "log_h2o", "log_co2", "log_ch4", "log_co", "log_nh3"]
"""Codes of the six ABC parameters, in the column order of FM_Parameter_Table.csv and of the trace data
(planet_temp, log_H2O, log_CO2, log_CH4, log_CO, log_NH3). The codes are the ones of catalog.parameter."""

__version__ = "0.1.0"
