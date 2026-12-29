---
title: "Integrity and authenticity of neural-surrogate retrieval results: SHA-256 manifests, a hash-chained experiment log and Ed25519 signatures"
author: "Aleksandr Krichevtsov (EHU / ESDC, topic E6)"
date: "11 December 2026"
---

# Abstract

A platform that publishes atmospheric parameters estimated by a neural surrogate model must let a reader check that a result was produced by the released model, that the record of what was run has not been altered, and that the stated publisher vouched for the result. This report describes and evaluates a small integrity layer built for the platform: SHA-256 manifests of data and model files, a model pin that makes the inference service refuse a substituted bundle, an append-only experiment log in which every entry contains the hash of the previous one, and Ed25519 signatures carried in DSSE envelopes, made by an offline publisher and verified by two independent implementations (Python and dependency-free Node.js). The design is justified against a threat model with explicit residual risks. Measurements on a 2-vCPU virtual machine show that SHA-256 runs at 1.3 to 1.8 GB/s, an Ed25519 verification takes about 89 µs, and the cost of a log append is dominated by `fsync`. In attack simulations, all 1,002 single-bit modifications of the 16 MB model bundle were detected by manifest verification, all 202 tried on the real pin check of the inference service were refused, and none of the 4,288 single-bit modifications of a signed test envelope was accepted; the simulations also show, as theory predicts, that a hash chain alone cannot detect truncation or a complete rewrite with recomputed hashes (0 of 49 truncations detected) unless an external anchor exists (49 of 49 with an anchor). A birthday experiment on truncated SHA-256 agrees with theory within about 15 %. Two defects found after the first implementation were fixed: a weakly encrypted private key container (found by inspection) and a verifier that silently did nothing and exited with code 0 in a directory whose name contains a space or on Windows (found when the tests were run on Windows). Following initial testing with a demonstration key (now retired), the publisher generated an offline production key (`1ad34b6f7dc6d65a…`) on 11 December 2026 and re-signed all committed artefacts; the report states what a signature does and does not prove.

**Keywords:** SHA-256, hash chain, Ed25519, DSSE, tamper-evident log, key management.

# 1. Introduction

The platform estimates six atmospheric parameters of an exoplanet and their credible intervals from a transit spectrum, using a neural surrogate of Bayesian retrieval. The accuracy of the surrogate is the subject of the machine-learning criterion. This report is about a different question: given a published result, why should anyone believe that it came from the evaluated model and was not changed afterwards?

Three requirements follow.

* **R1, integrity of inputs and models.** A substituted or corrupted model bundle must not be used silently.
* **R2, integrity of history.** The record of runs and publications must show alteration.
* **R3, authenticity and non-repudiation of publication.** A reader must be able to check, offline and with a public key, that a named key holder vouched for exactly this result, and the key holder must not be able to deny it later, provided the key was under their sole control.

Confidentiality is not a requirement of this component: published results are public by design, and the platform does not process data that the person has declared secret. Therefore no encryption is implemented; this is a deliberate decision and not an omission (section 6).

The contributions are the design (section 3), an implementation with tests and an independent verifier (section 4), a measured evaluation including attack simulations (section 5), and an honest account of limits (section 6). Existing mechanisms of the platform (password hashing, token handling) are inventoried in section 4.4 but were not changed.

# 2. Literature and standards review

**Hash functions.** SHA-256 is specified in FIPS 180-4 [1] and produces a 256-bit digest. NIST SP 800-107 Rev. 1 [3] lists 128 bits as the collision-resistance strength of SHA-256. The practical break of SHA-1 by Stevens et al. [15], which needed about 2^63.1 compression-function calls (roughly 6,500 CPU-years and 100 GPU-years), is a reminder that the margin between a generic birthday bound and a real attack can be narrowed by cryptanalysis; for SHA-256 no such attack is known to the author, and none was searched for beyond the sources cited here. *Consequence for the design:* use full SHA-256 digests everywhere and do not truncate them in the protocol.

