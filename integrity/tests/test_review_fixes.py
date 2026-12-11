"""Regression tests for defects found by the independent review of 11 December 2026."""
import json
import shutil
import subprocess

import pytest

from conftest import REPO
from exo_integrity import chain as C
from exo_integrity import hashing
from exo_integrity import keys as K
from exo_integrity.hashing import canonical_json
from test_chain import make_log
from test_publish_cli import run

NODE = shutil.which("node")
VERIFY = REPO / "integrity" / "verify" / "verify.mjs"


@pytest.fixture()
def workdir(tmp_path, monkeypatch):
    monkeypatch.setenv("EXO_KEY_PASSPHRASE", "review passphrase")
    root = tmp_path / "work"
    root.mkdir()
    return root


def sealed_line(**changes):
    body = {"seq": 0, "time": "2026-12-11T10:00:00Z", "type": "note", "data": {"k": 1}, "prev": C.GENESIS_PREV}
    body.update(changes)
    return canonical_json(dict(body, hash=C.entry_hash(body))) + b"\n"


def node_chain(path):
    return subprocess.run([NODE, str(VERIFY), "chain", str(path)], capture_output=True, text=True).returncode


def test_trailing_newline_is_not_accepted_by_the_patterns():
    # `$` in a Python regex matches before a final newline; the patterns must not
    assert not hashing.is_sha256_hex("a" * 64 + "\n")
    assert not hashing._KEY.match("a\n")
    assert not C._TYPE.match("note\n")
    assert not C._TIME.match("2026-12-11T10:00:00Z\n")


@pytest.mark.parametrize("changes", [{"type": "note\n"}, {"time": "2026-12-11T10:00:00Z\n"}])
def test_log_with_trailing_newline_in_a_field_fails_in_both_verifiers(tmp_path, changes):
    line = sealed_line(**changes)
    assert not C.verify_bytes(line).ok
    if NODE:
        p = tmp_path / "log.jsonl"
        p.write_bytes(line)
        assert node_chain(p) == 1


@pytest.mark.skipif(not NODE, reason="node not installed")
@pytest.mark.parametrize("t", ["2026-02-30T10:00:00Z", "2026-12-11T24:00:00Z", "2026-13-01T00:00:00Z"])
def test_impossible_times_fail_in_both_verifiers(tmp_path, t):
    line = sealed_line(time=t)
    assert not C.verify_bytes(line).ok
    p = tmp_path / "log.jsonl"
    p.write_bytes(line)
    assert node_chain(p) == 1


@pytest.mark.parametrize("bad", [5, ["x"], {"a": 1}, None])
def test_non_string_signing_time_is_a_policy_failure_not_a_crash(keypair, bad):
    _, ring, kid = keypair
    with pytest.raises(K.KeyringError) as e:
        ring.check_policy(kid, bad)
    assert e.value.code == "no_signing_time"


def test_checkpoint_verification_refuses_unused_flags_and_needs_keys(workdir):
    w = workdir
    log = w / "log.jsonl"
    make_log(log, 3)
    keys = w / "keys.json"
    assert run("key", "generate", "--out", w / "k.pem", "--keyring", keys, "--purpose", "demo")[0] == 0
    assert run("checkpoint", "sign", log, "--key", w / "k.pem", "--out", w / "cp.json")[0] == 0
    assert run("log", "verify", log, "--checkpoint", w / "cp.json", "--keys", keys)[0] == 0
    code, _, err = run("log", "verify", log, "--checkpoint", w / "cp.json", "--keys", keys, "--expect-length", "99")
    assert code == 2 and "cannot be combined" in err
    code, _, err = run("log", "verify", log, "--checkpoint", w / "cp.json")
    assert code == 2 and "--keys" in err


def test_a_key_cannot_be_retired_twice(workdir):
    w = workdir
    keys = w / "keys.json"
    assert run("key", "generate", "--out", w / "k.pem", "--keyring", keys, "--purpose", "demo")[0] == 0
    kid = list(K.KeyRing.load(keys).keys)[0]
    assert run("key", "retire", keys, kid)[0] == 0
    first = K.KeyRing.load(keys).get(kid).retired_at
    code, _, err = run("key", "retire", keys, kid)
    assert code == 2 and "already retired" in err
    assert K.KeyRing.load(keys).get(kid).retired_at == first


@pytest.mark.skipif(not NODE, reason="node not installed")
def test_node_result_needs_a_release_manifest_unless_told_otherwise(keypair, release, tmp_path):
    from conftest import public_result
    from exo_integrity import publish
    priv, ring, kid = keypair
    manifest, model_sha = release
    raw = json.dumps(public_result(model_sha)).encode()
    env = publish.sign_result(raw, None, priv, manifest, now="2026-12-11T10:00:00Z")
    (tmp_path / "e.json").write_text(json.dumps(env))
    ring.save(tmp_path / "keys.json")
    base = [NODE, str(VERIFY), "result", str(tmp_path / "e.json"), "--keys", str(tmp_path / "keys.json")]
    r = subprocess.run(base, capture_output=True, text=True)
    assert r.returncode == 1 and "no_release" in r.stdout + r.stderr
    assert subprocess.run(base + ["--no-release-required"], capture_output=True, text=True).returncode == 0


@pytest.mark.skipif(not NODE, reason="node not installed")
def test_node_verifier_runs_from_a_directory_with_a_space_in_its_name(tmp_path):
    # Found on Windows: the "run as a program" check compared the module URL (percent-encoded, with a drive letter on Windows)
    # with `file://` + argv[1]; in a directory such as "DIPLOMA PROJECT" they differed, the program did nothing and exited 0.
    d = tmp_path / "with space"
    d.mkdir()
    shutil.copy(VERIFY, d / "verify.mjs")
    good, bad = d / "good.jsonl", d / "bad.jsonl"
    good.write_bytes(sealed_line())
    bad.write_bytes(sealed_line(type="note\n"))

    def run_in_place(*args):
        return subprocess.run([NODE, str(d / "verify.mjs"), *map(str, args)], capture_output=True, text=True)

    assert run_in_place("chain", good).returncode == 0 and "OK" in run_in_place("chain", good).stdout
    r = run_in_place("chain", bad)
    assert r.returncode == 1 and r.stdout.startswith("FAIL")
    assert run_in_place().returncode == 2  # no command: usage error, never a silent success
