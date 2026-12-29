# Threat model of the integrity and authenticity layer

Scope: the `integrity/` component, the model pin in `services/inference`, and how they relate to the cryptography that already existed in the platform. Every row of the tables below names the code that implements the defence and the test or measurement that exercises it. "Detected" always means: the verifier returns a failure (exit code 1); numbers come from `docs/cryptography/evidence/`.

## 1. Security goals

| Goal | Claimed? | How |
|---|---|---|
| **Integrity** of model bundle, data manifests, experiment log and published results | Yes | SHA-256 manifests, hash chain, Ed25519 signatures |
| **Authentication** of the publisher of a result | Yes, relative to a key | Ed25519 signature checked against a key ring; the key ring entry says who is expected to hold the key only as far as the publisher states it out of band |
| **Non-repudiation** of authorship (the publisher cannot later deny having signed) | Yes, conditional | Holds only while the private key was under sole control of the publisher; see 5 (key compromise) |
| **Confidentiality** of data in transit or at rest | **No** (not part of this component) | Not claimed here. Transport security is a deployment matter (criterion CI/CD, containerization); the component stores no secrets and encrypts nothing |
| **Availability** | No | A denial of service is not a goal of this layer |

## 2. Assets

| ID | Asset | Where |
|---|---|---|
| A1 | Model bundle `surrogate-abc-v1.npz` (SHA-256 `abf5d7d3…1618`) | `services/inference/models/` |
| A2 | Release manifest (15 files, `manifestSha256` `3a87371d…f2d1`) | `integrity/manifests/` |
| A3 | Experiment log and its signed checkpoint | `integrity/log/` |
| A4 | Published results (signed DSSE envelopes) | repository, evidence folder |
| A5 | Private signing key | publisher's machine, never in the repository |
| A6 | Key ring (public keys, status, purpose) | `integrity/keys/keys.json` |
| A7 | Spectra uploaded by users and the registry records | database (existing criteria) |

## 3. Actors and assumptions

| Actor | Capability assumed |
|---|---|
| External attacker | Can send requests to the public API; cannot write to the repository or to the publisher's machine |
| Malicious or careless contributor | Can open a pull request; can edit any file in their branch, including the log and manifests |
| Attacker with write access to the deployment (model volume, container image) | Can replace files that the inference service reads |
| Attacker with write access to the git hosting | Can rewrite history (force push) |
| Publisher | Holds the offline signing key; trusted to sign only what they checked |
| Verifier | Obtains the public key ring and the key identifier (`kid`) over a channel the attacker does not control |

Assumptions: SHA-256 is collision and second-preimage resistant, Ed25519 is unforgeable (about 128-bit security level per RFC 8032), the Python `cryptography` library and Node.js `node:crypto` are correct, the operating system's random number generator is sound. The measured evidence checks implementation behaviour; it cannot prove these primitives secure.

## 4. Threats and defences

Legend for the last column: **T** = unit or integration test in `integrity/tests` or `services/inference`; **A** = attack simulation `integrity/scripts/attacks.py` (`evidence/attacks.json`); **M** = measurement.