**Digital signatures.** FIPS 186-5 [2] approves EdDSA (section 1) and specifies it by reference to RFC 8032 (section 7). RFC 8032 [5] defines Ed25519, states that it is intended for about the 128-bit security level (section 1), requires the decoded integer S to lie in 0 ≤ S < L when verifying (section 5.1.7), and notes that the signatures are not malleable because of this check (section 8.4). Brendel et al. [16] analyse the provable security of Ed25519 in theory and in practice. Bernstein et al. [11] describe the design: 32-byte keys, 64-byte signatures, and an implementation with no secret-dependent branches or array indices; they report 109,000 signatures and 71,000 verifications per second on a quad-core 2.4 GHz Westmere Xeon. *Consequence:* choose Ed25519, enforce S < L in both verifiers, and test with the known-answer vectors of RFC 8032.

**Signing envelopes.** A signature over raw bytes does not say what kind of object was signed. The DSSE specification v1.0.2 [10] signs a pre-authentication encoding (PAE) that includes the payload type and the payload length, so a signature made for one type cannot be replayed as another. The specification requires verifiers to accept both standard and URL-safe base64 and says that the key identifier must not be used for security decisions. *Consequence:* adopt DSSE and PAE; document where this work deviates (section 3.3).

**Tamper-evident logs.** Haber and Stornetta [12] studied time-stamping of digital documents so that back-dating or forward-dating is infeasible. Schneier and Kelsey [13] describe secure audit logs in which entries written before an attacker compromises the machine cannot be modified undetectably. Crosby and Wallach [14] present efficient data structures for tamper-evident logging; they point out that a hash-chain-based proof must include the intermediate events, and discuss committing to the log head in a place that an attacker cannot rewrite. RFC 9162 [8] specifies Certificate Transparency 2.0, in which a log is an append-only Merkle tree with consistency proofs. *Consequence:* a hash chain is simple but proves an event only together with its successors, and any chain needs an external anchor of its head. At the size of the experiment log of this platform (tens to thousands of entries, one team), a Merkle tree is not needed; the anchor is.

**Password hashing and tokens (existing platform parts).** RFC 9106 [7] specifies Argon2 and recommends parameter sets; its second recommended option is t = 3, p = 4, m = 2^16 KiB with a 128-bit salt and a 256-bit tag. RFC 8725 [9] gives best current practices for JSON Web Tokens, including algorithm verification (section 3.1) and issuer validation (section 3.8). *Consequence:* the inventory in section 4.4 compares the platform's settings to these documents.

**Key management.** NIST SP 800-57 Part 1 Rev. 5 [4] is the NIST guidance on key management; its table of contents covers cryptoperiods, key states and compromise recovery. The body of the document was not read for this report; it is cited only as the framework for the life-cycle states used in section 3.5. For storing the private key, the OpenSSH key format [19] records the cipher, the key-derivation function (bcrypt) with its salt and rounds. The Azure Key Vault documentation [20] lists the key types and the sign and verify algorithms it supports; Ed25519 is not among them.

**Implementation references.** `hmac.compare_digest` is documented as designed to prevent timing analysis [17]. The Python `cryptography` library documents Ed25519 signing (64-byte signatures) and verification that raises `InvalidSignature` [18].

**What the review adds to the design.** (1) Full-length SHA-256 and Ed25519 are the standard-conforming minimum. (2) The envelope must bind the payload type (DSSE). (3) A hash chain needs an anchor, which became the signed checkpoint and the git prefix check. (4) The key store must be tied to a real key-management story; Key Vault cannot hold Ed25519, so the production key is a passphrase-protected file.

# 3. Method: design

## 3.1 Architecture

Figure 1 shows where cryptography is applied. Figure 2 shows the publication flow.

![Where cryptography is applied in the platform](diagrams/architecture.png)

![Publication of a result](diagrams/publish-sequence.png)

The online services never hold the signing key. A publisher (curator) works on their own machine with the `exo-integrity` command-line tool.

