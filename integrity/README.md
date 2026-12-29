# integrity: hashes, hash-chained log and signatures

This component proves three things about the artefacts of the platform (model bundle, data manifests, experiment log, published results):

1. **Integrity of inputs and models.** SHA-256 manifests; the inference service refuses a model bundle whose hash differs from the pinned one.
2. **Integrity of the history.** An append-only experiment log in which every entry contains the hash of the previous one.
3. **Authenticity and non-repudiation of published results.** Ed25519 signatures (DSSE envelopes) made by a publisher who holds an offline key. Anyone can verify them with the public key, in Python or with a zero-dependency Node.js script.

It does **not** encrypt anything. Confidentiality is out of scope here (see `docs/cryptography/threat-model.md`).

Design, alternatives, measurements and limits: `docs/cryptography/README.md` (criterion description) and `docs/cryptography/report.md` (full report).

## Layout

| Path | Content |
|---|---|
| `exo_integrity/` | Python package: `hashing`, `manifest`, `chain`, `dsse`, `keys`, `checkpoint`, `publish`, `cli` |
| `verify/verify.mjs` | Independent verifier for Node.js (tested with 22), no dependencies (`node:crypto` only). Smaller than the Python verifier: see the note below |
| `tests/`, `verify/verify.test.mjs` | 205 Python tests, 5 Node test groups (tampering, malleability, known-answer tests, regression tests of review findings) |
| `scripts/` | measurement scripts (`bench.py`, `attacks.py`, `birthday.py`, `timing.py`), repository check (`verify-repo.sh`), append-only check (`check-append-only.sh`), release manifest (`release-manifest.sh`), end-to-end publication against a running stack (`e2e-publish.sh`), `run-all.sh` |
| `keys/keys.json` | key ring: **public** keys only, with status and purpose |
| `manifests/` | release manifest and its signature |
| `log/` | experiment log (`experiment-log.jsonl`) and signed checkpoint |

## Install and run

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r integrity/requirements.txt -r integrity/requirements-dev.txt
export PYTHONPATH=$PWD/integrity            # run from the repository root

python -m pytest integrity/tests -q                       # 205 tests
node --test integrity/verify/verify.test.mjs              # Node verifier tests
bash integrity/scripts/verify-repo.sh                     # verify every committed artefact (manifests: Python; log, checkpoint, results: Python and Node)
bash integrity/scripts/run-all.sh                         # lint, tests, coverage gate, attacks, benchmarks (about 2 minutes)
```

`run-all.sh --quick` uses fewer repetitions. Evidence files are written to `docs/cryptography/evidence/`.

## Usage

All commands exit with 0 (ok), 1 (verification failed) or 2 (usage or I/O error).

```bash
# hashes and manifests
python -m exo_integrity hash services/inference/models/surrogate-abc-v1.npz
bash integrity/scripts/release-manifest.sh                # writes integrity/manifests/release-<VERSION>.json
python -m exo_integrity manifest verify integrity/manifests/release-0.1.0.json --root .

# keys (passphrase from the environment variable or a prompt, never from the command line)
export EXO_KEY_PASSPHRASE='...'                           # or omit it and type the passphrase at the prompt
python -m exo_integrity key generate --out ~/exo-signing.key --keyring integrity/keys/keys.json --purpose production
python -m exo_integrity key list integrity/keys/keys.json
python -m exo_integrity key retire integrity/keys/keys.json <kid>
python -m exo_integrity key revoke --reason "laptop lost" integrity/keys/keys.json <kid>

# sign and verify the release manifest
python -m exo_integrity manifest sign integrity/manifests/release-0.1.0.json --key ~/exo-signing.key \
    --out integrity/manifests/release-0.1.0.dsse.json
python -m exo_integrity manifest verify-signed integrity/manifests/release-0.1.0.dsse.json \
    --keys integrity/keys/keys.json --root . --require-purpose production

# experiment log
python -m exo_integrity log append integrity/log/experiment-log.jsonl --type note --data '{"text":"example"}'
python -m exo_integrity log verify integrity/log/experiment-log.jsonl
python -m exo_integrity checkpoint sign integrity/log/experiment-log.jsonl --key ~/exo-signing.key \
    --out integrity/log/checkpoint.dsse.json
python -m exo_integrity log verify integrity/log/experiment-log.jsonl \
    --checkpoint integrity/log/checkpoint.dsse.json --keys integrity/keys/keys.json
