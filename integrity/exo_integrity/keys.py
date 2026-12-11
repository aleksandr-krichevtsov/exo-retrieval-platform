"""Ed25519 signing keys: generation, storage, the public key ring, key policy.

* Private key: OpenSSH private-key format (`-----BEGIN OPENSSH PRIVATE KEY-----`), encrypted with a passphrase
  (bcrypt_pbkdf with KDF_ROUNDS rounds, AES-256-CTR), file mode 0600, never overwritten. The format is deliberate:
  the PKCS#8 encryption offered by the library (`BestAvailableEncryption`) uses only 2048 PBKDF2 iterations, which
  was measured and rejected (docs/cryptography/README.md, D-7). The passphrase is read from an environment variable or typed at a prompt; it is never
  a command-line argument (arguments are visible to other processes).
* Public keys are published in a key ring (`integrity/keys/keys.json`, JWK-style fields after RFC 8037). The key id
  `kid` is the SHA-256 of the 32 raw public-key bytes, so the id and the key cannot be separated.
* Life cycle: `active` -> `retired` (signatures made before `retiredAt` stay valid) or `revoked` (compromise: no
  signature of that key is accepted, whatever its date). `purpose` is `production` or `demo`; a verifier can demand
  `production`. Key ring changes are reviewed through Git; the kid is also given to the expert out of band.
"""
from __future__ import annotations

import base64
import json
import os
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from .hashing import sha256_bytes

KEYRING_SCHEMA = "exo.keyring/v1"
STATUSES = ("active", "retired", "revoked")
PURPOSES = ("production", "demo")
KDF_ROUNDS = 64  # bcrypt_pbkdf rounds; about 0.5 s per passphrase guess on the measurement machine (evidence/benchmark.json)