## 3.2 Hashing, manifests and the model pin

A manifest (`exo.manifest/v1`) lists relative paths, sizes and SHA-256 digests of files and is itself hashed; the output is deterministic. Path rules reject parent directory components, absolute paths and drive letters. The release manifest of version 0.1.0 covers 15 files: the model bundle, the database seed, the ML protocol, the data manifest, the model card and the evidence files of the ML criterion.

The inference service reads the model file once, hashes the bytes, compares the digest with the value of `MODEL_SHA256` using `hmac.compare_digest`, and then parses the same bytes (no check-then-use gap between hashing and loading). If a pin is set and does not match, the service raises `ModelIntegrityError` and exits with code 3. A malformed pin is an error. The digest of the loaded bundle is kept as an attribute of the backend; it is not logged or returned by the API.

## 3.3 Hash-chained experiment log

Each line of `experiment-log.jsonl` is a JSON object with the fields `seq`, `time`, `type`, `data`, `prev` and `hash`, where

hash_i = SHA-256( "exo-integrity/chain/v1" ‖ 0x00 ‖ canonical_json(entry without `hash`) )

and `prev` of the first entry is 64 zeros. The domain-separation prefix keeps these digests from being confused with other SHA-256 uses. Canonical JSON means integers only (within ±(2^53 − 1)), no floats, keys restricted to `[A-Za-z0-9_]{1,64}`, sorted, compact, ASCII with lowercase `\uXXXX` escapes; every line must equal its canonical form byte for byte, which removes ambiguity between parsers. Appends take an exclusive lock and can `fsync` every entry. The chain detects an edit, deletion, insertion, reordering or duplication of an entry that is not accompanied by recomputation of all later hashes.

Two **anchors** cover what a chain cannot: a *signed checkpoint* (head hash and length signed with Ed25519), and a *prefix check* in CI that requires the log at the base commit to be a byte prefix of the log in a pull request.

## 3.4 Signatures

A published result is the JSON of `GET /api/registry/public/results/{id}` wrapped in a payload with the schema, the signing time, the SHA-256 of the fetched bytes and the release information. Before signing, the tool checks that `provenance.modelArtifactSha256` equals a model file in the release manifest. The payload is signed as a DSSE envelope with Ed25519; each publication appends a `result_published` entry to the log. The verifier recomputes the PAE itself, checks the signature, applies the key policy (3.5), checks that the model digest is a released one and, optionally, that a given spectrum file has the digest recorded in the provenance.

The verifier is **strict**. It accepts only canonical standard base64, rejects unknown fields, rejects S ≥ L, requires at least one valid signature from a key in the ring, ignores signatures by unknown keys, and treats an invalid signature by a known key as an error. This is a deliberate deviation from the DSSE specification [10], which requires verifiers to accept URL-safe base64 as well; generic DSSE tools are therefore not claimed to be interoperable. The `keyid` is used only to find the candidate key; an envelope whose `keyid` names a key that does not verify is rejected.

## 3.5 Key management

* **Algorithm and identifiers.** Ed25519; the key identifier `kid` is the SHA-256 of the raw public key.
* **Private key.** OpenSSH private-key format, encrypted with bcrypt_pbkdf (64 rounds) and AES-256-CTR, mode 0600, exclusive creation. The passphrase is read from an environment variable or a prompt, never from the command line.
* **Public keys.** A key ring in the repository (`integrity/keys/keys.json`) with JWK-style fields (RFC 8037 [6]), a status (`active`, `retired`, `revoked`) and a purpose (`production`, `demo`).
* **Policy in the verifier.** Unknown key, revoked key, signing after retirement, signing before the key existed, missing signing time and wrong purpose are failures with distinct codes. The signing time is stated by the signer, so this policy protects against honest mistakes, not against an attacker who holds the key.
* **Life cycle.** `retire` for planned rotation (earlier signatures stay valid), `revoke` after a compromise (all signatures of the key fail). The `kid` of the production key is given to verifiers through a second channel.
* **Production and retired demo keys.** The key ring holds the publisher's active `production` key (`kid` `1ad34b6f7dc6d65a7cd66c5bdba97859a3bb74a76d88bd9bf75075ebd397b390`, created `2026-12-11T16:02:05Z`, private part kept offline on the publisher's machine) and the initial `demo` key (`kid` `e5f6ca2d…`, created `12:56:12Z`, retired `16:06:14Z`, private part discarded). All three committed DSSE artefacts (release manifest, published result and log checkpoint) are signed with the active production key and verify under `--require-purpose production`, which rejects the retired demo key.

