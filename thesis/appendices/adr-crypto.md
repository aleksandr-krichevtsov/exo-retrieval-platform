# Cryptography: decision record and checklist {.appendix #app:adr-crypto}

**Status.** Accepted. Built on 11 December 2026; the production key has been active since that day.

**Context.** A result of the platform may be used in a paper. The reader then asks three questions that passwords and encrypted connections do not answer. Does the result come from the model that was released and tested? Was the record changed later? Does the named publisher really stand behind it? The platform publishes open scientific data, so secrecy of the results is not needed; no additional encryption was built, because no threat required it.

**Decision.** Three mechanisms answer the three questions (@@fig:crypto).

:::figure fig:crypto crypto-overview.png 17cm
Where cryptography is applied
:::

- *The right model.* A manifest lists the SHA-256 hashes of 15 files of the release, among them the model. If the expected hash is set, as in the cloud, the inference service compares it with the file and stops if they differ.
- *An unchanged history.* The experiment log is a hash chain: each entry contains the hash of the previous one. A chain can be rewritten completely by an attacker, so its state is also signed from time to time (checkpoint), and every build checks that the public log has only grown.
- *A named publisher.* The author reads a public result, compares its model with the manifest and signs it with Ed25519 on a separate computer. The signature covers the type of the content as well, so a signature for a log cannot be presented as one for a result. Anyone can verify it with the public key, in Python or in JavaScript.

**Keys.** The private key exists only in a file on the computer of the author, encrypted with a passphrase. The public keys are in the repository with their purpose and status. A key can be retired (planned change) or revoked (after a loss). The first key was used for demonstration on 11 December and retired the same day; the signed files were signed again with the production key, and the verification refuses the old one.

**Existing protection.** Passwords are stored as Argon2id hashes with parameters recommended by the standard, session tokens are signed with HMAC-SHA-256 and expire after one hour, and only the hash of a token for a password reset is stored.

**Threats considered.** An intruder on the server can replace the model (detected at the start), change stored results (the database refuses changes of the values and the provenance of a shared result; a signature reveals also a change made by the administrator of the database) or invent results (they have no signature, unless the author signs them by mistake). Not covered are an attacker who controls the computer of the author, and a model that is genuine but scientifically wrong.

@@tbl:cr-alt gives the alternatives, @@tbl:cr-meas the measurements, @@tbl:cr-check the checklist.

:::table tbl:cr-alt Alternatives for the cryptographic mechanisms

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| RSA or ECDSA signatures | Supported by Azure Key Vault | Larger keys (RSA); a random number for each signature that must never repeat (ECDSA) | Ed25519 is simpler to use without errors |
| Signing on the server with Key Vault | Automatic | An intruder on the server could sign false results | The key stays away from the server; publication is a manual step |
| Merkle tree instead of a chain | Short proofs for very long logs | More complex | The log has a few entries |
| Signature instead of a hash for the model at the start | A new model without a new setting | A key and more code in the service | One comparison is enough |
| Encryption of stored spectra | Secrecy | No requirement; keys to manage | No threat justifies it |

:::

:::table tbl:cr-meas Measurements and simulated attacks

| Test | Result |
|:-----------------------------------------------|:------------------------------------------------------|
| One bit of the model file changed, 1,002 cases | All detected by the manifest; 202 of 202 refused by the inference service |
| One bit of a signed message changed: 3,776 in the content, 512 in the signature | None accepted |
| Changed type, unknown key, second form of the same signature | All refused |
| Log of 50 entries rewritten or shortened | Not detected by the chain alone; all detected with the signed checkpoint |
| Ed25519, message of 1 KiB, Python | Signing 29 µs, verification 89 µs (medians) |
| Unlocking the private key | 0.48 seconds, which slows down guessing of the passphrase |

:::

**Consequences.** *Positive:* a reader needs neither the platform nor trust in its server. *Negative:* publication is a manual step, and the author must keep the key safe. *Neutral:* the verification in JavaScript checks fewer details than the one in Python, which is the reference.

@@tbl:cr-lim lists the known limitations.

:::table tbl:cr-lim Known limitations of the cryptography

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| A signature proves that the author approved a record, not that its values were computed correctly | A false result stored before the signing would be signed as well | Repeat the retrieval on the separate computer before signing |
| The model hash in a record comes from the catalog, not from the running service | Only the comparison at the start ties the file to the release | The service reports the hash of the loaded file |
| The comparison at the start is off unless the expected hash is set, as in the local default | A changed model file is not noticed there | Make the setting mandatory |
| The log proves nothing about the time before its first entry | Earlier changes stay unknown | – |
| Nothing in the files proves that the production key belongs to the author | A reader must confirm the key in another way, for example in person | Publish the key identifier on a page of the university |
| The checks run in a workflow of their own | A failure is visible but does not stop a release | Make it a condition of a release |
| One example result has been signed so far | The process was not tested with many results | Sign the results of the first users |

:::

{{paths}} The detailed documentation is in docs/cryptography/README.md.

:::table tbl:cr-check Requirements of the criterion Cryptography

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Theory and choice of algorithms | Met | docs/cryptography/report.md, sections 2–3 | Read |
| Diagram of the use | Met | @@fig:crypto | Read |
| Working prototype | Met | integrity/exo_integrity | integrity/scripts/verify-repo.sh |
| Assumptions, keys, dependencies | Met | docs/cryptography/threat-model.md; integrity/README.md | Read |
| Integrity | Met | manifest.py, chain.py, checkpoint.py | verify-repo.sh |
| Authentication, non-repudiation | Partly | dsse.py, publish.py | Proven only as long as nobody else has the private key |
| Confidentiality | Not claimed | Context above | – |
| Threat model | Met | docs/cryptography/threat-model.md | Each threat names its test |
| Speed, throughput, complexity | Met | docs/cryptography/evidence/benchmark.json; report.md, section 5 | integrity/scripts/bench.py |
| Standards | Met | RFC 8032, RFC 9106, FIPS 180-4 and 186-5 | Test vectors of RFC 8032 in test_dsse_keys.py |
| Functional and robustness tests | Met | integrity/tests: {{crypto_tests}} tests, coverage {{crypto_cov}} | pytest in integrity |
| Simulated attacks | Met | docs/cryptography/evidence/attacks.json | integrity/scripts/attacks.py |
| Comparison with theory and published figures | Met | birthday.json, timing.json in the same folder | report.md, section 5 |
| Report and documented code | Met | docs/cryptography/report.md | Read |

:::