bash integrity/scripts/check-append-only.sh origin/main   # the log in the working tree extends the one in <ref>

# publish a public result (needs a running platform; the result must be public and made by a released model)
python -m exo_integrity result publish --api http://localhost:8080 --id <publicIdentifier> \
    --key ~/exo-signing.key --release integrity/manifests/release-0.1.0.json \
    --log integrity/log/experiment-log.jsonl --out result.dsse.json
python -m exo_integrity result verify result.dsse.json --keys integrity/keys/keys.json \
    --release integrity/manifests/release-0.1.0.json [--spectrum my-spectrum.csv]
node integrity/verify/verify.mjs result result.dsse.json --keys integrity/keys/keys.json \
    --release integrity/manifests/release-0.1.0.json        # without --release it fails unless --no-release-required is given
```

The inference service pins the model through the environment variable `MODEL_SHA256` (see `.env.example`). With a pin set, the service reads the bundle once, hashes the bytes, compares in constant time and parses the same bytes; a mismatch stops the service with exit code 3 and a malformed pin with exit code 1. The pin is read only by the surrogate backend (`MODEL_BACKEND=surrogate`); with another backend it is ignored. Without a pin the service accepts any bundle: it keeps the digest of the loaded bytes in memory (`artifact_sha256`) but neither logs nor returns it, and the digest in a result's provenance comes from the catalog record, not from the file. The guarantee "this result came from the released model" therefore holds only with the pin set.

## Formats (short)

* **Canonical JSON.** Integers only (|n| ≤ 2^53−1), no floats, keys `[A-Za-z0-9_]{1,64}`, sorted, compact, ASCII with lowercase `\uXXXX` escapes. Shared test vectors: `tests/vectors/canonical.json` (used by Python and Node).
* **Log entry.** Fields `seq, time, type, data, prev, hash`. `hash = SHA-256("exo-integrity/chain/v1" ‖ 0x00 ‖ canonical JSON of the entry without hash)`; the first `prev` is 64 zeros. Each line must be byte-for-byte the canonical form.
* **Signature.** DSSE v1.0.2 envelope, `PAE = "DSSEv1" SP len(type) SP type SP len(payload) SP payload`; Ed25519 (RFC 8032); `keyid` = SHA-256 of the raw public key. Payload types: `application/vnd.exo.published-result.v1+json`, `...chain-checkpoint.v1+json`, `...release-manifest.v1+json`.
* **Private key file.** OpenSSH private key format, encrypted with bcrypt_pbkdf (64 rounds) and AES-256-CTR, created with mode 0600 and exclusive creation. PKCS#8 keys made by other tools can be loaded.

## Security notes

* **Production and retired demo keys.** `keys/keys.json` holds the publisher's active `production` key (`kid` `1ad34b6f7dc6d65a7cd66c5bdba97859a3bb74a76d88bd9bf75075ebd397b390`, created `2026-12-11T16:02:05Z`, private key kept offline on the publisher's machine) and the initial `demo` key (`kid` `e5f6ca2dd6468c67ccb698d8f2a4a965507c5db1398fac3ba74f31b438252576`, retired `2026-12-11T16:06:14Z`, private key destroyed). All committed DSSE artefacts (release manifest, checkpoint, and published result) are signed by the active production key and pass verification with `--require-purpose production` (`REQUIRE_PRODUCTION=1` for `verify-repo.sh`), which refuses the retired demo key.
* **Anchoring.** A hash chain alone cannot detect that the end of the log was cut off, or that the whole log was rewritten with recomputed hashes. Two anchors are provided: a signed checkpoint and the git prefix check in CI. See `docs/cryptography/threat-model.md`.
* **Not covered.** Compromise of the host that runs the signing command, theft of both key file and passphrase, malicious code in the dependencies, correctness of the model's answers.
* **Two verifiers.** Python is the reference. The Node verifier checks signatures, key policy, canonical form, the chain and the model digest, but not every semantic rule (for example, whether a result has parameters, the spectrum digest format, duplicate or unsorted manifest paths, the line-length limit, key-ring status and creation date). It can accept something Python rejects; use Python when in doubt.
* Never put a private key or passphrase in the repository, in chat or on a command line.

## AI-use note

The code, tests and documents of this component were written by Claude (Anthropic) in a session with the student. The student reviews, runs and commits them. Every number in the documents comes from `docs/cryptography/evidence/` or from a cited source.