## 3.6 Alternatives and why they were not chosen

RSA and ECDSA were rejected for larger keys (RSA) or per-signature nonces (ECDSA); Azure Key Vault can sign with both but not with Ed25519, so ECDSA P-256 is the closest alternative if hosted signing is ever required; a Merkle-tree log was rejected as unnecessary at this size; signing at model load was rejected in favour of a pin because the pin needs no key in the service; encryption of data was rejected because there is no confidentiality requirement. The comparison is tabulated in `README.md` section 5 of the criterion document. These are design judgements; no experiment compares the alternatives.

# 4. Implementation

## 4.1 Components

| Component | Language | Size and notes |
|---|---|---|
| `exo_integrity` (hashing, manifest, chain, dsse, keys, checkpoint, publish, cli) | Python 3.12+ | 968 statements; dependencies `cryptography` 50.0.1, `bcrypt` 5.1.0 |
| `verify/verify.mjs` | Node.js (tested with 22) | no dependencies, `node:crypto` only |
| Model pin | Python | `services/inference/surrogate_backend.py` |
| CI | GitHub Actions | `.github/workflows/integrity.yml` (jobs `python`, `node`, `artefacts`) |

## 4.2 Tests

205 Python tests and 5 Node test groups run in CI. Branch coverage of `exo_integrity` is 97 % (968 statements, 21 not covered, gate 90 %). The tests include the four known-answer vectors of RFC 8032, the DSSE PAE vector of the specification, shared canonical-JSON vectors for both languages, malformed and hostile inputs, S + L malleability, bit flips in every position of a payload and a signature, key policy cases, a throw-away git repository for the prefix check, and a cross-check in which the Node verifier checks what the Python tool produced. Fourteen further tests (`test_review_fixes.py`) are regression tests for defects found by the independent review (section 6) and, for one of them, by running the tests on Windows (below). The inference service has 8 additional tests for the pin (73 tests in the service suite).

## 4.3 End-to-end check

On a local stack (PostgreSQL 16, RabbitMQ, Redis, services built from the repository) with `MODEL_BACKEND=surrogate` and the pin set, a held-out spectrum from the ABC data was uploaded, retrieved, shared (the database freezes the result) and made public by a curator update; the result `exo.abc.heldout-planet-4` was fetched without a token, signed, and verified by both implementations. The provenance spectrum digest `7a6891ee…da89` equals the SHA-256 of the input file. Changing one published number made both verifiers answer `bad_signature` (transcript in `evidence/e2e-publish-transcript.txt`). The saved evidence of the ML platform check (13 checks, `docs/ml/evidence/platform-surrogate-check.txt`) comes from an earlier run without the pin.

## 4.4 Cryptography already present in the platform

| Mechanism | Finding |
|---|---|
| Argon2id | Node package `argon2` 0.41.1 with defaults; measured prefix `$argon2id$v=19$m=65536,t=3,p=4`, 16-byte salt, 32-byte tag; equals the second recommended option of RFC 9106 [7] (128-bit salt, 256-bit tag). About 119 ms per hash and 124 ms per verification on the measurement VM |
| JWT | HS256 only, issuer `exo-identity` checked (corresponds to RFC 8725 [9] sections 3.1 and 3.8) |
| Secret comparison | `timingSafeEqual` |
| Reset token | 32 random bytes; only its SHA-256 is stored |
| Provenance | SHA-256 of spectrum and model bundle in the registry; shared results frozen by database triggers |

