"""Attack simulation against the integrity component (threat model T1-T5): every attack is run, every outcome counted.

* A: substitution of the trained model bundle (single-bit flips at sampled positions, truncation, extension, swap).
* B: tampering with the hash-chained log (every mutation class at every position), with and without an anchor.
* C: tampering with a signed envelope (every payload bit, every signature bit, relabelling, S+L malleability, wrong key).

Writes docs/cryptography/evidence/attacks.json. Exit code 1 if an attack that must be detected was not detected.
"""
import argparse
import base64
import copy
import json
import random
import shutil
import sys
import tempfile
from pathlib import Path

from _common import REPO, environment, write_json
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from exo_integrity import chain, dsse
from exo_integrity.hashing import sha256_file
from exo_integrity import keys as K
from exo_integrity import manifest as M

SEED = 20261211
L = 2**252 + 27742317777372353535851937790883648493
BUNDLE = REPO / "services/inference/models/surrogate-abc-v1.npz"


def attack_model(n_flips: int):
    rng = random.Random(SEED)
    tmp = Path(tempfile.mkdtemp(prefix="exo-atk-"))
    try:
        root = tmp / "rel"
        dst = root / "services/inference/models"
        dst.mkdir(parents=True)
        shutil.copy(BUNDLE, dst / BUNDLE.name)
        m = M.build(root, ["services"])
        assert M.verify(m, root).ok
        target = dst / BUNDLE.name
        original = target.read_bytes()
        size = len(original)
        positions = [0, size - 1] + [rng.randrange(size) for _ in range(n_flips)]
        detected = 0
        for pos in positions:
            data = bytearray(original)
            data[pos] ^= 1 << rng.randrange(8)
            target.write_bytes(bytes(data))
            detected += not M.verify(m, root).ok
        res = {"bundleBytes": size, "bundleSha256": sha256_file(BUNDLE),
               "singleBitFlips": {"attempted": len(positions), "detected": detected, "seed": SEED}}
        variants = {"truncated_1_byte": original[:-1], "extended_1_byte": original + b"\0", "empty_file": b"",
                    "all_zero_same_size": bytes(size), "other_file_content": b"not a model" * 1000}
        res["otherSubstitutions"] = {}
        for name, data in variants.items():
            target.write_bytes(data)
            res["otherSubstitutions"][name] = "detected" if not M.verify(m, root).ok else "NOT DETECTED"
        target.write_bytes(original)
        target.unlink()
        res["deletedFile"] = "detected" if not M.verify(m, root).ok else "NOT DETECTED"
        return res
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def make_log(n):
    entries, prev = [], "0" * 64
    for i in range(n):
        body = {"data": {"i": i, "sha256": f"{i:064x}"}, "prev": prev, "seq": i, "time": f"2026-12-11T10:{i // 60:02d}:{i % 60:02d}Z", "type": "attack_test"}
        h = chain.entry_hash(body)
        entries.append(dict(body, hash=h))
        prev = h
    return entries


def serialize(entries):
    return b"".join(chain.canonical_json(e) + b"\n" for e in entries)


def reseal(entries, start):
    """The attacker recomputes seq, prev and hash from `start` on (the best an attacker without a key can do)."""
    for i in range(start, len(entries)):
        e = entries[i]
        e["seq"] = i
        e["prev"] = entries[i - 1]["hash"] if i else "0" * 64
        e.pop("hash", None)
        e["hash"] = chain.entry_hash(e)
    return entries


