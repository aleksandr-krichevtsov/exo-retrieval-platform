# Cryptography: integrity and authenticity of models, data and published results (Criterion 7)

**Status:** implemented, tested and verified on GitHub Actions (`integrity.yml`); the publisher's **production key** (`kid` `1ad34b6f7dc6d65a…`, created `2026-12-11T16:02:05Z`) is active and signs all committed artefacts (`--require-purpose production` passes; initial demo key `e5f6ca2d…` retired `2026-12-11T16:06:14Z`, see 7) · **Date:** 11 December 2026 · **Component:** `integrity/` (Python package `exo_integrity` and a zero-dependency Node.js verifier), model pin in `services/inference/surrogate_backend.py` · **Full report:** [`report.md`](report.md) · **Threat model:** [`threat-model.md`](threat-model.md)

## 1. Context

The platform publishes retrieval results (atmospheric parameters with credible intervals) that a reader may reuse in a paper. Three questions follow, and none of them is answered by passwords or TLS:

1. Is the model that produced a result the model that was released and evaluated (`surrogate-abc-v1.npz`, SHA-256 `abf5d7d3…1618`), or a substituted file?
2. Has the record of what was run and published been altered afterwards?
3. Did the stated publisher really vouch for this result, and can they later deny it?

Existing cryptography (Argon2id passwords, JWT HS256, hashed reset tokens, SHA-256 of spectra and models in provenance records) protects accounts and stores hashes; it does not authenticate published results. This criterion adds that layer. The platform does not store secrets of its own here and encrypts no data, so symmetric and asymmetric **encryption** is not used (see 5, alternatives, and the threat model section 6).

## 2. Decision

| Need | Mechanism | Where |
|---|---|---|
| Integrity of inputs and models | SHA-256 manifests; model pin checked by the inference service (fail closed) | `integrity/exo_integrity/manifest.py`, `services/inference/surrogate_backend.py` |
| Tamper-evident history | Append-only JSONL log, each entry hashes the previous one; signed checkpoint and CI prefix check as anchors | `chain.py`, `checkpoint.py`, `scripts/check-append-only.sh` |
| Authenticity and non-repudiation | Ed25519 signatures in DSSE envelopes, made offline by the publisher, verified by anyone in Python or Node.js | `dsse.py`, `publish.py`, `verify/verify.mjs` |
| Key management | OpenSSH-format encrypted private key; public key ring with status and purpose; retire and revoke commands | `keys.py` |

Publication model: the online platform never holds the signing key. A publisher (curator) fetches a **public** result from `GET /api/registry/public/results/{id}`, checks that its `provenance.modelArtifactSha256` belongs to the release manifest, and signs it on their own machine. The platform freezes shared results in the database (existing criteria), so the signed content cannot drift from the stored one.

Diagrams: [`diagrams/architecture.png`](diagrams/architecture.png) (where cryptography is applied) and [`diagrams/publish-sequence.png`](diagrams/publish-sequence.png) (publication flow); sources in the same folder (`.mmd`).

![Architecture: where cryptography is applied](diagrams/architecture.png)

![Publication sequence](diagrams/publish-sequence.png)

## 3. Claimed → where → how to check

