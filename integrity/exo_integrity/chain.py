"""Append-only, hash-chained experiment log (tamper-evident).

One JSON object per line. Entry i:

    {"data": {...}, "hash": H_i, "prev": H_{i-1}, "seq": i, "time": "...Z", "type": "..."}

    H_i = SHA-256( b"exo-integrity/chain/v1\\x00" || canonical_json(entry without "hash") )     (H_-1 = 64 zeros)

Each hash covers the previous one, so changing, deleting, inserting or reordering any entry breaks every later link
(Haber & Stornetta 1991; Schneier & Kelsey 1999). What a chain cannot show by itself: removal of the *last* entries,
or a complete rewrite by someone who recomputes every hash. Both are caught only against a value kept outside the
file - the head hash in a signed checkpoint (`checkpoint.py`) or an earlier commit in Git (`scripts/check-append-only.sh`).
Time stamps are written by the appending program and are not proof of time.

A line is accepted only when it is byte-for-byte the canonical form of its parsed content, so no second encoding of
the same entry exists.
"""
from __future__ import annotations

import json
import os
import re
import time as _time
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from .hashing import CanonicalError, canonical_json, digests_equal, is_sha256_hex, sha256_bytes

GENESIS_PREV = "0" * 64
DOMAIN = b"exo-integrity/chain/v1\x00"
FIELDS = {"seq", "time", "type", "data", "prev", "hash"}
_TYPE = re.compile(r"[a-z][a-z0-9_]{0,39}\Z")  # match() anchors the start; \Z (not $) refuses a trailing newline
_TIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\Z")
MAX_LINE_BYTES = 1 << 20


class ChainError(Exception):
    """The log cannot be appended to (it is damaged, or the entry is not allowed)."""


def entry_hash(body: Dict[str, Any]) -> str:
    """Hash of an entry without its `hash` field."""
    return sha256_bytes(DOMAIN + canonical_json(body))


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_time(value: str) -> datetime:
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")  # raises ValueError for impossible dates


@dataclass
class Problem:
    index: Optional[int]
    code: str
    message: str


@dataclass
class Result:
    length: int = 0
    head: str = GENESIS_PREV
    problems: List[Problem] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.problems


def _check_line(raw: bytes, index: int, prev_hash: str, prev_time: Optional[str], problems: List[Problem]):
    """Checks one line; returns (entry, hash) when it is usable as the previous link, else (None, None)."""
    if len(raw) > MAX_LINE_BYTES:
        problems.append(Problem(index, "line_too_long", "line exceeds 1 MiB"))
        return None, None
    try:
        entry = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        problems.append(Problem(index, "not_json", "line is not valid UTF-8 JSON"))
        return None, None
    if not isinstance(entry, dict) or set(entry) != FIELDS:
        problems.append(Problem(index, "bad_fields", f"entry must have exactly the fields {sorted(FIELDS)}"))
        return None, None
    try:
        body = {k: v for k, v in entry.items() if k != "hash"}
        canonical = canonical_json(entry)
    except CanonicalError as e:
        problems.append(Problem(index, "not_canonical", str(e)))
        return None, None
    if canonical != raw:
        problems.append(Problem(index, "not_canonical", "line is not the canonical JSON form of its content"))
    if entry["seq"] != index or isinstance(entry["seq"], bool):
        problems.append(Problem(index, "bad_seq", f"seq is {entry['seq']!r}, expected {index}"))
    if not (isinstance(entry["type"], str) and _TYPE.match(entry["type"])):
        problems.append(Problem(index, "bad_type", "type must match [a-z][a-z0-9_]{0,39}"))
    if not isinstance(entry["data"], dict):
        problems.append(Problem(index, "bad_data", "data must be an object"))
    if not (isinstance(entry["time"], str) and _TIME.match(entry["time"])):
        problems.append(Problem(index, "bad_time", "time must be YYYY-MM-DDTHH:MM:SSZ"))
    else:
        try:
            _parse_time(entry["time"])
            if prev_time is not None and entry["time"] < prev_time:
                problems.append(Problem(index, "time_goes_back", f"{entry['time']} is earlier than {prev_time}"))
        except ValueError:
            problems.append(Problem(index, "bad_time", "impossible calendar date"))
    if not is_sha256_hex(entry["prev"]) or not is_sha256_hex(entry["hash"]):
        problems.append(Problem(index, "bad_hash_format", "prev and hash must be 64 lower-case hex digits"))
        return None, None
    if not digests_equal(entry["prev"], prev_hash):
        problems.append(Problem(index, "broken_link", "prev does not equal the hash of the previous entry"))
    if not digests_equal(entry["hash"], entry_hash(body)):
        problems.append(Problem(index, "bad_hash", "hash does not match the content of the entry"))
    return entry, entry["hash"]