def attack_chain(n=50):
    base = make_log(n)
    anchor = chain.verify_bytes(serialize(base))
    assert anchor.ok
    classes = {}

    def run(name, variants, expected_plain):
        """variants: list of byte strings. Counts how many the chain alone and chain+anchor detect."""
        plain = sum(not chain.verify_bytes(v).ok for v in variants)
        anch = sum(not chain.verify_bytes(v, expect_head=anchor.head, expect_min_length=n).ok for v in variants)
        classes[name] = {"attempted": len(variants), "detectedByChain": plain, "detectedWithAnchor": anch,
                         "chainAloneExpectedToDetectAll": expected_plain}

    def edited(i):
        es = copy.deepcopy(base)
        es[i]["data"]["i"] = 10**6
        return es

    run("edit_entry_keep_hash", [serialize(edited(i)) for i in range(n)], True)
    run("edit_entry_and_reseal_that_entry", [serialize([*edited(i)[:i], dict(edited(i)[i], hash=chain.entry_hash({k: v for k, v in edited(i)[i].items() if k != "hash"})), *edited(i)[i + 1:]]) for i in range(n)],
        False)  # detected at the next link, except for the last entry
    run("edit_entry_and_recompute_all_later_hashes", [serialize(reseal(edited(i), i)) for i in range(n)], False)  # the full rewrite
    run("delete_entry_keep_rest", [serialize(base[:i] + base[i + 1:]) for i in range(n)], False)  # the last entry: tail truncation
    run("delete_entry_and_renumber_and_reseal", [serialize(reseal(copy.deepcopy(base[:i] + base[i + 1:]), i)) for i in range(n)], False)
    run("swap_adjacent", [serialize(base[:i] + [base[i + 1], base[i]] + base[i + 2:]) for i in range(n - 1)], True)
    run("duplicate_entry", [serialize(base[:i + 1] + [base[i]] + base[i + 1:]) for i in range(n)], True)
    run("truncate_tail_k_entries", [serialize(base[:n - k]) for k in range(1, n)], False)
    run("append_forged_entry_wrong_prev", [serialize(base + [dict(base[-1], seq=n, hash="0" * 64)])], True)
    # honest summary of what the chain alone cannot see
    undetected_alone = {k: v["attempted"] - v["detectedByChain"] for k, v in classes.items()}
    return {"entries": n, "classes": classes, "undetectedByChainAlone": undetected_alone,
            "undetectedWithAnchor": {k: v["attempted"] - v["detectedWithAnchor"] for k, v in classes.items()}}


def attack_envelope():
    priv = Ed25519PrivateKey.generate()
    raw = K.raw_public(priv.public_key())
    info = K.PublicKeyInfo(K.kid_of(raw), K.b64u_encode(raw), "demo", "active", "2026-01-01T00:00:00Z")
    ring = K.KeyRing([info])
    typ = dsse.PAYLOAD_RESULT
    payload = json.dumps({"signedAt": "2026-06-01T00:00:00Z", "result": {"median": 1, "pad": "x" * 400}}, sort_keys=True).encode()
    env = dsse.sign(typ, payload, priv)
    sig = base64.b64decode(env["signatures"][0]["sig"])

    def accepted(e, expected=typ):
        try:
            dsse.verify(e, ring, expected)
            return True
        except dsse.EnvelopeError:
            return False

    def with_payload(p):
        e = copy.deepcopy(env)
        e["payload"] = base64.b64encode(p).decode()
        return e

    def with_sig(s):
        e = copy.deepcopy(env)
        e["signatures"][0]["sig"] = base64.b64encode(s).decode()
        return e

    res = {"payloadBytes": len(payload), "signatureBytes": len(sig)}
    pay_acc = 0
    for bit in range(8 * len(payload)):
        d = bytearray(payload)
        d[bit >> 3] ^= 1 << (bit & 7)
        pay_acc += accepted(with_payload(bytes(d)))
    res["payloadBitFlips"] = {"attempted": 8 * len(payload), "accepted": pay_acc}
    sig_acc = 0
    for bit in range(8 * len(sig)):
        d = bytearray(sig)
        d[bit >> 3] ^= 1 << (bit & 7)
        sig_acc += accepted(with_sig(bytes(d)))
    res["signatureBitFlips"] = {"attempted": 8 * len(sig), "accepted": sig_acc}
    s_int = int.from_bytes(sig[32:], "little")
    res["malleability_S_plus_L"] = "accepted" if accepted(with_sig(sig[:32] + (s_int + L).to_bytes(32, "little"))) else "rejected"
    res["truncated_signature"] = "accepted" if accepted(with_sig(sig[:63])) else "rejected"
    res["zero_signature"] = "accepted" if accepted(with_sig(bytes(64))) else "rejected"
    relabelled = copy.deepcopy(env)
    relabelled["payloadType"] = dsse.PAYLOAD_CHECKPOINT
    res["relabelled_payload_type"] = "accepted" if accepted(relabelled, dsse.PAYLOAD_CHECKPOINT) else "rejected"
    res["verifier_expecting_other_type"] = "accepted" if accepted(env, dsse.PAYLOAD_CHECKPOINT) else "rejected"
    other = Ed25519PrivateKey.generate()
    forged = dsse.sign(typ, payload, other)
    res["signed_by_unknown_key"] = "accepted" if accepted(forged) else "rejected"
    forged["signatures"][0]["keyid"] = info.kid
    res["signed_by_other_key_claiming_our_kid"] = "accepted" if accepted(forged) else "rejected"
    res["replayed_valid_envelope_for_other_type_verifier"] = res["verifier_expecting_other_type"]
    return res