class KeyringError(Exception):
    """Key file, key ring or key policy problem (`code` says which)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64u_decode(text: str) -> bytes:
    if not isinstance(text, str) or "=" in text:
        raise KeyringError("bad_key", "base64url value must be a string without padding")
    raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    if b64u_encode(raw) != text:
        raise KeyringError("bad_key", "base64url value is not canonical")
    return raw


def raw_public(public_key: Ed25519PublicKey) -> bytes:
    return public_key.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def kid_of(raw_public_bytes: bytes) -> str:
    return sha256_bytes(raw_public_bytes)


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class PublicKeyInfo:
    kid: str
    x: str
    purpose: str
    status: str
    created_at: str
    retired_at: Optional[str] = None
    revoked_at: Optional[str] = None
    revocation_reason: Optional[str] = None

    def to_json(self) -> dict:
        d = {"kid": self.kid, "kty": "OKP", "crv": "Ed25519", "x": self.x, "purpose": self.purpose,
             "status": self.status, "createdAt": self.created_at}
        if self.retired_at:
            d["retiredAt"] = self.retired_at
        if self.revoked_at:
            d["revokedAt"] = self.revoked_at
        if self.revocation_reason:
            d["revocationReason"] = self.revocation_reason
        return d

    def public_key(self) -> Ed25519PublicKey:
        return Ed25519PublicKey.from_public_bytes(b64u_decode(self.x))


def _info_from_json(d: dict) -> PublicKeyInfo:
    if not isinstance(d, dict) or d.get("kty") != "OKP" or d.get("crv") != "Ed25519":
        raise KeyringError("bad_key", "key must be kty OKP, crv Ed25519")
    raw = b64u_decode(d.get("x"))
    if len(raw) != 32:
        raise KeyringError("bad_key", "public key must be 32 bytes")
    if d.get("kid") != kid_of(raw):
        raise KeyringError("bad_key", "kid is not the SHA-256 of the public key")
    if d.get("status") not in STATUSES or d.get("purpose") not in PURPOSES:
        raise KeyringError("bad_key", "unknown status or purpose")
    if d["status"] == "retired" and not d.get("retiredAt"):
        raise KeyringError("bad_key", "a retired key needs retiredAt")
    if d["status"] == "revoked" and not d.get("revokedAt"):
        raise KeyringError("bad_key", "a revoked key needs revokedAt")
    return PublicKeyInfo(d["kid"], d["x"], d["purpose"], d["status"], d["createdAt"], d.get("retiredAt"),
                         d.get("revokedAt"), d.get("revocationReason"))


class KeyRing:
    def __init__(self, keys: List[PublicKeyInfo]):
        self.keys: Dict[str, PublicKeyInfo] = {}
        for k in keys:
            if k.kid in self.keys:
                raise KeyringError("bad_keyring", f"duplicate kid {k.kid}")
            self.keys[k.kid] = k

    @classmethod
    def load(cls, path: Path) -> "KeyRing":
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            raise KeyringError("bad_keyring", f"cannot read key ring {path}: {e}") from e
        if not isinstance(data, dict) or data.get("schema") != KEYRING_SCHEMA or not isinstance(data.get("keys"), list):
            raise KeyringError("bad_keyring", f"key ring must be an object with schema {KEYRING_SCHEMA} and a keys list")
        return cls([_info_from_json(k) for k in data["keys"]])

    def get(self, kid: str) -> Optional[PublicKeyInfo]:
        return self.keys.get(kid)

    def save(self, path: Path) -> None:
        doc = {"schema": KEYRING_SCHEMA, "keys": [self.keys[k].to_json() for k in sorted(self.keys)]}
        Path(path).write_text(json.dumps(doc, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    def check_policy(self, kid: str, signed_at: Optional[str], require_purpose: Optional[str] = None) -> PublicKeyInfo:
        """Is a signature of `kid`, claimed to be made at `signed_at`, acceptable? (`signed_at` is asserted by the
        signer: it protects against honest mistakes with retired keys; a compromised key must be revoked.)"""
        info = self.keys.get(kid)
        if info is None:
            raise KeyringError("unknown_key", f"key {kid[:16]}... is not in the key ring")
        if info.status == "revoked":
            raise KeyringError("revoked_key", f"key {kid[:16]}... was revoked at {info.revoked_at}")
        if require_purpose and info.purpose != require_purpose:
            raise KeyringError("wrong_purpose", f"key {kid[:16]}... is a {info.purpose} key, {require_purpose} required")
        if not isinstance(signed_at, str):
            raise KeyringError("no_signing_time", "the signed content has no signing time to check the key against")
        if signed_at < info.created_at:
            raise KeyringError("signed_before_key_existed", f"signed at {signed_at}, key created {info.created_at}")
        if info.status == "retired" and signed_at > info.retired_at:
            raise KeyringError("signed_after_retirement", f"signed at {signed_at}, key retired {info.retired_at}")
        return info


def passphrase_bytes(value: Optional[str]) -> Optional[bytes]:
    return value.encode("utf-8") if value else None


def generate_keypair(private_path: Path, passphrase: Optional[bytes], purpose: str, now: Optional[str] = None) -> PublicKeyInfo:
    """Creates a new Ed25519 key. The private PEM is created exclusively (never overwritten) with mode 0600."""
    if purpose not in PURPOSES:
        raise KeyringError("bad_key", f"purpose must be one of {PURPOSES}")
    private = Ed25519PrivateKey.generate()
    fmt = serialization.PrivateFormat.OpenSSH
    if passphrase:
        try:
            enc = fmt.encryption_builder().kdf_rounds(KDF_ROUNDS).build(passphrase)
            pem = private.private_bytes(serialization.Encoding.PEM, fmt, enc)
        except UnsupportedAlgorithm as e:  # the bcrypt module is missing
            raise KeyringError("bad_private_key", f"cannot encrypt the key: {e} (pip install bcrypt)") from e
    else:
        pem = private.private_bytes(serialization.Encoding.PEM, fmt, serialization.NoEncryption())
    fd = os.open(str(private_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(pem)
    raw = raw_public(private.public_key())
    return PublicKeyInfo(kid_of(raw), b64u_encode(raw), purpose, "active", now or _now())


def load_private_key(path: Path, passphrase: Optional[bytes]) -> Ed25519PrivateKey:
    try:
        data = Path(path).read_bytes()
        if data.lstrip().startswith(b"-----BEGIN OPENSSH PRIVATE KEY-----"):
            key = serialization.load_ssh_private_key(data, password=passphrase)
        else:  # a PKCS#8 key made by another tool (this module never writes that format)
            key = serialization.load_pem_private_key(data, password=passphrase)
    except (OSError, ValueError, TypeError, UnsupportedAlgorithm) as e:
        raise KeyringError("bad_private_key", f"cannot load private key {path}: {e}") from e
    if not isinstance(key, Ed25519PrivateKey):
        raise KeyringError("bad_private_key", "the key is not an Ed25519 private key")
    return key


def info_of_private(private: Ed25519PrivateKey) -> str:
    return kid_of(raw_public(private.public_key()))


def verify_signature(info: PublicKeyInfo, message: bytes, signature: bytes) -> bool:
    try:
        info.public_key().verify(signature, message)
        return True
    except (InvalidSignature, ValueError):
        return False