def verify_bytes(content: bytes, *, expect_head: Optional[str] = None, expect_min_length: Optional[int] = None) -> Result:
    """Verifies a whole log. `expect_head` (hash of the last entry) and `expect_min_length` come from outside the
    file (a signed checkpoint, an earlier commit): they are what detects removed tail entries."""
    result = Result()
    if content == b"":
        lines: List[bytes] = []
    else:
        if not content.endswith(b"\n"):
            result.problems.append(Problem(None, "no_final_newline", "the file does not end with a newline"))
            body = content
        else:
            body = content[:-1]
        lines = body.split(b"\n")
    prev_hash, prev_time = GENESIS_PREV, None
    for i, raw in enumerate(lines):
        if raw == b"":
            result.problems.append(Problem(i, "empty_line", "empty line"))
            continue
        entry, h = _check_line(raw, i, prev_hash, prev_time, result.problems)
        if entry is not None:
            prev_hash = h
            if isinstance(entry["time"], str) and _TIME.match(entry["time"]):
                prev_time = entry["time"]
        else:
            prev_hash = sha256_bytes(raw)  # keeps later checks meaningful; the problem is already recorded
    result.length = len(lines)
    result.head = prev_hash if lines else GENESIS_PREV
    if expect_min_length is not None and result.length < expect_min_length:
        result.problems.append(Problem(None, "truncated", f"{result.length} entries, an earlier anchor had {expect_min_length}"))
    if expect_head is not None:
        if not is_sha256_hex(expect_head):
            result.problems.append(Problem(None, "bad_anchor", "expected head is not a SHA-256 hex digest"))
        elif expect_min_length is not None and 0 < expect_min_length <= len(lines):
            hash_at = _hash_of_line(lines[expect_min_length - 1])
            if hash_at is None or not digests_equal(hash_at, expect_head):
                result.problems.append(Problem(expect_min_length - 1, "anchor_mismatch", "the entry at the anchored position does not have the anchored hash"))
        elif expect_min_length is None and not digests_equal(result.head, expect_head):
            result.problems.append(Problem(None, "anchor_mismatch", "the head of the log is not the anchored head"))
    return result


def _hash_of_line(raw: bytes) -> Optional[str]:
    try:
        h = json.loads(raw.decode("utf-8")).get("hash")
    except (UnicodeDecodeError, ValueError, AttributeError):
        return None
    return h if isinstance(h, str) else None


def verify_file(path: Path, **kwargs) -> Result:
    return verify_bytes(Path(path).read_bytes(), **kwargs)


def entries(path: Path) -> List[Dict[str, Any]]:
    return [json.loads(line) for line in Path(path).read_bytes().splitlines() if line]


@contextmanager
def _locked(path: Path) -> Iterator[None]:
    """Exclusive lock for appenders: flock where available, else an exclusive-create lock file."""
    try:
        import fcntl  # POSIX
    except ImportError:
        fcntl = None
    lock_path = str(path) + ".lock"
    if fcntl is not None:
        fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)
        return
    deadline = _time.monotonic() + 10
    while True:
        try:
            fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            break
        except (FileExistsError, PermissionError):  # Windows: PermissionError while another process is deleting the lock file
            if _time.monotonic() > deadline:
                raise ChainError(f"lock {lock_path} is held (remove it if no appender is running)")
            _time.sleep(0.05)
    try:
        yield
    finally:
        os.close(fd)
        os.unlink(lock_path)


def _last_line(path: Path) -> Optional[bytes]:
    if not path.exists() or path.stat().st_size == 0:
        return None
    data = path.read_bytes()
    if not data.endswith(b"\n"):
        raise ChainError("log does not end with a newline; refusing to append")
    return data[:-1].rsplit(b"\n", 1)[-1]


def append(path: Path, entry_type: str, data: Dict[str, Any], *, now: Optional[str] = None, durable: bool = True) -> Dict[str, Any]:
    """Appends one entry and returns it. The last entry is checked first (format, hash, seq); the whole log is
    verified by `verify_file`, not here. The check of the last entry reads the whole file into memory (`_last_line`), so the
    cost of an append grows with the file size; the measured append rates are for logs of a few hundred entries."""
    path = Path(path)
    if not _TYPE.match(entry_type):
        raise ChainError("type must match [a-z][a-z0-9_]{0,39}")
    if not isinstance(data, dict):
        raise ChainError("data must be an object")
    with _locked(path):
        last = _last_line(path)
        if last is None:
            seq, prev, prev_time = 0, GENESIS_PREV, None
        else:
            try:
                last_entry = json.loads(last.decode("utf-8"))
                body = {k: v for k, v in last_entry.items() if k != "hash"}
                good = (digests_equal(last_entry["hash"], entry_hash(body)) and canonical_json(last_entry) == last
                        and isinstance(last_entry["seq"], int) and _TIME.match(last_entry["time"]) is not None)
            except (ValueError, KeyError, TypeError, AttributeError, CanonicalError, UnicodeDecodeError):
                good = False
            if not good:
                raise ChainError("the last entry is damaged (hash or canonical form); run `log verify`")
            seq, prev, prev_time = last_entry["seq"] + 1, last_entry["hash"], last_entry["time"]
        when = now or utc_now()
        if prev_time is not None and when < prev_time:
            raise ChainError(f"time {when} is earlier than the last entry ({prev_time})")
        body = {"seq": seq, "time": when, "type": entry_type, "data": data, "prev": prev}
        entry = dict(body, hash=entry_hash(body))
        line = canonical_json(entry) + b"\n"
        if len(line) > MAX_LINE_BYTES:
            raise ChainError("entry is larger than 1 MiB")
        with open(path, "ab") as f:
            f.write(line)
            f.flush()
            if durable:
                os.fsync(f.fileno())
        return entry