| # | Claim | Where | How to check |
|---|---|---|---|
| 1 | SHA-256 manifest of the model bundle and release files, deterministic | `integrity/manifests/release-0.1.0.json` (15 files); `manifest.py` | `python -m exo_integrity manifest verify integrity/manifests/release-0.1.0.json --root .` |
| 2 | Release manifest is signed | `integrity/manifests/release-0.1.0.dsse.json` | `bash integrity/scripts/verify-repo.sh` |
| 3 | The inference service refuses a wrong model | `surrogate_backend.py` (`MODEL_SHA256`) | `cd services/inference && python -m unittest test_model_backend.SurrogateIntegrityPin` (8 tests); `evidence/attacks.json` section `A2_pin_in_inference_service`; `evidence/model-pin-demo.txt` (exit code 3) |
| 4 | Hash-chained experiment log with verification | `integrity/log/experiment-log.jsonl`, `chain.py` | `python -m exo_integrity log verify integrity/log/experiment-log.jsonl --checkpoint integrity/log/checkpoint.dsse.json --keys integrity/keys/keys.json` |
| 5 | Truncation and full rewrite are detected with an anchor | signed checkpoint; `check-append-only.sh`; CI job `artefacts` | `python integrity/scripts/attacks.py` and `evidence/attacks.json`; `tests/test_append_only.py` |
| 6 | Published results are signed with Ed25519 | `evidence/exo.abc.heldout-planet-4.result.dsse.json` | `python -m exo_integrity result verify <file> --keys integrity/keys/keys.json --release integrity/manifests/release-0.1.0.json`; the same with `node integrity/verify/verify.mjs result …` |
| 7 | Signature scheme is correct | RFC 8032 known-answer tests; DSSE PAE test vector from the specification | `python -m pytest integrity/tests/test_dsse_keys.py` |
| 8 | Tampering is detected | `scripts/attacks.py` | 1,002 of 1,002 single-bit flips of the model bundle detected by manifest verification, and 202 of 202 refused by the service's pin check (`SurrogateBackend.load`); 3,776 payload and 512 signature bit flips of a 472-byte test envelope accepted 0 times (`evidence/attacks.json`) |
| 9 | Threat model with residual risks | `threat-model.md` | Read; every row names its test or measurement |
| 10 | Key management documented and implemented | `keys.py`, `integrity/README.md`, section 7 below | `python -m exo_integrity key generate --help`, `key retire`, `key revoke`; tests in `test_dsse_keys.py` |
| 11 | Performance and complexity measured | `scripts/bench.py` → `evidence/benchmark.json` | `python integrity/scripts/bench.py` |
| 12 | Theory compared with measurement | `scripts/birthday.py`, `scripts/timing.py` | `evidence/birthday.json`, `evidence/timing.json`; report section 5 |
| 13 | Automated tests with coverage | `integrity/tests`, `verify/verify.test.mjs` | 205 Python tests, 97 % branch coverage of `exo_integrity` (gate 94 % in `integrity.yml`, originally 90 % in `evidence/coverage-integrity.txt`), 5 Node test groups |
| 14 | Existing platform cryptography inventoried and checked | section 4 and `report.md` section 4 | `cd services && node ../integrity/scripts/argon2-params.mjs` (`evidence/argon2-params.json`); source files named in section 4 |
| 15 | CI | `.github/workflows/integrity.yml` | jobs `python`, `node`, `artefacts` (green on GitHub Actions); `actionlint` reports no findings (`evidence/actionlint.txt`) |
| 16 | Standards and literature | `report.md` references | opened and checked (see section 9 for the two exceptions) |
| 17 | End-to-end on the running platform | `scripts/e2e-publish.sh`, `evidence/e2e-publish-transcript.txt` | needs the platform stack running (`MODEL_BACKEND=surrogate`) |

## 4. Cryptography already in the platform (inventory)

Checked in the code on 11 December 2026; this criterion did not change these parts.

| Mechanism | Detail | Source |
|---|---|---|
| Password hashing | Argon2id through the Node package `argon2` 0.41.1 with default parameters. Measured hash prefix `$argon2id$v=19$m=65536,t=3,p=4`, 16-byte salt, 32-byte tag. Same values as the second recommended option of RFC 9106 (t = 3, p = 4, m = 2^16 KiB). About 119 ms per hash and 124 ms per verification on the measurement VM | `services/identity`; `evidence/argon2-params.json` |
| Session tokens | JWT with HS256 only (algorithm pinned), issuer `exo-identity` checked | `services/common/src/auth.ts` |
| Secret comparison | `timingSafeEqual` | `sameSecret` in the same module |
| Password reset | 32 random bytes; only the SHA-256 of the token is stored | identity service |
| Provenance | SHA-256 of the spectrum and of the model bundle in `registry.provenance_records`; `catalog.model_versions.artifact_sha256` | database schema, migrations |
| Immutability of shared results | database triggers freeze content, values and provenance | migrations |
| Model/code sync | `ml/scripts/check_model_sync.py` | ML criterion |

Not present: encryption of data at rest in the application (storage encryption is a hosting matter) and TLS configuration inside the repository (deployment criteria).

## 5. Alternatives considered