The parameters of Argon2 are the library defaults (the code passes only the type; `integrity/scripts/argon2-params.mjs` measures them) and are not set explicitly; a change of the library default would silently change them. This is a limitation, not a defect found.

# 5. Results

All measurements ran on 11 December 2026 on an Intel Xeon 2.30 GHz virtual machine with 2 shared vCPUs (Python 3.13.18, `cryptography` 50.0.1, OpenSSL 3.0.13, Node 22.23.5). The raw files are in `docs/cryptography/evidence/`. Because the machine is shared, absolute times vary: two runs of the same script on the same day differed by up to 30 % in throughput (SHA-256 on 16 MiB: 1,812 MB/s in an earlier run, 1,311 MB/s in the final run). The tables give the final run; only large differences should be trusted.

## 5.1 Performance

**Table 1: SHA-256 throughput (Python `hashlib`, median).**

| Message size | 64 B | 1 KiB | 64 KiB | 1 MiB | 16 MiB |
|---|---|---|---|---|---|
| MB/s | 139 | 971 | 1,510 | 1,831 | 1,311 |

OpenSSL `speed` gives about 1,801 MB/s for 16 KiB blocks; Node gives 1,088 MB/s for 16 MiB. Hashing the 15,989,967-byte model bundle therefore takes about 9 to 12 ms (own calculation: size / throughput at 1.3 to 1.8 GB/s), which is negligible next to model loading. Cost is linear in input size, O(n), for hashing, and O(n) in the number of entries for log verification.

**Table 2: Ed25519, 1 KiB message (median µs, Python unless stated).**

| Operation | Time |
|---|---|
| Sign | 29.0 |
| Verify | 88.5 |
| DSSE sign (with PAE and base64) | 33.5 |
| DSSE verify | 97.7 |
| Node sign / verify | 36.2 / 92.7 |
| OpenSSL reference | 30,220 sign/s, 10,974 verify/s |

**Table 3: log operations.**

| Operation | Throughput |
|---|---|
| Append with `fsync` per entry (300 entries) | 6,615 entries/s |
| Append without `fsync` (2,000 entries) | 10,350 entries/s |
| Verify 20,000 entries (6,017,780 bytes), Python | 42,573 entries/s |
| Verify 20,000 entries, Node (including start-up) | 57,684 entries/s |

The append reads the whole log to check its last entry, so its rate falls as the log grows; it was measured on short logs. Unlocking the private key takes 484 ms (median of 20, 64 rounds). This is a one-time cost per signing session and is also the cost of one passphrase guess for an attacker with the key file on equivalent hardware.

## 5.2 Attack simulation

**Table 4: model bundle substitution.** *Manifest verification* (SHA-256 of the file against the release manifest): 1,002 single-bit flips of the 15,989,967-byte bundle (first byte, last byte and 1,000 positions drawn with a fixed seed): 1,002 detected; truncation by one byte, one extra byte, empty file, all-zero file of the same size, a different file and a deleted file: all detected. *Pin check of the inference service* (`SurrogateBackend(expected_sha256=…).load()`): the genuine bundle loads; 202 single-bit flips (first byte, last byte, 200 drawn with a fixed seed): 202 refused with `ModelIntegrityError`.

**Table 5: log tampering (49 or 50 trials per attack, 1 for the forged-`prev` case).**

| Attack | Detected by the chain alone | Detected with an anchor |
|---|---|---|
| Edit entry, keep its hash | 50 / 50 | 50 / 50 |
| Edit entry and reseal that entry | 49 / 50 | 50 / 50 |
| Edit entry and recompute all later hashes | 0 / 50 | 50 / 50 |
| Delete an entry, keep the rest | 49 / 50 | 50 / 50 |
| Delete, renumber, recompute | 0 / 50 | 50 / 50 |
| Truncate the tail | 0 / 49 | 49 / 49 |
| Swap adjacent entries | 49 / 49 | 49 / 49 |
| Duplicate an entry | 50 / 50 | 50 / 50 |
| Forged entry with wrong `prev` | 1 / 1 | 1 / 1 |

