# CONCLUSION

The goal was to test whether a neural surrogate can recover atmospheric parameters from transit spectra as well as nested sampling at a much lower cost. The answer is a qualified yes: for the abundances of five gases it can, for the temperature it cannot, and it says when an input is unusual.

1. **Methods and data.** Classical retrieval is slow because it repeats a physical simulation for every spectrum; a surrogate pays this cost once. The preparation of the data decided whether the comparison is fair. The ABC spectra belong to far fewer planets than their number suggests, so a random split would have tested the model on planets it knew. They also contain no noise, which a model must learn to expect.

2. **Surrogate and comparison.** The ensemble of five flows differs from nested sampling by 0.43 to 0.65σ for the gases, and with noise by less than 1σ. Its intervals are calibrated on noisy spectra, and an estimate takes 0.18 seconds on one core instead of minutes. The temperature differs by 2.89σ. The experiment with stellar and planetary values shows a way out: a spectrum alone does not fix the temperature, so the values of star and planet should become an optional input.

3. **Extraction from instrument data.** This objective was not reached. The work therefore makes no statement about spectra that a neural network extracts from detector data.

4. **Reliability.** The flag recognises more than 99% of inputs with unusual depth or noise and marks fewer than 5% of ordinary ones. It does not prove that a result is correct, and it was tested only on deviations chosen by the author. The effect of another simulator and the chain of both stages remain open.

5. **Platform.** The prototype shows that fast estimates can be stored like scientific results: with model, data, uncertainty and flag, protected from change and exportable. An archive or a research group can install it, because code, model and infrastructure are open.

The recommended use follows: screen a large sample with the surrogate, take its values for the gases as a first estimate, and run nested sampling for flagged spectra and wherever the temperature matters. The next steps are training data with clouds, temperature profiles and star spots, a comparison with retrievals of real JWST spectra, and a test with retrieval scientists and archive curators.
