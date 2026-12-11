"""Evidence for design decision D-7: the key container of the first design (PKCS#8 BestAvailableEncryption) against the
container in use (OpenSSH format with bcrypt_pbkdf). Reads the KDF parameters from the files themselves (openssl asn1parse
for PKCS#8, the openssh-key-v1 header for the other) and times passphrase-based loading.
Usage: python integrity/scripts/legacy_kdf_check.py [--out docs/cryptography/evidence/key-container-kdf.json]"""
import argparse
import base64
import struct
import subprocess
import tempfile
import time
from pathlib import Path

from _common import REPO, environment, stats, write_json
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from exo_integrity import keys as K

PASS = b"measurement passphrase"


def pkcs8_iterations(pem: Path) -> dict:
    out = subprocess.run(["openssl", "asn1parse", "-in", str(pem)], capture_output=True, text=True, check=True).stdout
    lines = [ln for ln in out.splitlines() if "INTEGER" in ln or "OBJECT" in ln]
    pbkdf2 = next(i for i, ln in enumerate(lines) if "PBKDF2" in ln)
    return {"asn1": [ln.strip() for ln in lines[: pbkdf2 + 8]]}


def openssh_header(path: Path) -> dict:
    body = b"".join(path.read_bytes().split(b"\n")[1:-2])
    raw = base64.b64decode(body)
    assert raw.startswith(b"openssh-key-v1\x00")
    pos = len(b"openssh-key-v1\x00")

    def string():
        nonlocal pos
        (n,) = struct.unpack(">I", raw[pos:pos + 4])
        v = raw[pos + 4:pos + 4 + n]
        pos += 4 + n
        return v
    cipher, kdf, opts = string(), string(), string()
    salt_len = struct.unpack(">I", opts[:4])[0]
    (rounds,) = struct.unpack(">I", opts[4 + salt_len:8 + salt_len])
    return {"cipher": cipher.decode(), "kdf": kdf.decode(), "rounds": rounds, "saltBytes": salt_len}


def time_load(path: Path, n: int) -> dict:
    samples = []
    for _ in range(n):
        t = time.perf_counter()
        K.load_private_key(path, PASS)
        samples.append(time.perf_counter() - t)
    return stats(samples)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(REPO / "docs/cryptography/evidence/key-container-kdf.json"))
    ap.add_argument("--n", type=int, default=20)
    args = ap.parse_args()
    with tempfile.TemporaryDirectory() as d:
        legacy, current = Path(d) / "legacy.pem", Path(d) / "current.key"
        legacy.write_bytes(Ed25519PrivateKey.generate().private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.BestAvailableEncryption(PASS)))
        K.generate_keypair(current, PASS, "demo", now="2026-12-11T00:00:00Z")
        res = {"environment": environment(), "generatedBy": "integrity/scripts/legacy_kdf_check.py",
               "pkcs8_BestAvailableEncryption": {**pkcs8_iterations(legacy), "loadTime": time_load(legacy, args.n)},
               "openssh_bcrypt_pbkdf": {**openssh_header(current), "loadTime": time_load(current, args.n)}}
    write_json(Path(args.out), res)
    print(f"written {args.out}")


if __name__ == "__main__":
    main()