The single undetected case for "edit and reseal" and for "delete" happens when the last entry is the target: nothing follows it that could expose the change. The zero rows are the expected limitation of any hash chain.

**Table 6: signed envelope.** For a 472-byte test payload (the real signed result of section 4.3 has a payload of 1,846 bytes), 3,776 single-bit flips of the payload and 512 single-bit flips of the 64-byte signature: 0 accepted. Also rejected: S + L variant, truncated signature, zero signature, relabelled payload type, a verifier expecting another payload type, signature by an unknown key, signature by another key claiming our `kid`.

## 5.3 Comparison with theory

**Birthday experiment.** For truncated SHA-256 with k bits, the expected number of draws until the first collision is √(πN/2) + 2/3 with N = 2^k [own calculation]. Mean draws divided by this value: 0.944 (k = 16), 1.049 (20), 1.128 (24), 1.007 (28), 0.906 (32), 1.153 (36), 1.153 (40), with 300 down to 8 trials per setting. Six of the seven theory values lie within two standard errors of the measurement; at k = 24 the difference is 2.2 standard errors, and at 36 and 40 bits the number of trials is small (16 and 8). The experiment checks that the implementation behaves like a random function on truncated outputs; it says nothing about the security of the full 256-bit digest. Extrapolating the same formula to N = 2^256 gives about 1.25 × 2^128 ≈ 4.3 × 10^38 draws, consistent with the 128-bit collision-resistance strength in [3].

**Throughput against the literature.** Bernstein et al. [11] report 109,000 signatures and 71,000 verifications per second on a quad-core 2.4 GHz Westmere Xeon. According to the CHES 2011 version of the paper, the 71,000 figure uses batch verification with batches of 64, and a single verification takes 273,364 cycles for short messages, about 114 µs at 2.4 GHz (own calculation). The present measurement is 88.5 µs for one verification (about 11,300 per second, own calculation) and 29.0 µs for one signature, in one Python process on a shared two-vCPU machine with a different library. The single-verification times are of the same order of magnitude; a closer comparison is not justified because hardware generation, library and message size differ.

**Timing of hash comparison.** The difference of median times between a mismatch in the last and in the first character of a 64-character string was +0.565 ns for `==` (95 % bootstrap interval 0.492 to 0.620 ns; median call 38.5 ns, so 1.5 % of the call time) and −0.005 ns for `hmac.compare_digest` (−0.125 to 0.125 ns; median call 98.4 ns). For `==` the interval excludes zero; for `compare_digest` it includes zero. An earlier run on the same machine, not saved, gave +0.052 ns with an interval that excluded zero, so differences of this size are within the run-to-run noise of the method. Python-level timing at this resolution cannot establish constant-time behaviour, and does not need to: the function is used because its documentation states its purpose [17].

# 6. Discussion

**What the measurements support.** The cost of the integrity layer is small: hashing the model takes milliseconds, a signature verification takes less than 0.1 ms, and a log of 20,000 entries verifies in about half a second in Python (the append, which reads the whole file, was measured only on short logs). Detection is complete for all simulated modifications of the model bundle and of the signed test envelope. The experiments confirm the theoretical limits of a hash chain, which is why the checkpoint and the CI check exist; without them a rewrite is silent.

**A defect found and corrected.** The first design stored the private key as PKCS#8 with the encryption supplied by the library's "best available" setting. Inspection of the produced file with `openssl asn1parse` showed PBKDF2-HMAC-SHA256 with 2,048 iterations, and an unlock time of 0.33 ms (`evidence/key-container-kdf.json`), which would make an offline guess of the passphrase very cheap. The library documentation also describes the algorithm as one that may change. The format was changed to OpenSSH with bcrypt_pbkdf at 64 rounds (about 0.48 s per guess). This is an improvement of roughly three orders of magnitude in guess cost on the same machine (own calculation: 476 ms / 0.33 ms ≈ 1,440); it is still not a substitute for a long passphrase.

