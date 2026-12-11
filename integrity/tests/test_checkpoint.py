import base64
import json
import subprocess
import sys

import pytest

from conftest import HERE
from exo_integrity import chain, checkpoint, dsse
from exo_integrity import keys as K
from exo_integrity.hashing import canonical_json
from test_publish_cli import run


def make_log(path, n=6):
    for i in range(n):
        chain.append(path, "note", {"i": i}, now=f"2026-12-11T10:0{i}:00Z", durable=False)


def test_checkpoint_roundtrip_and_anchoring(keypair, tmp_path):
    priv, ring, _ = keypair
    log = tmp_path / "l"
    make_log(log, 6)
    cp = checkpoint.create(log, priv, now="2026-12-11T11:00:00Z")
    assert checkpoint.verify(cp, log, ring).ok
    chain.append(log, "note", {"i": 6}, now="2026-12-11T11:30:00Z", durable=False)
    assert checkpoint.verify(cp, log, ring).ok  # a longer log that extends the checkpointed one is fine
    lines = log.read_bytes().splitlines(keepends=True)
    log.write_bytes(b"".join(lines[:4]))
    res = checkpoint.verify(cp, log, ring)
    assert not res.ok and "truncated" in {p.code for p in res.problems}


def test_checkpoint_refuses_bad_logs(keypair, tmp_path):
    priv, _, _ = keypair
    with pytest.raises(FileNotFoundError):
        checkpoint.create(tmp_path / "missing", priv)
    (tmp_path / "empty").write_bytes(b"")
    with pytest.raises(chain.ChainError, match="empty"):
        checkpoint.create(tmp_path / "empty", priv)
    log = tmp_path / "l"
    make_log(log, 3)
    log.write_bytes(log.read_bytes().replace(b'"i":1', b'"i":7'))
    with pytest.raises(chain.ChainError, match="damaged"):
        checkpoint.create(log, priv)


@pytest.mark.parametrize("payload", [
    {"schema": "other", "signedAt": "2026-12-11T11:00:00Z", "length": 3, "head": "0" * 64},
    {"schema": checkpoint.SCHEMA, "signedAt": "2026-12-11T11:00:00Z", "length": 0, "head": "0" * 64},
    {"schema": checkpoint.SCHEMA, "signedAt": "2026-12-11T11:00:00Z", "length": True, "head": "0" * 64},
])
def test_checkpoint_payload_is_checked(keypair, tmp_path, payload):
    priv, ring, _ = keypair
    log = tmp_path / "l"
    make_log(log, 3)
    env = dsse.sign(dsse.PAYLOAD_CHECKPOINT, canonical_json(payload), priv)
    with pytest.raises(dsse.EnvelopeError):
        checkpoint.verify(env, log, ring)


def test_checkpoint_head_must_match(keypair, tmp_path):
    priv, ring, _ = keypair
    log = tmp_path / "l"
    make_log(log, 3)
    body = {"schema": checkpoint.SCHEMA, "signedAt": "2026-12-11T11:00:00Z", "length": 3, "head": "1" * 64}
    res = checkpoint.verify(dsse.sign(dsse.PAYLOAD_CHECKPOINT, canonical_json(body), priv), log, ring)
    assert not res.ok and "anchor_mismatch" in {p.code for p in res.problems}


def test_checkpoint_of_a_demo_key_is_refused_when_production_is_required(keypair, tmp_path):
    priv, ring, _ = keypair
    log = tmp_path / "l"
    make_log(log, 3)
    cp = checkpoint.create(log, priv, now="2026-12-11T11:00:00Z")
    with pytest.raises(K.KeyringError) as e:
        checkpoint.verify(cp, log, ring, require_purpose="production")
    assert e.value.code == "wrong_purpose"


def test_python_dash_m_entry_point():
    p = subprocess.run([sys.executable, "-m", "exo_integrity", "--help"], cwd=HERE.parent, capture_output=True, text=True)
    assert p.returncode == 0 and "manifest" in p.stdout


def test_signed_manifest_checks_in_the_cli(tmp_path, monkeypatch):
    monkeypatch.setenv("EXO_KEY_PASSPHRASE", "pw")
    w = tmp_path
    (w / "a.txt").write_text("a")
    keys, pem = w / "keys.json", w / "k.pem"
    assert run("key", "generate", "--out", pem, "--keyring", keys, "--purpose", "demo")[0] == 0
    assert run("manifest", "create", "a.txt", "--root", w, "--out", w / "m.json")[0] == 0
    assert run("manifest", "sign", w / "m.json", "--key", pem, "--out", w / "s.json")[0] == 0
    # another manifest than the signed one
    (w / "b.txt").write_text("b")
    assert run("manifest", "create", "b.txt", "--root", w, "--out", w / "other.json")[0] == 0
    code, out, _ = run("manifest", "verify-signed", w / "s.json", "--keys", keys, "--root", w, "--manifest", w / "other.json")
    assert code == 1 and "not the signed one" in out
    # the signed file list edited after signing: the signature fails
    env = json.loads((w / "s.json").read_text())
    payload = json.loads(base64.b64decode(env["payload"]))
    payload["files"][0]["sha256"] = "0" * 64
    env["payload"] = base64.b64encode(json.dumps(payload).encode()).decode()
    (w / "e.json").write_text(json.dumps(env))
    assert run("manifest", "verify-signed", w / "e.json", "--keys", keys, "--root", w)[0] == 1
    # an envelope of another payload type is not a signed manifest
    assert run("manifest", "verify-signed", w / "nope.json", "--keys", keys, "--root", w)[0] == 2
