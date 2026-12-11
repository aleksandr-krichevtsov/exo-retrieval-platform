"""SHA-256 helpers, canonical JSON and constant-time digest comparison.

Everything else in the package (manifests, the hash chain, the signed envelopes) is built on these functions.

Canonical JSON (used for hash-chain entries and manifest digests) is deliberately narrow so that the Python code
here and the zero-dependency Node.js verifier (`integrity/verify/verify.mjs`) produce identical bytes:

* values: objects, arrays, strings, integers within +-(2**53 - 1), true, false, null. Floating-point numbers and
  NaN/Infinity are rejected, because the textual form of a float differs between languages;
* object keys: ASCII only (`[A-Za-z0-9_]`, 1-64 characters), so that the sort order (by code point in Python, by
  UTF-16 code unit in JavaScript) is the same;
* output: keys sorted, no whitespace, every non-ASCII character escaped as `\\uXXXX` (lower-case hex), UTF-8 bytes.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
from typing import Any, Union

CHUNK_SIZE = 1 << 20
MAX_SAFE_INT = 2**53 - 1
_HEX64 = re.compile(r"[0-9a-f]{64}\Z")
_KEY = re.compile(r"[A-Za-z0-9_]{1,64}\Z")


class CanonicalError(ValueError):
    """The value cannot be written in the canonical JSON form."""


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Union[str, "os.PathLike[str]"], chunk_size: int = CHUNK_SIZE) -> str:
    """SHA-256 of a file, read in chunks (constant memory), lower-case hex."""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            block = f.read(chunk_size)
            if not block:
                break
            h.update(block)
    return h.hexdigest()


def is_sha256_hex(value: Any) -> bool:
    return isinstance(value, str) and _HEX64.match(value) is not None


def digests_equal(a: str, b: str) -> bool:
    """Compares two hex digests in constant time for equal-length inputs.

    Both must be well-formed lower-case SHA-256 hex; anything else is simply "not equal" (never an exception), so a
    malformed value cannot be told apart from a wrong one by its effect.
    """
    if not (is_sha256_hex(a) and is_sha256_hex(b)):
        return False
    return hmac.compare_digest(a.encode("ascii"), b.encode("ascii"))


def _check(obj: Any, path: str = "$") -> None:
    if obj is None or isinstance(obj, (bool, str)):
        return
    if isinstance(obj, int):
        if abs(obj) > MAX_SAFE_INT:
            raise CanonicalError(f"{path}: integer outside +-(2**53 - 1)")
        return
    if isinstance(obj, float):
        raise CanonicalError(f"{path}: floating-point numbers are not allowed (use a string or an integer)")
    if isinstance(obj, (list, tuple)):
        for i, item in enumerate(obj):
            _check(item, f"{path}[{i}]")
        return
    if isinstance(obj, dict):
        for key, value in obj.items():
            if not isinstance(key, str) or not _KEY.match(key):
                raise CanonicalError(f"{path}: key {key!r} must match [A-Za-z0-9_]{{1,64}}")
            _check(value, f"{path}.{key}")
        return
    raise CanonicalError(f"{path}: unsupported type {type(obj).__name__}")


def canonical_json(obj: Any) -> bytes:
    """The canonical JSON bytes of `obj` (see the module docstring)."""
    _check(obj)
    text = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)
    return text.encode("ascii")
