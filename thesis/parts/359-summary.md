## Summary of the implementation {#sec:isummary}

The implementation turns three requirements into structure. *Trust:* every result carries its flag, the database protects shared values, and signatures make published results verifiable. *Speed:* the model runs on one processor core, and messages keep long batches away from the interface. *Reproducibility:* splits, model, images and infrastructure are files with fixed versions. The price is a system with many parts for one developer.