| Decision | Chosen | Alternatives | Why |
|---|---|---|---|
| Signature algorithm | Ed25519 | RSA-PSS 3072; ECDSA P-256 | Small keys (32 B) and signatures (64 B), no per-signature random nonce, simple strict verification, approved in FIPS 186-5. Azure Key Vault can sign with ECDSA and RSA but not with Ed25519, which is the main cost of this choice (section 7) |
| Envelope | DSSE (PAE) | Raw signature over file bytes; JWS; Sigstore bundle | The signed bytes include the payload type, so a signature for one kind of object cannot be replayed as another. Small spec (v1.0.2). Sigstore was not evaluated (it was not needed for an offline publisher) |
| Log integrity | Hash chain + signed checkpoint + git prefix check | Merkle tree with consistency proofs (RFC 9162 style); external timestamping service; blockchain | The chain is simple and enough for a log of hundreds to thousands of entries edited by one team. A Merkle tree gives logarithmic proofs, which are not needed at this size. Anchors are explicit instead of assumed |
| Model protection | Pin of SHA-256 checked at load | Signature check of the bundle at load; no check | A pin needs no key in the service and one constant comparison. A signature would let releases rotate without redeploying the pin, at the cost of shipping a public key and verification code in the service |
| Hash function | SHA-256 | SHA-512, SHA-3, BLAKE2/3 | Standard (FIPS 180-4), available in every runtime used here, 128-bit collision resistance, throughput not a bottleneck (section 6) |
| Key file format | OpenSSH private key with bcrypt_pbkdf (64 rounds) | PKCS#8 `BestAvailableEncryption`; PKCS#12 | See decision D-7 (section 7): PKCS#8 uses only 2,048 PBKDF2 iterations |
| Who signs | Offline publisher | Online service with a key in Key Vault or a secret | A compromise of the online service would otherwise allow forged publications |
| Encryption of data | Not used | AES-GCM for stored spectra; TLS in service mesh | No confidentiality requirement exists in the platform description; adding encryption without a threat would be decoration |

## 6. Measurements (summary)

Machine: Intel Xeon 2.30 GHz, 2 shared vCPUs, Python 3.13.18, `cryptography` 50.0.1, OpenSSL 3.0.13, Node 22.23.5. Values are medians from `evidence/*.json`. The VM is shared: two runs of the same script on the same day differed by up to 30 % in throughput (for example SHA-256 on 16 MiB: 1,812 MB/s in an earlier run, 1,311 MB/s in the final one), so absolute numbers are indicative only and relative comparisons are more reliable.

| What | Result (final run) |
|---|---|
| SHA-256 throughput (Python `hashlib`) | 139 MB/s (64 B messages), 971 MB/s (1 KiB), 1,510 MB/s (64 KiB), 1,831 MB/s (1 MiB), 1,311 MB/s (16 MiB). OpenSSL `speed`, 16 KiB blocks: about 1,801 MB/s. Node, 16 MiB: 1,088 MB/s |
| Hashing the 15,989,967-byte model bundle | about 9 to 12 ms, from the throughput range 1.3 to 1.8 GB/s (own calculation) |
| Log append (300 entries with `fsync`, 2,000 without) | 6,615 entries/s with `fsync` per entry (about 151 µs each); 10,350 entries/s without. The append reads the whole file to check the last entry, so the rate falls as the log grows; it was measured on short logs only |
| Log verification, 20,000 entries (6,017,780 bytes) | Python 42,573 entries/s; Node 57,684 entries/s including process start-up |
| Ed25519, 1 KiB message, Python | sign 29.0 µs; verify 88.5 µs; with DSSE wrapping sign 33.5 µs, verify 97.7 µs |
| Ed25519, Node | sign 36.2 µs; verify 92.7 µs |
| OpenSSL reference | 30,220 signatures/s and 10,974 verifications/s per process |
| Passphrase unlock of the private key | 484 ms median (20 runs, 64 bcrypt_pbkdf rounds); the key container of the first design unlocked in 0.33 ms (`evidence/key-container-kdf.json`) |
| Argon2id of the platform (existing) | 119 ms per hash, 124 ms per verification |
| Attack simulation, model bundle | 1,002 of 1,002 single-bit flips detected by manifest verification (positions: first byte, last byte, 1,000 drawn with a fixed seed); 202 of 202 single-bit flips refused by the real pin check in the inference service; truncated, extended, empty, zero-filled, other content, deleted: all detected by manifest verification |
| Attack simulation, log | with the chain alone: edit-and-recompute-all 0 of 50 detected, delete-renumber-reseal 0 of 50, tail truncation 0 of 49; with an anchor: 50, 50 and 49 detected. Other edits, swaps and duplications are detected by the chain alone |
| Attack simulation, envelope (472-byte test payload, 64-byte signature) | 3,776 payload bit flips and 512 signature bit flips: 0 accepted; S + L malleability, truncated and zero signatures, relabelled payload type, unknown key, forged `keyid`: all rejected |
| Birthday experiment (truncated SHA-256) | measured mean draws to first collision divided by the theory (√(πN/2) + 2/3, N = 2^k): 0.944 (16 bit), 1.049 (20), 1.128 (24), 1.007 (28), 0.906 (32), 1.153 (36), 1.153 (40). Six of seven theory values lie within two standard errors of the measurement; at 24 bits it lies at 2.2 standard errors (one of seven tests slightly outside is not unusual by chance, but is reported) |
| Timing of hash comparison (Python) | difference of medians, mismatch in last minus first character: `==` +0.565 ns (95 % bootstrap interval 0.492 to 0.620; median call 38.5 ns); `hmac.compare_digest` −0.005 ns (−0.125 to 0.125; median call 98.4 ns) |

