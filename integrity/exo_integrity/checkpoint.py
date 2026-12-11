"""Signed checkpoints of the experiment log (the anchor that makes tail removal detectable).

A checkpoint is a DSSE envelope (Ed25519) over {"schema", "signedAt", "length", "head"}. Anyone who holds an old
checkpoint can show that the log once had `length` entries with that head hash: a log that is shorter, or whose entry
number `length - 1` has another hash, was truncated or rewritten after the checkpoint was made.
"""
from __future__ import annotations

from pathlib import Path
from typing import Optional

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from . import chain, dsse
from .hashing import canonical_json
from .keys import KeyRing

SCHEMA = "exo.chain-checkpoint/v1"


def create(log_path: Path, private_key: Ed25519PrivateKey, now: Optional[str] = None) -> dict:
    """Signs the current head of the log. A damaged or empty log is never signed."""
    result = chain.verify_file(log_path)
    if not result.ok:
        raise chain.ChainError(f"refusing to sign a damaged log: {result.problems[0].code} at {result.problems[0].index}")
    if result.length == 0:
        raise chain.ChainError("the log is empty")
    payload = canonical_json({"schema": SCHEMA, "signedAt": now or chain.utc_now(), "length": result.length, "head": result.head})
    return dsse.sign(dsse.PAYLOAD_CHECKPOINT, payload, private_key)


def verify(envelope, log_path: Path, ring: KeyRing, require_purpose: Optional[str] = None) -> chain.Result:
    """Checks the checkpoint's signature and policy, then the log against its length and head."""
    v, obj = dsse.verify_with_policy(envelope, ring, dsse.PAYLOAD_CHECKPOINT,
                                     lambda o: o.get("signedAt") if isinstance(o, dict) else None, require_purpose)
    if not isinstance(obj, dict) or obj.get("schema") != SCHEMA or not isinstance(obj.get("length"), int) \
            or isinstance(obj.get("length"), bool) or obj["length"] < 1:
        raise dsse.EnvelopeError("bad_payload", "checkpoint payload has the wrong schema or length")
    return chain.verify_file(log_path, expect_head=obj.get("head"), expect_min_length=obj["length"])
