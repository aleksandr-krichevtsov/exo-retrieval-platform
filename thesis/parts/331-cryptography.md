## Cryptography {#sec:adr-crypto}

**Context.** A reader must be able to verify that a published result comes from the released model and was not changed.

**Decision.** First, a manifest lists the SHA-256 hashes of the released files, and in the cloud the inference service starts only with a model file of the expected hash. Second, each entry of the experiment log contains the hash of the previous one. Third, the publisher signs a public result on a separate computer with Ed25519 (about 128-bit security [@josefsson2017eddsa]); the signature also covers the type of the content [@dsse2024protocol]. The signing key never reaches the server; the public key is enough to verify a result.

**Alternatives.** Signing on the server with Azure Key Vault would be automatic, but an intruder could sign false results; Key Vault also lists no Ed25519 keys [@microsoft2026keyvault].

**Requirements** (@@app:adr-crypto)**.** Threat model, key management, {{crypto_tests}} tests. In simulated attacks, all 1,002 changes of a bit in the model file were detected, and none of 4,288 altered signed messages was accepted. *Limitation:* the log alone does not reveal its complete rewrite, but its signed checkpoint does; so far one example result has been signed.