| # | Threat | Defence | Residual risk | Evidence |
|---|---|---|---|---|
| T1 | **Substitution of the model bundle** (replaced or modified file) | `MODEL_SHA256` pin: the service reads the file once, hashes the bytes, compares with `hmac.compare_digest`, parses the same bytes, exits with code 3 on mismatch. Release manifest records the expected hash | The pin is optional (default: none), so a deployment that does not set it accepts any bundle. Set in `.env` / compose for production | A: 1,002 single-bit flips of the 15,989,967-byte bundle, 1,002 detected by manifest verification (A); 202 of 202 single-bit flips refused by the pin check of the inference service itself (A2); truncation, one extra byte, empty file, all-zero file of equal size, other content, deleted file: all detected by manifest verification. T: `SurrogateIntegrityPin` (8 tests); `model-pin-demo.txt` (service exits with code 3) |
| T2 | **Substitution of a data file or evidence file** listed in the release manifest | `manifest verify` recomputes SHA-256 of every listed file; path rules reject `..`, absolute and drive paths | Files not in the manifest are not covered | T: `test_hashing_manifest.py` (52 tests); CI job `artefacts` runs `verify-repo.sh` |
| T3 | **Edit of an old log entry** | Each entry's hash covers its content and the previous hash | Attacker who recomputes all later hashes is not caught by the chain alone (see T4) | A: edit with kept hash 50/50 detected; edit and reseal that entry 49/50 detected by the chain, 50/50 with an anchor |
| T4 | **Rewrite of the whole log with recomputed hashes**, or **deleting or truncating the end** | Anchors outside the log: (a) signed checkpoint (head hash and length, Ed25519), (b) `check-append-only.sh`: the log at the base commit must be a byte prefix of the log in the pull request | Without an anchor these attacks are **not** detectable (documented limit). The checkpoint only covers the log up to its signing time; entries after it are anchored by git history | A: with the chain alone: recomputed-hash rewrite 0/50 detected, delete + renumber + reseal 0/50, tail truncation 0/49; with the anchor 50/50, 50/50 and 49/49. T: `test_append_only.py`, `test_checkpoint.py` |
| T5 | **Reordering, duplicating, inserting entries** | Sequence numbers, `prev` links, canonical encoding | None known | A: swap adjacent 49/49, duplicate 50/50, forged entry with wrong `prev` 1/1 detected |
| T6 | **Forged or altered published result** | Ed25519 signature over the DSSE pre-authentication encoding (PAE); verifier recomputes the PAE itself | Signature proves what the key holder signed, not that the result is scientifically right | A: 3,776 single-bit flips of the 472-byte payload and 512 flips of the 64-byte signature, 0 accepted; zero signature, truncated signature rejected |
| T7 | **Signature malleability** (a second valid signature for the same message, S + L) | Verifier requires S < L (RFC 8032 section 5.1.7), canonical base64 only, rejects extra fields | None known | A: S + L variant rejected. T: RFC 8032 known-answer tests, `verify.test.mjs` |
| T8 | **Cross-protocol confusion** (a valid signature for a manifest or checkpoint presented as a result, or relabelled payload type) | Payload type is part of the signed PAE and is checked by the verifier against the expected type | None known | A: relabelled type, wrong expected type, replay of a valid envelope to a verifier of another type: all rejected |
| T9 | **Wrong key claimed** (envelope signed by key B but `keyid` names key A; unknown key) | `keyid` is only a lookup hint; the signature is verified with the key ring entry and a mismatch is an error. Signatures of unknown keys are ignored; at least one valid signature from the ring is required | Trust in the key ring itself (T11) | A: signed by other key claiming our `kid`: rejected; unknown key: rejected |
| T10 | **Use of a retired, revoked or demo key** | Key policy in the verifier: statuses `active`, `retired`, `revoked`; purposes `production`, `demo`; checks `revoked_key`, `signed_after_retirement`, `signed_before_key_existed`, `wrong_purpose`, `no_signing_time`. `--require-purpose production` refuses demo keys | The signing time is stated by the signer. A stolen key can claim a past time. The policy limits honest mistakes, not an attacker who holds the key | T: `test_dsse_keys.py` (key policy tests) |
| T11 | **Replacement of the key ring** (attacker adds own public key) | The ring is in the repository and changes through pull requests; the expert is told the `kid` of the production key out of band | A reviewer who does not look at the key ring diff misses it; there is no automated alert | Process only (no test) |
| T12 | **Theft of the private key file** | OpenSSH format, bcrypt_pbkdf with 64 rounds, AES-256-CTR; mode 0600; exclusive creation; passphrase only from environment variable or prompt | Weak passphrase: each guess costs about 0.48 s of one core on the measurement machine (median of 20 runs), which is slow for a human-chosen passphrase but not a barrier to a well-resourced attacker with a short one | M: `benchmark.json` (`keyUnlock`), `key-container-kdf.json`; see the defect found in the first design in the criterion document (PKCS#8 with 2,048 PBKDF2 iterations, unlock 0.33 ms) |
| T13 | **Compromise of the publisher's machine** (malware reads the unlocked key, or signs what the attacker wants) | Out of scope for software; recommended: dedicated machine or account, hardware key in future work | **Accepted.** An attacker who controls the machine can sign anything | Not tested |
| T14 | **Repudiation by the publisher** ("I did not sign this") | Signature, signing time in the payload, `result_published` entry in the log, signed checkpoint, git history | Conditional on sole control of the offline production key (`1ad34b6f7dc6d65a…`, active since 11 December 2026): weak if the key was ever shared or the publisher's machine compromised. The initial demo key (`e5f6ca2d…`, retired 11 December 2026) gave no non-repudiation (its private part was destroyed and it was never tied to a person) | Design argument |
| T15 | **Timing side channel on hash comparison** | `hmac.compare_digest` for the model pin and the existing `timingSafeEqual` for secrets in the identity service | Python-level measurement cannot exclude differences below its resolution | M: `timing.json` (see the criterion document for the numbers and their interpretation) |
| T16 | **Brute force or collision attack on SHA-256 / truncated hashes** | Full 256-bit digests everywhere; no truncation in the protocol | None known for SHA-256. A birthday experiment on truncated digests shows the implementation behaves like the theory (`birthday.json`) | M: birthday experiment, 16 to 40 bits |
| T17 | **Weak password storage** (existing) | Argon2id with the library defaults (m = 65,536 KiB, t = 3, p = 4), equal to the second recommended option of RFC 9106 | Parameters are library defaults, not set in code; a library update could change them | M: `argon2-params.json` (about 119 ms per hash and 124 ms per verification on the 2-core measurement VM) |
| T18 | **Dependency compromise** (malicious or vulnerable `cryptography`, `bcrypt`) | Exact versions of the runtime libraries and of the test tools pinned in `requirements*.txt`; `pip-audit` in the CI job `python` (no known vulnerabilities on 11 December 2026); the Node verifier has no dependencies | A pinned version can still be vulnerable between audit runs | CI job `python` |
| T19 | **Tampered CI workflow** (attacker disables the check in a pull request) | Not defended by this component: the workflow file comes from the same branch | **Accepted.** Branch protection and required reviews belong to the repository settings (criterion CI/CD) | Not tested |
| T20 | **Provenance digest not tied to the loaded file.** The model digest in a result's provenance comes from the catalog record, not from the bytes the service loaded | The `MODEL_SHA256` pin ties the loaded bytes to the released digest, and the publisher checks the provenance digest against the release manifest before signing | Without the pin, a substituted file together with an unchanged catalog record yields results that carry the released digest and can be signed. The service keeps the loaded file's digest in memory but does not log or return it | Code reading (`surrogate_backend.py`, `services/retrieval/src/messages.ts`); open point for the deployment criteria |
| T21 | **Divergence between the two verifiers** (an input accepted by one and rejected by the other) | One reference verifier (Python); the Node verifier re-implements the signature, key-policy, canonical-form, chain and model-digest rules. Differences found by review (trailing newline in patterns, impossible dates, missing `--release`) were fixed and have regression tests | The Node verifier does not check every semantic rule of the Python one (see the criterion document, known limitations) | T: `test_review_fixes.py` |

## 5. Key management summary

| Topic | Decision |
|---|---|
| Algorithm | Ed25519 (RFC 8032, FIPS 186-5), 32-byte keys, 64-byte signatures |
| Generation | By the publisher on their own machine with `key generate`; the operating system's random source through the `cryptography` library |
| Storage of the private key | File in OpenSSH private key format, encrypted with a passphrase; not in the repository, not in the container image, not in chat. Backup is the publisher's duty (loss of the key means revoking it and generating a new one; old signatures stay verifiable) |
| Distribution of the public key | Key ring `integrity/keys/keys.json` in the repository, plus the `kid` (SHA-256 of the raw public key) told to the verifier through a second channel (message, defence) |
| Rotation | `key generate` for the new key, `key retire` for the old one (signatures made before retirement stay valid; signatures claiming a later time are rejected) |
| Compromise | `key revoke --reason ...`: all signatures of that key fail verification, including old ones; the affected results must be re-signed by a new key after review. |
| Azure Key Vault | Key Vault keys cannot be Ed25519 (the documented sign and verify algorithms are ECDSA, RSA and HMAC). Options if hosting is required later: keep the encrypted key file as a Key Vault secret with the passphrase held separately, or change the algorithm to ECDSA P-256 (trade-off, not evaluated here: standard ECDSA needs a per-signature nonce whose failure leaks the key, and every verifier must support P-256; Ed25519 derives its nonce deterministically) |

## 6. What is explicitly not claimed

* No encryption: therefore chosen-plaintext and chosen-ciphertext attacks do not apply to this component. They are not tested.
* No protection against a publisher who signs a wrong result on purpose.
* No identity proof of the publisher beyond the key: the key ring binds a signature to a public key (`1ad34b6f7dc6d65a…`, active production key); associating that key with a person relies on out-of-band distribution of its `kid` (the initial demo key `e5f6ca2d…` is retired and refused by `--require-purpose production`).
* No protection of the log against deletion of the whole repository.
* Side-channel resistance of the Python and Node implementations of Ed25519: the libraries were used as they are and were not audited. The only side-channel experiment is the timing measurement of hash comparison (T15).
