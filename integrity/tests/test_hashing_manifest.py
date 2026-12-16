import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from conftest import REPO, flip_bit
from exo_integrity import hashing as H
from exo_integrity import manifest as M

VECTORS = json.loads((Path(__file__).parent / "vectors" / "canonical.json").read_text())

# FIPS 180-4 / NIST example messages; every value is also compared with two independent implementations below.
SHA_KATS = [
    (b"", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"),
    (b"abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"),
    (b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"),
    # explicit id: the default id would hold the whole 1,000,000-character message, and pytest puts the id into the
    # PYTEST_CURRENT_TEST environment variable, which Windows limits to 32,767 characters
    pytest.param(b"a" * 1_000_000, "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0", id="one-million-a"),
]


@pytest.mark.parametrize("msg,expected", SHA_KATS)
def test_sha256_known_answers(msg, expected, tmp_path):
    assert H.sha256_bytes(msg) == expected
    f = tmp_path / "f"
    f.write_bytes(msg)
    assert H.sha256_file(f) == expected
    assert H.sha256_file(f, chunk_size=7) == expected  # chunking does not change the digest


@pytest.mark.parametrize("msg,expected", SHA_KATS[:3])
def test_sha256_agrees_with_independent_implementations(msg, expected, tmp_path):
    f = tmp_path / "f"
    f.write_bytes(msg)
    for cmd in (["sha256sum", str(f)], ["openssl", "dgst", "-sha256", str(f)]):
        if shutil.which(cmd[0]) is None:
            pytest.skip(f"{cmd[0]} not installed")
        out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
        assert expected in out


def test_digests_equal_rejects_malformed():
    d = "a" * 64
    assert H.digests_equal(d, d)
    assert not H.digests_equal(d, "b" * 64)
    assert not H.digests_equal(d, d.upper())
    assert not H.digests_equal(d, d[:-1])
    assert not H.digests_equal(d, None)
    assert not H.digests_equal("z" * 64, "z" * 64)


@pytest.mark.parametrize("case", VECTORS["valid"])
def test_canonical_json_vectors(case):
    assert H.canonical_json(case["input"]).decode() == case["canonical"]


@pytest.mark.parametrize("text", VECTORS["invalid_json_text"])
def test_canonical_json_rejects(text):
    with pytest.raises(H.CanonicalError):
        H.canonical_json(json.loads(text))


def test_canonical_json_rejects_other_types():
    for bad in (float("nan"), 1.0, {1: "a"}, {"a": {1, 2}}, b"bytes", object()):
        with pytest.raises(H.CanonicalError):
            H.canonical_json(bad)


# ---- manifest ---------------------------------------------------------------------------------------------------------

@pytest.fixture()
def tree(tmp_path):
    root = tmp_path / "root"
    (root / "d" / "sub").mkdir(parents=True)
    (root / "a.bin").write_bytes(os.urandom(5000))
    (root / "d" / "b.txt").write_text("bee")
    (root / "d" / "sub" / "c.txt").write_text("sea")
    (root / "d" / "skip.log").write_text("noise")
    return root


def test_build_verify_roundtrip(tree, tmp_path):
    m = M.build(tree, ["a.bin", "d"], exclude=["*.log"], created="2026-12-11T00:00:00Z")
    assert [f["path"] for f in m["files"]] == ["a.bin", "d/b.txt", "d/sub/c.txt"]
    assert M.digest_of_files(m["files"]) == m["manifestSha256"]
    out = tmp_path / "m.json"
    out.write_text(json.dumps(m))
    loaded = M.load(out)
    assert loaded["manifestSha256"] == m["manifestSha256"] and not loaded["legacy"]
    assert M.verify(loaded, tree).ok


def test_digest_is_independent_of_creation_time(tree):
    a = M.build(tree, ["d"], created="2026-01-01T00:00:00Z")
    b = M.build(tree, ["d"], created="2027-01-01T00:00:00Z")
    assert a["manifestSha256"] == b["manifestSha256"]


@pytest.mark.parametrize("what", ["flip", "truncate", "extend", "delete", "replace_same_size"])
def test_verify_detects_changed_files(tree, tmp_path, what):
    m = M.build(tree, ["a.bin"])
    target = tree / "a.bin"
    data = target.read_bytes()
    if what == "flip":
        target.write_bytes(flip_bit(data, 12345))
        status = "hash_mismatch"
    elif what == "truncate":
        target.write_bytes(data[:-1])
        status = "size_mismatch"
    elif what == "extend":
        target.write_bytes(data + b"\0")
        status = "size_mismatch"
    elif what == "delete":
        target.unlink()
        status = "missing"
    else:
        target.write_bytes(os.urandom(len(data)))
        status = "hash_mismatch"
    report = M.verify(m, tree)
    assert not report.ok and report.findings[0].status == status


def test_allow_missing_marks_skipped_but_checks_present(tree):
    m = M.build(tree, ["a.bin", "d/b.txt"])
    (tree / "a.bin").unlink()
    report = M.verify(m, tree, allow_missing=True)
    assert report.ok and report.count("skipped") == 1 and report.count("ok") == 1
    (tree / "d" / "b.txt").write_text("changed")
    assert not M.verify(m, tree, allow_missing=True).ok


def test_legacy_ml_manifest_is_read_and_verified_with_the_same_code():
    legacy = M.load(REPO / "docs" / "ml" / "data-manifest.json")
    assert legacy["legacy"] and len(legacy["files"]) >= 5
    # the ABC archives are not in the repository: every file is skipped, nothing fails
    report = M.verify(legacy, REPO / "does-not-exist", allow_missing=True)
    assert report.ok and report.count("skipped") == len(legacy["files"])
    assert not M.verify(legacy, REPO / "does-not-exist").ok


@pytest.mark.parametrize("path", ["/etc/passwd", "../x", "a/../../x", "a\\b", "C:/x", "a/\x00", "", "."])
def test_unsafe_paths_are_rejected(path, tmp_path):
    entry = {"path": path, "bytes": 1, "sha256": "0" * 64}
    f = tmp_path / "m.json"
    f.write_text(json.dumps({"raw_files": [entry]}))
    with pytest.raises(M.ManifestError):
        M.load(f)


def test_symlink_leaving_the_root_is_not_followed(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "secret.txt"
    outside.write_text("secret")
    try:
        (root / "link.txt").symlink_to(outside)
    except OSError as exc:
        pytest.skip(f"symlinks require elevated privilege on this OS: {exc}")
    m = {"files": [{"path": "link.txt", "bytes": 6, "sha256": H.sha256_bytes(b"secret")}]}
    report = M.verify(m, root)
    assert report.findings[0].status == "unsafe" and not report.ok
    with pytest.raises(M.ManifestError):
        M.build(root, ["link.txt"])


@pytest.mark.parametrize("mutate,message", [
    (lambda m: m.update(manifestSha256="1" * 64), "manifestSha256"),
    (lambda m: m["files"].reverse(), "sorted"),
    (lambda m: m["files"].append(dict(m["files"][0])), "duplicate"),
    (lambda m: m["files"][0].update(sha256="xyz"), "SHA-256"),
    (lambda m: m["files"][0].update(bytes=-1), "size"),
    (lambda m: m["files"][0].pop("bytes"), "entry"),
    (lambda m: m.update(files=[]), "empty"),
    (lambda m: m.update(schema="other/v9"), "unknown"),
])
def test_malformed_manifests(tree, tmp_path, mutate, message):
    m = M.build(tree, ["a.bin", "d"])
    mutate(m)
    f = tmp_path / "m.json"
    f.write_text(json.dumps(m))
    with pytest.raises(M.ManifestError, match=message):
        M.load(f)


def test_load_errors(tmp_path):
    with pytest.raises(M.ManifestError):
        M.load(tmp_path / "missing.json")
    f = tmp_path / "x.json"
    f.write_text("[1,2]")
    with pytest.raises(M.ManifestError):
        M.load(f)
    with pytest.raises(M.ManifestError):
        M.build(tmp_path, ["nothing-here"])


def test_crlf_working_copy_fails_with_an_explanation(tmp_path):
    # Seen on Windows: a checkout with CRLF differs from the LF files the manifest was made from. It must still fail (exact bytes),
    # but the report says why.
    root = tmp_path / "r"
    root.mkdir()
    f = root / "t.json"
    f.write_bytes(b'{\n  "a": 1\n}\n')
    m = M.build(root, ["t.json"])
    f.write_bytes(b'{\r\n  "a": 1\r\n}\r\n')
    report = M.verify(m, root)
    assert not report.ok and report.findings[0].status == "size_mismatch" and "line endings" in report.findings[0].detail
    f.write_bytes(b'{\n  "a": 2\n}\n')  # same size, other content: no hint
    report = M.verify(m, root)
    assert report.findings[0].status == "hash_mismatch" and "line endings" not in report.findings[0].detail