def attack_pin(n_flips: int):
    """The real service path: SurrogateBackend(expected_sha256=...).load() on a modified bundle must raise."""
    sys.path.insert(0, str(REPO / "services/inference"))
    try:
        from surrogate_backend import ModelIntegrityError, SurrogateBackend
    except ImportError as e:  # numpy or the service dependencies are missing
        return {"skipped": f"cannot import the inference service: {e}"}
    rng = random.Random(SEED + 1)
    pin = sha256_file(BUNDLE)
    original = BUNDLE.read_bytes()
    size = len(original)
    tmp = Path(tempfile.mkdtemp(prefix="exo-pin-"))
    try:
        target = tmp / "model.npz"
        target.write_bytes(original)
        SurrogateBackend(str(target), expected_sha256=pin).load()  # the genuine file loads
        positions = [0, size - 1] + [rng.randrange(size) for _ in range(n_flips)]
        refused = 0
        for pos in positions:
            data = bytearray(original)
            data[pos] ^= 1 << rng.randrange(8)
            target.write_bytes(bytes(data))
            try:
                SurrogateBackend(str(target), expected_sha256=pin).load()
            except ModelIntegrityError:
                refused += 1
        return {"genuineBundleLoads": True, "singleBitFlips": {"attempted": len(positions), "refused": refused,
                "positions": "first byte, last byte and the rest drawn with the seed", "seed": SEED + 1}}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(REPO / "docs/cryptography/evidence/attacks.json"))
    ap.add_argument("--flips", type=int, default=1000)
    a = ap.parse_args()
    res = {"environment": environment(), "generatedBy": "integrity/scripts/attacks.py",
           "A_model_substitution": attack_model(a.flips), "A2_pin_in_inference_service": attack_pin(min(a.flips, 200)), "B_log_tampering": attack_chain(), "C_envelope_tampering": attack_envelope()}
    write_json(a.out, res)
    problems = []
    A = res["A_model_substitution"]
    if A["singleBitFlips"]["detected"] != A["singleBitFlips"]["attempted"]:
        problems.append("model bit flip not detected")
    problems += [f"model variant {k} not detected" for k, v in A["otherSubstitutions"].items() if v != "detected"]
    for name, c in res["B_log_tampering"]["classes"].items():
        if c["chainAloneExpectedToDetectAll"] and c["detectedByChain"] != c["attempted"]:
            problems.append(f"chain: {name} not always detected")
    P = res["A2_pin_in_inference_service"]
    if "skipped" not in P and (not P["genuineBundleLoads"] or P["singleBitFlips"]["refused"] != P["singleBitFlips"]["attempted"]):
        problems.append("the service accepted a modified model bundle")
    C = res["C_envelope_tampering"]
    if C["payloadBitFlips"]["accepted"] or C["signatureBitFlips"]["accepted"]:
        problems.append("envelope bit flip accepted")
    problems += [k for k, v in C.items() if v == "accepted"]
    print(json.dumps({"model": A["singleBitFlips"], "chainAloneUndetected": res["B_log_tampering"]["undetectedByChainAlone"],
                      "chainWithAnchorUndetected": res["B_log_tampering"]["undetectedWithAnchor"], "envelope": C}, indent=1))
    if problems:
        print("PROBLEMS:", problems)
        sys.exit(1)


if __name__ == "__main__":
    main()
