"""SHA-256 manifests of datasets and model artifacts.

A manifest lists files (relative POSIX path, size in bytes, SHA-256) and carries one digest over that list, so a whole
data set or release can be quoted, signed and verified as a unit. `verify` recomputes every file and reports each
difference separately. The legacy list written by `ml/scripts/prepare_abc.py` (`docs/ml/data-manifest.json`, key
`raw_files`) is read as well, so the existing ABC manifest is verified by the same code.

Threats handled here: a changed, truncated, replaced or missing file; a manifest written by an attacker that points
outside the root (absolute paths, `..`, links leaving the root) - such entries are rejected, never followed.
"""
from __future__ import annotations

import fnmatch
import json
import os
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Dict, Iterable, List, Optional

from .hashing import canonical_json, digests_equal, is_sha256_hex, sha256_bytes, sha256_file

SCHEMA = "exo.manifest/v1"


class ManifestError(ValueError):
    """The manifest is malformed or unsafe."""


def _safe_relative(path: str) -> PurePosixPath:
    if not isinstance(path, str) or not path or "\\" in path or "\x00" in path or ":" in path:
        raise ManifestError(f"unsafe path {path!r}")  # backslash, NUL and ':' (drive letters) are never accepted
    p = PurePosixPath(path)
    if p.is_absolute() or not p.parts or ".." in p.parts:
        raise ManifestError(f"unsafe path {path!r}")
    return p


def _resolve_inside(root: Path, rel: PurePosixPath) -> Path:
    """The path of `rel` under `root`; raises if a link would take it outside the root."""
    root_real = root.resolve()
    target = (root / Path(*rel.parts)).resolve()
    if root_real != target and root_real not in target.parents:
        raise ManifestError(f"{rel} resolves outside the root")
    return target


def digest_of_files(files: List[Dict[str, object]]) -> str:
    """SHA-256 over the canonical JSON of the sorted file list (schema name included)."""
    return sha256_bytes(canonical_json({"schema": SCHEMA, "files": files}))


def build(root: Path, paths: Iterable[str], *, exclude: Iterable[str] = (), created: Optional[str] = None) -> dict:
    """Manifest of `paths` (files or directories, relative to `root`)."""
    root = Path(root)
    patterns = list(exclude)
    found: Dict[str, Path] = {}
    for item in paths:
        rel = _safe_relative(Path(item).as_posix())
        base = _resolve_inside(root, rel)
        if base.is_dir():
            for dirpath, dirnames, filenames in os.walk(base):
                dirnames.sort()
                for name in sorted(filenames):
                    full = Path(dirpath) / name
                    r = full.relative_to(root.resolve()).as_posix()
                    if not any(fnmatch.fnmatch(r, pat) for pat in patterns):
                        found[r] = _resolve_inside(root, PurePosixPath(r))
        elif base.is_file():
            r = rel.as_posix()
            if not any(fnmatch.fnmatch(r, pat) for pat in patterns):
                found[r] = base
        else:
            raise ManifestError(f"{item} does not exist under {root}")
    files = [{"path": r, "bytes": found[r].stat().st_size, "sha256": sha256_file(found[r])} for r in sorted(found)]
    if not files:
        raise ManifestError("no files selected")
    manifest = {"schema": SCHEMA, "files": files, "manifestSha256": digest_of_files(files)}
    if created:
        manifest["created"] = created
    return manifest


def load(path: Path) -> dict:
    """Reads a manifest; the legacy `raw_files` list is converted. Validates every entry."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ManifestError(f"cannot read manifest {path}: {e}") from e
    if not isinstance(data, dict):
        raise ManifestError("manifest must be a JSON object")
    if data.get("schema") == SCHEMA:
        entries, legacy = data.get("files"), False
    elif "raw_files" in data:
        entries, legacy = data["raw_files"], True
    else:
        raise ManifestError("unknown manifest format (need schema exo.manifest/v1 or a raw_files list)")
    if not isinstance(entries, list) or not entries:
        raise ManifestError("the file list is empty or not a list")
    files = []
    seen = set()
    for e in entries:
        if not isinstance(e, dict) or not {"path", "bytes", "sha256"} <= set(e):
            raise ManifestError(f"bad entry {e!r}")
        _safe_relative(e["path"])
        if not isinstance(e["bytes"], int) or isinstance(e["bytes"], bool) or e["bytes"] < 0:
            raise ManifestError(f"bad size in {e['path']}")
        if not is_sha256_hex(e["sha256"]):
            raise ManifestError(f"bad SHA-256 in {e['path']}")
        if e["path"] in seen:
            raise ManifestError(f"duplicate path {e['path']}")
        seen.add(e["path"])
        files.append({"path": e["path"], "bytes": e["bytes"], "sha256": e["sha256"]})
    if not legacy:
        if sorted(files, key=lambda f: f["path"]) != files:
            raise ManifestError("files are not sorted by path")
        if not digests_equal(data.get("manifestSha256", ""), digest_of_files(files)):
            raise ManifestError("manifestSha256 does not match the file list")
    return {"schema": SCHEMA, "files": files, "manifestSha256": digest_of_files(files), "legacy": legacy}


@dataclass
class Finding:
    path: str
    status: str  # ok | missing | skipped | size_mismatch | hash_mismatch | unsafe
    detail: str = ""


@dataclass
class Report:
    findings: List[Finding] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return all(f.status in ("ok", "skipped") for f in self.findings)

    def count(self, status: str) -> int:
        return sum(1 for f in self.findings if f.status == status)


def verify(manifest: dict, root: Path, *, allow_missing: bool = False) -> Report:
    """Recomputes every file of `manifest` under `root`. `allow_missing` marks absent files `skipped`
    (used where a large data set is not present, e.g. in CI; present files are still checked)."""
    report = Report()
    root = Path(root)
    for entry in manifest["files"]:
        rel = entry["path"]
        try:
            target = _resolve_inside(root, _safe_relative(rel))
        except ManifestError as e:
            report.findings.append(Finding(rel, "unsafe", str(e)))
            continue
        if not target.is_file():
            report.findings.append(Finding(rel, "skipped" if allow_missing else "missing", "file not found"))
            continue
        size = target.stat().st_size
        if size != entry["bytes"]:
            report.findings.append(Finding(rel, "size_mismatch", f"{size} bytes, manifest says {entry['bytes']}" + _crlf_hint(target, entry)))
            continue
        actual = sha256_file(target)
        if digests_equal(actual, entry["sha256"]):
            report.findings.append(Finding(rel, "ok"))
        else:
            report.findings.append(Finding(rel, "hash_mismatch", f"SHA-256 is {actual}" + _crlf_hint(target, entry)))
    return report


def _crlf_hint(target: Path, entry: dict) -> str:
    """Explains a mismatch that is only a Windows line-ending conversion. The verdict stays a failure: bytes are compared exactly."""
    try:
        data = target.read_bytes()
    except OSError:
        return ""
    if b"\r\n" in data and digests_equal(sha256_bytes(data.replace(b"\r\n", b"\n")), entry["sha256"]):
        return " (the file differs only in line endings: CRLF in this working copy, LF in the manifest; check it out with LF, e.g. `git checkout -- <file>`, or verify a fresh clone)"
    return ""
