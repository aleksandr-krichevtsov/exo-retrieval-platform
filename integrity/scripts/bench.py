"""Performance of the integrity component: SHA-256, the log chain, Ed25519 in Python and in Node.

Writes JSON (default docs/cryptography/evidence/benchmark.json). Numbers are measured on the machine recorded in
the output; they are not portable and are never quoted without that record.
"""
import argparse
import hashlib
import json
import secrets
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from _common import HERE, REPO, environment, stats, timed, write_json
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from exo_integrity import chain, dsse
from exo_integrity import keys as K


def sha256_throughput(sizes, reps=7):
    out = {}
    for size in sizes:
        data = secrets.token_bytes(size)
        n = max(1, min(2000, (64 * 1024 * 1024) // size))
        t = []
        for _ in range(reps):
            s = time.perf_counter()
            for _ in range(n):
                hashlib.sha256(data).digest()
            t.append((time.perf_counter() - s) / n)
        t.sort()
        med = t[len(t) // 2]
        out[str(size)] = {"medianUs": round(med * 1e6, 2), "MBps": round(size / med / 1e6, 1)}
    return out


def chain_rates(n_append=2000, n_verify=20000):
    tmp = Path(tempfile.mkdtemp(prefix="exo-bench-"))
    try:
        res = {}
        for durable in (False, True):
            p = tmp / f"d{int(durable)}.jsonl"
            n = n_append if not durable else 300
            s = time.perf_counter()
            for i in range(n):
                chain.append(p, "bench", {"i": i, "sha256": "ab" * 32}, durable=durable)
            dt = time.perf_counter() - s
            res["append_fsync" if durable else "append_nofsync"] = {"entries": n, "entriesPerSecond": round(n / dt, 1)}
        big = tmp / "big.jsonl"
        buf = bytearray()
        prev = "0" * 64
        for i in range(n_verify):
            body = {"data": {"i": i, "sha256": "ab" * 32}, "prev": prev, "seq": i, "time": "2026-12-11T10:00:00Z", "type": "bench"}
            h = chain.entry_hash(body)
            buf += chain.canonical_json(dict(body, hash=h)) + b"\n"
            prev = h
        big.write_bytes(bytes(buf))
        s = time.perf_counter()
        r = chain.verify_file(big)
        dt = time.perf_counter() - s
        assert r.ok and r.length == n_verify
        res["verify_python"] = {"entries": n_verify, "bytes": len(buf), "entriesPerSecond": round(n_verify / dt, 1)}
        node = shutil.which("node")
        if node:
            s = time.perf_counter()
            p = subprocess.run([node, str(REPO / "integrity/verify/verify.mjs"), "chain", str(big)], capture_output=True, text=True)
            dt = time.perf_counter() - s
            res["verify_node_incl_startup"] = {"entries": n_verify, "exitCode": p.returncode, "entriesPerSecond": round(n_verify / dt, 1)}
        return res
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def ed25519_python(n=3000):
    priv = Ed25519PrivateKey.generate()
    pub = priv.public_key()
    msg = secrets.token_bytes(1024)
    sig = priv.sign(msg)
    payload = json.dumps({"signedAt": "2026-12-11T10:00:00Z", "pad": "x" * 900}).encode()
    info = K.PublicKeyInfo(K.kid_of(K.raw_public(pub)), K.b64u_encode(K.raw_public(pub)), "demo", "active", "2026-01-01T00:00:00Z")
    ring = K.KeyRing([info])
    env = dsse.sign(dsse.PAYLOAD_RESULT, payload, priv)
    return {
        "sign1KiB": stats(timed(lambda: priv.sign(msg), n)),
        "verify1KiB": stats(timed(lambda: pub.verify(sig, msg), n)),
        "dsseSign1KiBPayload": stats(timed(lambda: dsse.sign(dsse.PAYLOAD_RESULT, payload, priv), n)),
        "dsseVerify1KiBPayload": stats(timed(lambda: dsse.verify(env, ring, dsse.PAYLOAD_RESULT), n)),
    }


def key_derivation():
    """Time to unlock the encrypted key file (bcrypt_pbkdf inside the OpenSSH key format), as the signer experiences it."""
    tmp = Path(tempfile.mkdtemp(prefix="exo-bench-"))
    try:
        pem = tmp / "k.pem"
        K.generate_keypair(pem, b"benchmark passphrase", "demo")
        return stats(timed(lambda: K.load_private_key(pem, b"benchmark passphrase"), 20))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def openssl_reference():
    exe = shutil.which("openssl")
    if not exe:
        return None
    out = subprocess.run([exe, "speed", "-seconds", "2", "-evp", "sha256"], capture_output=True, text=True).stdout
    ed = subprocess.run([exe, "speed", "-seconds", "2", "ed25519"], capture_output=True, text=True).stdout
    return {"version": subprocess.run([exe, "version"], capture_output=True, text=True).stdout.strip(),
            "sha256Raw": [l for l in out.splitlines() if l.startswith("sha256") or l.startswith("type")],
            "ed25519Raw": [l for l in ed.splitlines() if "ed25519" in l.lower() or "sign" in l.lower()]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(REPO / "docs/cryptography/evidence/benchmark.json"))
    ap.add_argument("--quick", action="store_true")
    a = ap.parse_args()
    res = {"environment": environment(), "generatedBy": "integrity/scripts/bench.py"}
    sizes = [64, 1024, 65536, 1048576, 16 * 1048576]
    res["sha256Python"] = sha256_throughput(sizes, 3 if a.quick else 7)
    res["chain"] = chain_rates(500 if a.quick else 2000, 2000 if a.quick else 20000)
    res["ed25519Python"] = ed25519_python(300 if a.quick else 3000)
    res["keyUnlock"] = key_derivation()
    node = shutil.which("node")
    if node:
        r = subprocess.run([node, str(HERE / "bench_node.mjs"), "300" if a.quick else "3000"], capture_output=True, text=True)
        res["node"] = json.loads(r.stdout) if r.returncode == 0 else {"error": r.stderr[-300:]}
    res["opensslReference"] = openssl_reference()
    write_json(a.out, res)
    print(json.dumps({k: v for k, v in res.items() if k != "opensslReference"}, indent=1)[:3000])


if __name__ == "__main__":
    main()