**A second defect, found on Windows.** The Node verifier decided whether it had been started as a program by comparing its module URL with the string `file://` followed by `argv[1]`. The URL is percent-encoded and, on Windows, begins with a drive letter, so in the student's directory `DIPLOMA PROJECT` the strings differed: the program did nothing and exited with code 0, a verifier reporting success without checking anything. Four tests of the Python suite that call the Node verifier failed on Windows because of it. The comparison is now made on resolved file paths, and a regression test runs the verifier from a directory with a space in its name and requires the exit codes 0, 1 and 2. The Linux CI could not have found it, because its checkout path has no space. The other failures seen on Windows were test-environment issues (a `bash` that is the WSL launcher without a distribution, the absence of `fork`, POSIX permission bits); the tests were adapted as described in the README (section 7, Platforms). A third Windows effect is not a defect but a limit of exact-byte manifests: the student's working copy held five text evidence files with CRLF line endings, so `verify-repo.sh` reported `SIZE_MISMATCH` for them although the committed files (LF, by `.gitattributes`) match the manifest; the report of the verifier now names line endings as the cause, and normalisation before hashing was rejected because it would accept two different byte sequences as one.

**What a signature proves.** A valid signature proves that the holder of a private key vouched for exactly this payload at the stated time, and that the model named in the provenance is in the release manifest. It does not prove that the model's answer is correct, that the holder is who the key ring says without out-of-band confirmation of the `kid`, or that the stated time is true. The initial demonstration key (`e5f6ca2d…`, whose private part was destroyed) proved integrity of content only and was retired on 11 December 2026. The committed artefacts are signed with the publisher's offline production key (`1ad34b6f7dc6d65a…`); non-repudiation remains conditional on that key staying under the publisher's sole control.

**Confidentiality and encryption.** Because the platform's results are public and no secret data is stored by this component, no encryption was added. The rubric's attack examples for encryption (chosen-plaintext and chosen-ciphertext) are therefore not applicable and were not simulated; brute-force resistance was addressed for the hash (birthday experiment) and for the key passphrase (unlock cost). Transport security is handled in the deployment criteria.

**Deviations and open points.** (1) The verifier deviates from the DSSE base64 rule on purpose. (2) Azure Key Vault cannot hold an Ed25519 key, so the production key is a file. (3) The model pin is optional and off by default. (4) The change to `docker-compose.yml` (one line passing `MODEL_SHA256`) was not validated with Docker in the cloud session. (5) The cryptographic libraries were used as they are; side-channel resistance of their Ed25519 implementations was not audited. (6) NIST SP 800-57 was consulted only through its table of contents. (7) The digest of the model in a result's provenance comes from the catalog record, not from the loaded file; only with the pin set is the loaded file tied to the released digest. (8) The Node verifier checks fewer semantic rules than the Python verifier. (9) An independent read-only review of the finished work found 16 errors (among them: an attack test that was labelled as testing the pin but tested manifest verification, divergent behaviour of the two verifiers on a trailing newline and on impossible dates, two command-line flags that were silently ignored, a second `retire` that moved the retirement date, and several statements in the documents that were stronger than their evidence); they were fixed and regression tests were added. (10) The CI workflow `integrity.yml` was checked with `actionlint`, run locally, and subsequently verified green on GitHub Actions.

**Future work.** A hardware token or a signing service with an HSM supporting ECDSA; an external, public anchor for the log head; a Merkle-tree log with consistency proofs [8] if the log grows by orders of magnitude; automatic alerts on key-ring changes in pull requests.

# 7. Conclusion

The integrity layer meets requirements R1, R2 and R3: substituted models are refused, history changes are detected given an anchor, and published results carry Ed25519 signatures made with the publisher's offline production key (`1ad34b6f7dc6d65a…`, replacing the retired initial demo key) that two independent verifiers check under `--require-purpose production`. The attack simulations and the performance measurements agree with theory where theory makes a prediction; the one known weakness of a bare hash chain is confirmed and closed by explicit anchors. As with any offline signature scheme, non-repudiation holds conditionally on the production private key remaining under the publisher's sole control.