How to read the timing result: for `==` the interval excludes zero (a difference of 1.5 % of the call time), for `compare_digest` it includes zero. An earlier run on the same machine (not saved) gave +0.052 ns with an interval that excluded zero, so differences of this size are within the run-to-run noise of the method. The experiment can neither prove that `compare_digest` is constant time nor exclude differences below its resolution. The reason for using the function is its documented purpose (Python documentation: designed to prevent timing analysis).

Theory comparison: SHA-256 collision resistance is 128 bits (NIST SP 800-107 Rev. 1, Table 1) and the birthday bound for full 256-bit digests is about 1.25 × 2^128 ≈ 4.3 × 10^38 draws (own calculation, same formula as in the experiment). Ed25519 is intended for about 128-bit security (RFC 8032, section 1). Bernstein et al. report 109,000 signatures and 71,000 verifications per second on a quad-core 2.4 GHz Westmere Xeon; the 71,000 figure uses batch verification (batches of 64), and a single verification took 273,364 cycles for short messages, about 114 µs at 2.4 GHz (own calculation). This work measures 88.5 µs for one verification in one Python process (about 11,300 per second, own calculation) and 29.0 µs for one signature. The two are of the same order of magnitude; the hardware generation, library and message sizes differ, so no finer comparison is made.

## 7. Decisions, defects found, known limitations

**Decisions** (full log in the project decision log; numbers S4-x):

