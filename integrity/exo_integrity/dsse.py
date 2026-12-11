"""Signed envelopes in the DSSE format (Dead Simple Signing Envelope) with Ed25519.

    envelope = {"payloadType": T, "payload": base64(P), "signatures": [{"keyid": kid, "sig": base64(S)}]}
    S = Ed25519( PAE(T, P) ),   PAE(T, P) = "DSSEv1" SP len(T) SP T SP len(P) SP P     (lengths in decimal ASCII)

The signature covers the payload *bytes* exactly as they are, so nothing has to be re-serialised before checking
(no canonicalisation step that two programs could disagree on), and it covers the payload type, so a signature made
for one kind of content (a result) cannot be replayed as another (a checkpoint).

Verification is strict: the envelope has exactly these fields, base64 must be canonical, every signature made with a
key of the key ring must be valid (an invalid one is an error even when another one is valid), and at least one must
come from a key of the ring. Signatures of unknown keys are ignored. Ed25519 verification itself rejects signatures
whose scalar S is not smaller than the group order (RFC 8032 section 5.1.7), so the signature is not malleable.
"""
from __future__ import annotations

import base64
import json
from dataclasses import dataclass
from typing import Any, Callable, Optional, Union

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from .keys import KeyringError, KeyRing, PublicKeyInfo, info_of_private, verify_signature

PAYLOAD_RESULT = "application/vnd.exo.published-result.v1+json"
PAYLOAD_CHECKPOINT = "application/vnd.exo.chain-checkpoint.v1+json"
PAYLOAD_MANIFEST = "application/vnd.exo.release-manifest.v1+json"
MAX_ENVELOPE_BYTES = 8 << 20


class EnvelopeError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def pae(payload_type: str, payload: bytes) -> bytes:
    t = payload_type.encode("utf-8")
    return b"DSSEv1 " + str(len(t)).encode() + b" " + t + b" " + str(len(payload)).encode() + b" " + payload


def _b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")


def _unb64(text: Any, what: str) -> bytes:
    if not isinstance(text, str):
        raise EnvelopeError("bad_envelope", f"{what} must be a string")
    try:
        raw = base64.b64decode(text.encode("ascii"), validate=True)
    except (ValueError, UnicodeEncodeError) as e:
        raise EnvelopeError("bad_envelope", f"{what} is not valid base64") from e
    if _b64(raw) != text:
        raise EnvelopeError("bad_envelope", f"{what} is not in canonical base64 form")
    return raw


def sign(payload_type: str, payload: bytes, private_key: Ed25519PrivateKey) -> dict:
    kid = info_of_private(private_key)
    sig = private_key.sign(pae(payload_type, payload))
    return {"payloadType": payload_type, "payload": _b64(payload), "signatures": [{"keyid": kid, "sig": _b64(sig)}]}


def dumps(envelope: dict) -> str:
    return json.dumps(envelope, indent=2, sort_keys=True) + "\n"


@dataclass
class Verified:
    payload: bytes
    payload_type: str
    key: PublicKeyInfo
    ignored_unknown_keys: int


def parse(data: Union[bytes, str, dict]) -> dict:
    if isinstance(data, (bytes, str)):
        if len(data) > MAX_ENVELOPE_BYTES:
            raise EnvelopeError("bad_envelope", "envelope is larger than 8 MiB")
        try:
            data = json.loads(data)
        except ValueError as e:
            raise EnvelopeError("bad_envelope", f"not JSON: {e}") from e
    if not isinstance(data, dict) or set(data) != {"payloadType", "payload", "signatures"}:
        raise EnvelopeError("bad_envelope", "envelope must have exactly payloadType, payload and signatures")
    if not isinstance(data["payloadType"], str) or not data["payloadType"]:
        raise EnvelopeError("bad_envelope", "payloadType must be a non-empty string")
    sigs = data["signatures"]
    if not isinstance(sigs, list) or not 1 <= len(sigs) <= 8:
        raise EnvelopeError("bad_envelope", "signatures must be a list of 1 to 8 entries")
    for s in sigs:
        if not isinstance(s, dict) or set(s) != {"keyid", "sig"} or not isinstance(s["keyid"], str):
            raise EnvelopeError("bad_envelope", "each signature must have exactly keyid and sig")
    return data


def verify(data: Union[bytes, str, dict], ring: KeyRing, expected_type: str) -> Verified:
    """Checks the envelope against the key ring. Policy (revocation, purpose, dates) is applied by the caller with
    `KeyRing.check_policy` once the signing time has been read from the now-authenticated payload."""
    env = parse(data)
    if env["payloadType"] != expected_type:
        raise EnvelopeError("wrong_payload_type", f"payload type is {env['payloadType']!r}, expected {expected_type!r}")
    payload = _unb64(env["payload"], "payload")
    message = pae(env["payloadType"], payload)
    valid: Optional[PublicKeyInfo] = None
    unknown = 0
    for s in env["signatures"]:
        info = ring.get(s["keyid"])
        if info is None:
            unknown += 1
            continue
        raw = _unb64(s["sig"], "signature")
        if len(raw) != 64 or not verify_signature(info, message, raw):
            raise EnvelopeError("bad_signature", f"the signature of key {info.kid[:16]}... is not valid")
        valid = valid or info
    if valid is None:
        raise EnvelopeError("no_trusted_signature", "no signature comes from a key of the key ring")
    return Verified(payload, env["payloadType"], valid, unknown)


def verify_with_policy(data, ring: KeyRing, expected_type: str, signed_at_of: Callable[[Any], Optional[str]],
                       require_purpose: Optional[str] = None):
    """`verify`, then the payload is parsed as JSON and the key policy is applied to its signing time.
    Returns (Verified, payload object). Policy failures raise `KeyringError`."""
    v = verify(data, ring, expected_type)
    try:
        obj = json.loads(v.payload.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as e:
        raise EnvelopeError("bad_payload", f"payload is not UTF-8 JSON: {e}") from e
    ring.check_policy(v.key.kid, signed_at_of(obj), require_purpose)
    return v, obj


__all__ = ["pae", "sign", "dumps", "parse", "verify", "verify_with_policy", "EnvelopeError", "KeyringError", "Verified",
           "PAYLOAD_RESULT", "PAYLOAD_CHECKPOINT", "PAYLOAD_MANIFEST"]