# References

[1] National Institute of Standards and Technology, "Secure Hash Standard (SHS)," FIPS PUB 180-4, Aug. 2015.

[2] National Institute of Standards and Technology, "Digital Signature Standard (DSS)," FIPS PUB 186-5, Feb. 2023.

[3] Q. Dang, "Recommendation for Applications Using Approved Hash Algorithms," NIST SP 800-107 Rev. 1, Aug. 2012.

[4] E. Barker, "Recommendation for Key Management: Part 1 – General," NIST SP 800-57 Part 1 Rev. 5, May 2020.

[5] S. Josefsson and I. Liusvaara, "Edwards-Curve Digital Signature Algorithm (EdDSA)," RFC 8032, Jan. 2017.

[6] I. Liusvaara, "CFRG Elliptic Curve Diffie-Hellman (ECDH) and Signatures in JSON Object Signing and Encryption (JOSE)," RFC 8037, Jan. 2017.

[7] A. Biryukov, D. Dinu, D. Khovratovich, and S. Josefsson, "Argon2 Memory-Hard Function for Password Hashing and Proof-of-Work Applications," RFC 9106, Sep. 2021.

[8] B. Laurie, E. Messeri, and R. Stradling, "Certificate Transparency Version 2.0," RFC 9162, Dec. 2021.

[9] Y. Sheffer, D. Hardt, and M. Jones, "JSON Web Token Best Current Practices," RFC 8725 (BCP 225), Feb. 2020.

[10] Secure Systems Lab, "DSSE: Dead Simple Signing Envelope, protocol specification," version 1.0.2, 10 May 2024. [Online]. Available: https://github.com/secure-systems-lab/dsse

[11] D. J. Bernstein, N. Duif, T. Lange, P. Schwabe, and B.-Y. Yang, "High-speed high-security signatures," *J. Cryptographic Engineering*, vol. 2, pp. 77–89, 2012, doi: 10.1007/s13389-012-0027-1.

[12] S. Haber and W. S. Stornetta, "How to time-stamp a digital document," *J. Cryptology*, vol. 3, pp. 99–111, 1991.

[13] B. Schneier and J. Kelsey, "Secure audit logs to support computer forensics," *ACM Trans. Information and System Security*, vol. 2, no. 2, pp. 159–176, May 1999, doi: 10.1145/317087.317089.

[14] S. A. Crosby and D. S. Wallach, "Efficient data structures for tamper-evident logging," in *Proc. 18th USENIX Security Symposium*, Aug. 2009.

[15] M. Stevens, E. Bursztein, P. Karpman, A. Albertini, and Y. Markov, "The first collision for full SHA-1," in *Advances in Cryptology – CRYPTO 2017*, 2017; also IACR Cryptology ePrint Archive 2017/190.

[16] J. Brendel, C. Cremers, D. Jackson, and M. Zhao, "The provable security of Ed25519: Theory and practice," in *Proc. IEEE Symposium on Security and Privacy*, 2021; also IACR Cryptology ePrint Archive 2020/823.

[17] Python Software Foundation, "hmac: Keyed-Hashing for Message Authentication, `hmac.compare_digest`," Python 3 documentation. [Online]. Available: https://docs.python.org/3/library/hmac.html

[18] Python Cryptographic Authority, "Ed25519 signing," *cryptography* documentation. [Online]. Available: https://cryptography.io/en/latest/hazmat/primitives/asymmetric/ed25519/

[19] OpenBSD project, "PROTOCOL.key: the OpenSSH private key format (openssh-key-v1)." [Online]. Available: https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.key

[20] Microsoft, "Key types, algorithms, and operations," Azure Key Vault documentation. [Online]. Available: https://learn.microsoft.com/en-us/azure/key-vault/keys/about-keys-details