* **D-1 Offline publisher signs.** The service does not hold a key. Cost: publication is a manual step.
* **D-2 DSSE with a strict verifier.** Our verifier accepts only canonical standard base64, rejects extra fields, S ≥ L and unknown payload types. The DSSE specification says verifiers must accept both standard and URL-safe base64; this is a **documented deviation** (own profile, interoperability with generic DSSE tools is not claimed). The specification also says the `keyid` must not be used for security decisions; we use it only to find a key and reject an envelope whose `keyid` does not match the key that verifies.
* **D-3 Canonical JSON with integers only.** Floats are excluded to avoid platform-dependent formatting; shared test vectors for Python and Node.
* **D-4 Checkpoint and prefix check as anchors.** The chain alone cannot detect rewrite or truncation (measured above).
* **D-5 Pin optional, fail closed when set.** A pin is off by default to keep existing deployments working; a malformed pin raises an error rather than being ignored. The pin is read only by the surrogate backend: with `MODEL_BACKEND=stub` it is ignored without a warning. A mismatch stops the service with exit code 3, a malformed pin with exit code 1.
* **D-6 Production key active; initial demo key retired.** During the initial 11 December session, a `demo` key (`e5f6ca2d…`, created `12:56:12Z`) signed the initial demonstration artefacts and its private part was destroyed. Later the same day the publisher generated the offline `production` key (`kid` `1ad34b6f7dc6d65a7cd66c5bdba97859a3bb74a76d88bd9bf75075ebd397b390`, `16:02:05Z`) on their own machine, retired the demo key (`16:06:14Z`), and re-signed the release manifest (`16:07:00Z`), the published result (`16:08:16Z`), and the log checkpoint (`16:08:29Z`). All three committed artefacts pass verification with `--require-purpose production`, which refuses the retired demo key.
* **D-7 Private key container (defect found in my own first design).** The first version used PKCS#8 `BestAvailableEncryption`. Inspection with `openssl asn1parse` showed PBKDF2-HMAC-SHA256 with only 2,048 iterations (unlock 0.33 ms; `evidence/key-container-kdf.json`, reproduced by `integrity/scripts/legacy_kdf_check.py`), which makes passphrase guessing cheap, and the library documentation says the algorithm is a curated choice that can change. It was replaced by the OpenSSH container with bcrypt_pbkdf (64 rounds, about 0.48 s per guess). The change needs the `bcrypt` package; PKCS#8 keys made elsewhere can still be loaded.
* **D-8 Azure Key Vault has no Ed25519.** The Key Vault documentation (key types, algorithms and operations) lists ECDSA, RSA and HMAC for signing. A production key therefore lives in an encrypted file on the publisher's machine. If hosting in Key Vault is required later, either keep the encrypted file as a Key Vault secret with a separate passphrase, or move to ECDSA P-256 (and change the verifiers).
* **D-9 Verifier that did nothing (found by running the tests on Windows).** The Node verifier decided whether it was started as a program by comparing its module URL with `file://` + `argv[1]`. In a directory whose name contains a space (the student's `DIPLOMA PROJECT`) and on Windows the two strings differ; the program then did nothing and exited with code 0, that is, a verifier that reports success without checking. The comparison is now made on real file paths, and a regression test runs the verifier from a directory with a space and requires exit codes 0, 1 and 2. The Linux CI could not see it because the repository path there has no space.

**Key management** (details in `integrity/README.md` and the threat model): the publisher generates the production key on their own machine with a passphrase, commits only the public key, tells the verifier the `kid` through a second channel; `key retire` for planned rotation, `key revoke` after a compromise.

**Known limitations**

* The chain proves integrity only from the moment an entry exists in a place the attacker cannot rewrite; it says nothing about earlier history.
* Truncation and a full rewrite are detected only with an anchor (signed checkpoint, git history, CI check).
* A retired demo key (`e5f6ca2d…`, retired `2026-12-11T16:06:14Z`) remains in `integrity/keys/keys.json` as history and is refused by `--require-purpose production`. All committed DSSE artefacts are signed by the active production key (`1ad34b6f7dc6d65a…`); associating that key with the real publisher still relies on out-of-band distribution of its `kid`.
* A compromised publisher machine can sign anything; the platform does not protect against that.
* A valid signature does not mean that the model's answer is scientifically correct (see the ML criterion for accuracy and calibration).
* **What the signed claim "released model" rests on.** The model digest in a result's provenance is taken from the catalog record of the model version (`catalog.model_versions.artifact_sha256`), not computed from the file the service loaded. The service keeps the digest of the loaded bytes in memory (`artifact_sha256`) but does not log or return it. Only with the pin set is the loaded file tied to the released digest; without it a substituted file with an unchanged catalog record would still produce results carrying the released digest.
* The pin of the model is off unless `MODEL_SHA256` is set; `docker-compose.yml` passes the variable through (one line added in this criterion), and the compose change was **not** validated with Docker in the cloud session; check `docker compose config` locally.
* No encryption is implemented, so chosen-plaintext and chosen-ciphertext attacks are not applicable and were not simulated. Brute force is addressed for hashes (birthday experiment, section 6) and for the key passphrase (unlock cost).
* The timing experiment runs in Python at nanosecond resolution on a shared VM; it cannot exclude smaller differences.
* The Node verifier is deliberately smaller than the Python one. It checks signatures, key policy, canonical form, the chain and the model digest, but not every semantic rule of the Python verifier (for example it does not check that a result has parameters, the format of the spectrum digest, duplicate or unsorted manifest paths, the line-length limit, or the status and creation date of key-ring entries). A result accepted by Node and rejected by Python is possible; the reverse was fixed during review. Python is the reference verifier; Node requires `--release` (or `--no-release-required`).
* **Platforms.** All measurements and the CI run on Linux. On Windows the Python tests that need a working `bash` are skipped when `bash` is the WSL launcher without a distribution, the file-mode check of the key file is skipped (Windows does not keep POSIX permission bits; the passphrase and the NTFS access rules protect the file), and the log lock falls back to a lock file. A Windows checkout may also convert line endings of text files to CRLF in the working copy (the repository's `.gitattributes` keeps LF in the index and in the commits, and CI checks out LF). Manifests hash exact bytes, so such a copy fails verification (`SIZE_MISMATCH`, with a message that names the line endings as the cause); `git checkout -- <file>` or a fresh clone gives the bytes that were signed. Normalising line endings before hashing was rejected because it would make two different byte sequences verify as one. The parallel-append test was rewritten to start separate interpreters because Windows has no `fork`; whether the lock file is safe under Windows contention was **not** measured in the cloud session and is confirmed only by the student's run of the tests on Windows (see the decision log, S4-E7).
* The append of a log entry reads the whole file, so its cost grows with the log; the 6,615 entries/s apply to logs of a few hundred entries.
* The CI workflow `integrity.yml` runs green on GitHub Actions on every push and pull request; `pip-audit` reported no known vulnerabilities for the pinned runtime requirements on 11 December 2026 (the result changes as vulnerabilities are published).

## 8. Requirements checklist

| Requirement | Status | Evidence |
|---|---|---|
| Theory review that justifies the choice of algorithms | ✅ | `report.md` sections 2 and 3, section 5 above |
| Architecture diagram showing where cryptography is applied | ✅ | `diagrams/architecture.png` |
| Working prototype | ✅ | `integrity/`, end-to-end transcript |
| Security assumptions, key management and dependencies documented | ✅ | `threat-model.md`, section 7, `integrity/requirements.txt` |
| Confidentiality | ⚠️ not claimed | No requirement; explained in section 1 and in the threat model |
| Integrity | ✅ | sections 2, 3, 6 |
| Authentication | ✅ relative to a key | active production key `1ad34b6f7dc6d65a…` since 11 Dec 2026 (`kid` communicated out of band); initial demo key `e5f6ca2d…` retired |
| Non-repudiation | ⚠️ conditional | holds while the offline production key (`1ad34b6f7dc6d65a…`) remains under the publisher's sole control (no software can prove host non-compromise) |
| Threat model | ✅ | `threat-model.md` |
| Performance analysis (latency, throughput, complexity) | ✅ | section 6, `report.md` section 5 |
| Standards (NIST, RFC) | ✅ | FIPS 180-4, FIPS 186-5, SP 800-107, RFC 8032, RFC 9106 |
| Functional tests | ✅ | 205 + 5 test groups |
| Robustness tests | ✅ | tampering matrix, malformed input tests |
| Attack simulation | ✅ for integrity attacks; N/A for encryption attacks | `attacks.json`; no encryption |
| Report with the required sections and references | ✅ | `report.md` |
| Source code with documentation | ✅ | `integrity/README.md` |
| Production key and the real publisher identity | ✅ production key active (11 Dec 2026) | Offline production key `1ad34b6f7dc6d65a…` generated by the student; release manifest, checkpoint and published result re-signed and verified with `--require-purpose production`; initial demo key `e5f6ca2d…` retired |

## 9. References

The full list with details is in `report.md`. Sources used here: FIPS 180-4; FIPS 186-5; NIST SP 800-107 Rev. 1; RFC 8032; RFC 9106; the DSSE protocol specification v1.0.2; Bernstein et al. 2012 (the numbers of the CHES 2011 version of the paper); Microsoft documentation of Azure Key Vault keys; Python documentation of `hmac.compare_digest`. Two exceptions to "opened and checked": NIST SP 800-57 was consulted only through its table of contents, and the OpenSSH key format document was checked against keys generated by this component.

## 10. Use of AI tools

Claude (Anthropic) wrote the code, tests, scripts and these documents in a working session with the student, ran every measurement quoted here, and read the cited sources. The student reviews the result, runs the checks locally, commits the code, generates the production key and sends the materials to the expert. A separate read-only review (a second agent that could not edit files) checked the diff, the numbers and the references; its findings (16 errors, among them a mislabelled attack test, a verifier mismatch and unsupported wording) were fixed and are recorded in the project decision log.
