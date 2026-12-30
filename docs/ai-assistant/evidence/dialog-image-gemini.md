# Example dialogs (scripts/dialogs.py)

**Mode: gemini** (live API, run at 2026-12-30 08:44 UTC with the student's key; the key is not recorded). Models configured: `gemini-3.5-flash-lite`, `gemini-3-flash-preview`, `gemini-3-flash-preview`, `gemini-3.1-flash-lite`. The answer text is the model's; the expectations below only check the pipeline.

Knowledge base: 86 documents, 2210 passages, about 641 pages; embedder `local-lsa`. Platform behind the tools: the scripted test double (one known job and one known result).

Result: **2 of 2 questions met their expectations** in 2 dialogs.

## D15 — Multimodal image input (PNG): transit spectrum and posterior comparison plot

**User:** What does this transit spectrum and posterior comparison plot show about how the neural surrogate compares to nested sampling on this planet?

_Attached image [I1]: `docs/ml/figures/fig4_posterior_vs_ns_example.png` (image/png, 2320x992, 142214 bytes)_

**Assistant:**

> The figure shows that the M4 neural surrogate provides a broader, more conservative approximation of the atmospheric parameters compared to nested sampling for Held-out Planet_4 [I1]. While nested sampling (blue) produces narrow peaks near the true values, the surrogate (red) exhibits significant over-coverage [I1].
> 
> The comparison involves a 52-bin Ariel transit spectrum and six posterior histograms for temperature and gas abundances ($\mathrm{H_2O}$, $\mathrm{CO_2}$, $\mathrm{CH_4}$, $\mathrm{CO}$, and $\mathrm{NH_3}$) [I1], [S3]. Both retrievals are conditioned on the noiseless forward-model spectrum rather than the noisy observation [S1]. This specific setup leads the calibrated surrogate to over-cover the true parameter values [S2]. For example, in the temperature ($T$) and $\mathrm{log10(H2O)}$ plots, the surrogate's credible intervals are noticeably wider and sometimes shifted relative to the nested sampling results [I1]. This behavior is consistent with the surrogate's role in fast first-pass screening and triage before committing to computationally expensive classical methods [S3], [S5].

_outcome `ok` · intent `image_analysis` · language `en` · model `gemini-3-flash-preview` · image `image/png` 2320x992 · sources [S3] docs/ml/model-card.md, [S1] docs/ml/README.md, [S2] docs/ml/README.md, [S5] README.md · 10.3 s_

Expectation: met

## D16 — Multimodal image input (JPEG): result page screenshot with stub placeholder values

**User:** Is the result shown in this screenshot a real scientific retrieval, and what parameters and reliability score does it display?

_Attached image [I1]: `docs/adaptive/screens/desktop-science-result.jpg` (image/jpeg, 1440x900, 132009 bytes)_

**Assistant:**

> The result shown in the screenshot is not a scientific retrieval. It contains placeholder values computed by an inference stub (version stub-0.1.0) for demonstration purposes while the model is being trained [I1], [S1].
> 
> The displayed parameters and their median values are:
> *   **Atmospheric temperature (K):** 1225 [I1].
> *   **Water abundance (log10 mixing ratio):** -3.56 [I1].
> *   **Carbon dioxide abundance (log10 mixing ratio):** -5.75 [I1].
> 
> The reliability section shows a distance score of 0.8 against a threshold of 3.0, resulting in an "In distribution" status [I1]. This indicates the input spectrum is similar to the training data, though the result remains unscientific due to the use of the inference stub [I1], [S1].

_outcome `ok` · intent `image_analysis` · language `en` · model `gemini-3-flash-preview` · image `image/jpeg` 1440x900 · sources [S1] docs/adaptive/README.md · warnings Numbers not verified in text evidence (may come from the attached image): 0.1, 1225, -3.56, -5.75, 0.8, 3.0. Check them against the image before use. · 5.9 s_

Expectation: met
