"""Signing and verifying published results.

A result is *published* when its owner has made it public in the registry (public identifier, visibility `public`).
The publisher - a person who holds the signing key, not the always-running registry service - fetches the public
result from the API, checks that it was produced by a released model, and signs it. The signed envelope can then be
verified by anyone, offline, with the public key (Python: `exo-integrity result verify`; Node.js without
dependencies: `integrity/verify/verify.mjs result`).

What a valid signature says: the holder of the key vouched for exactly this content (parameters, intervals,
reliability flag, provenance) at the stated time, and the provenance names a model that is in the release manifest.
What it does not say: that the model's answer is correct (see docs/ml), or that the key holder was honest.
"""
from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from fnmatch import fnmatch
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from . import chain, dsse
from .hashing import digests_equal, is_sha256_hex, sha256_bytes, sha256_file
from .keys import KeyringError

SCHEMA = "exo.published-result/v1"
MAX_RESULT_BYTES = 1 << 20
_PUBLIC_ID = re.compile(r"[a-z0-9][a-z0-9.-]{5,60}\Z")
MODEL_PATTERN = "*/models/*"


class PublishError(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # a redirect could lead to another host: refuse it
        return None


def fetch_public_result(api_base: str, public_id: str, timeout: float = 10.0) -> Tuple[bytes, str]:
    """GET <api_base>/api/registry/public/results/<id>; returns the exact response bytes and the URL."""
    if not _PUBLIC_ID.match(public_id):
        raise PublishError("public identifier has the wrong form")
    parts = urllib.parse.urlsplit(api_base)
    local = parts.hostname in ("localhost", "127.0.0.1", "::1")
    if parts.scheme not in ("http", "https") or not parts.hostname or (parts.scheme == "http" and not local):
        raise PublishError("the API address must be https (http only for localhost)")
    url = api_base.rstrip("/") + "/api/registry/public/results/" + urllib.parse.quote(public_id)
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(urllib.request.Request(url, headers={"accept": "application/json"}), timeout=timeout) as r:
            raw = r.read(MAX_RESULT_BYTES + 1)
    except (urllib.error.URLError, OSError) as e:
        raise PublishError(f"cannot fetch {url}: {e}") from e
    if len(raw) > MAX_RESULT_BYTES:
        raise PublishError("the response is larger than 1 MiB")
    return raw, url


def released_model_hashes(release: dict) -> Dict[str, str]:
    """SHA-256 -> path of every model file of a release manifest (paths matching */models/*)."""
    return {f["sha256"]: f["path"] for f in release["files"] if fnmatch("/" + f["path"], MODEL_PATTERN)}


def _check_result(result: Any) -> None:
    if not isinstance(result, dict):
        raise PublishError("the result is not a JSON object")
    if result.get("visibility") != "public" or not isinstance(result.get("publicIdentifier"), str):
        raise PublishError("only public results (visibility 'public' with a public identifier) are signed")
    prov = result.get("provenance")
    if not isinstance(prov, dict) or not is_sha256_hex(prov.get("modelArtifactSha256")) or not is_sha256_hex(prov.get("spectrumSha256")):
        raise PublishError("the result has no provenance with SHA-256 of spectrum and model")
    if not isinstance(result.get("parameters"), list) or not result["parameters"]:
        raise PublishError("the result has no parameters")


def build_payload(raw_result: bytes, source_url: Optional[str], release: Optional[dict], signed_at: str,
                  allow_unknown_model: bool = False) -> bytes:
    try:
        result = json.loads(raw_result.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as e:
        raise PublishError(f"the result is not UTF-8 JSON: {e}") from e
    _check_result(result)
    model_sha = result["provenance"]["modelArtifactSha256"]
    model_release: Optional[str] = None
    if release is not None:
        model_release = released_model_hashes(release).get(model_sha)
    if model_release is None and not allow_unknown_model:
        raise PublishError("the model named in the provenance is not a released model (not in the release manifest); "
                           "refusing to sign (use --allow-unknown-model for test data)")
    payload = {"schema": SCHEMA, "signedAt": signed_at,
               "source": {"url": source_url, "sha256": sha256_bytes(raw_result)},
               "release": {"manifestSha256": release["manifestSha256"] if release else None, "modelPath": model_release},
               "result": result}
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def sign_result(raw_result: bytes, source_url: Optional[str], private_key: Ed25519PrivateKey, release: Optional[dict],
                *, now: Optional[str] = None, allow_unknown_model: bool = False, log_path: Optional[Path] = None) -> dict:
    signed_at = now or chain.utc_now()
    payload = build_payload(raw_result, source_url, release, signed_at, allow_unknown_model)
    env = dsse.sign(dsse.PAYLOAD_RESULT, payload, private_key)
    if log_path is not None:
        obj = json.loads(payload)
        chain.append(log_path, "result_published", {
            "publicIdentifier": obj["result"]["publicIdentifier"], "payloadSha256": sha256_bytes(payload),
            "keyid": env["signatures"][0]["keyid"]}, now=signed_at)
    return env


@dataclass
class Verification:
    ok: bool = True
    findings: List[Tuple[str, str]] = field(default_factory=list)  # (level, message) level: ok | fail | note
    payload: Optional[dict] = None

    def fail(self, msg: str) -> None:
        self.ok = False
        self.findings.append(("fail", msg))

    def passed(self, msg: str) -> None:
        self.findings.append(("ok", msg))

    def note(self, msg: str) -> None:
        self.findings.append(("note", msg))


def verify_result(envelope, ring, *, release: Optional[dict] = None, spectrum_path: Optional[Path] = None,
                  require_purpose: Optional[str] = None, require_release: bool = True) -> Verification:
    out = Verification()
    try:
        v, obj = dsse.verify_with_policy(envelope, ring, dsse.PAYLOAD_RESULT,
                                         lambda o: o.get("signedAt") if isinstance(o, dict) else None, require_purpose)
    except (dsse.EnvelopeError, KeyringError) as e:
        out.fail(f"{getattr(e, 'code', 'error')}: {e}")
        return out
    out.passed(f"signature valid, key {v.key.kid[:16]} ({v.key.purpose}, {v.key.status}), signed at {obj.get('signedAt')}")
    if v.key.purpose == "demo":
        out.note("this is a DEMO key: the signature proves integrity of the content, not the publisher's identity")
    if v.ignored_unknown_keys:
        out.note(f"{v.ignored_unknown_keys} signature(s) by keys outside the key ring were ignored")
    out.payload = obj
    result = obj.get("result") if isinstance(obj, dict) else None
    try:
        if obj.get("schema") != SCHEMA:
            raise PublishError(f"payload schema is {obj.get('schema')!r}")
        _check_result(result)
    except PublishError as e:
        out.fail(str(e))
        return out
    out.passed(f"payload is a public result: {result['publicIdentifier']}")
    model_sha = result["provenance"]["modelArtifactSha256"]
    if release is not None:
        path = released_model_hashes(release).get(model_sha)
        if path:
            out.passed(f"the model (SHA-256 {model_sha[:16]}...) is the released file {path}")
        else:
            out.fail(f"the model SHA-256 {model_sha[:16]}... is not in the release manifest")
        if obj.get("release", {}).get("manifestSha256") not in (None, release["manifestSha256"]):
            out.note("the release manifest differs from the one the result was signed against (a later release?)")
    elif require_release:
        out.fail("no release manifest given: the model cannot be checked (pass one, or lower the requirement)")
    else:
        out.note("model not checked against a release manifest")
    if spectrum_path is not None:
        actual = sha256_file(spectrum_path)
        if digests_equal(actual, result["provenance"]["spectrumSha256"]):
            out.passed("the input spectrum file has the SHA-256 recorded in the provenance")
        else:
            out.fail("the input spectrum file does not match the SHA-256 recorded in the provenance")
    return out
