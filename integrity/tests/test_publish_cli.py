import base64
import io
import json
import shutil
import subprocess
import threading
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from conftest import REPO, public_result
from exo_integrity import chain, dsse, publish
from exo_integrity import cli
from exo_integrity import keys as K
from exo_integrity import manifest as M

NODE = shutil.which("node")
VERIFY_MJS = REPO / "integrity" / "verify" / "verify.mjs"


def raw_of(result: dict) -> bytes:
    return json.dumps(result).encode()


# ---- publishing -----------------------------------------------------------------------------------------------------------

def test_publish_and_verify(keypair, release, tmp_path):
    priv, ring, kid = keypair
    rel, model_sha = release
    log = tmp_path / "log.jsonl"
    env = publish.sign_result(raw_of(public_result(model_sha)), "https://x/y", priv, rel, now="2026-06-01T00:00:00Z", log_path=log)
    v = publish.verify_result(env, ring, release=rel)
    assert v.ok, v.findings
    assert v.payload["release"]["modelPath"].endswith("models/m.npz") and v.payload["source"]["url"] == "https://x/y"
    assert any("DEMO key" in m for lvl, m in v.findings if lvl == "note")
    entry = chain.entries(log)[0]  # the publication is recorded in the experiment log
    assert entry["type"] == "result_published" and entry["data"]["keyid"] == kid
    assert entry["data"]["publicIdentifier"] == "exo.test.result-0001"


def test_only_released_models_are_signed(keypair, release):
    priv, ring, _ = keypair
    rel, _ = release
    raw = raw_of(public_result("ab" * 32))
    with pytest.raises(publish.PublishError, match="not a released model"):
        publish.sign_result(raw, None, priv, rel)
    with pytest.raises(publish.PublishError, match="not a released model"):
        publish.sign_result(raw, None, priv, None)
    env = publish.sign_result(raw, None, priv, rel, allow_unknown_model=True, now="2026-06-01T00:00:00Z")
    v = publish.verify_result(env, ring, release=rel)
    assert not v.ok and any("not in the release manifest" in m for _, m in v.findings)  # the verifier insists as well


def test_a_non_model_file_hash_does_not_count_as_a_model(keypair, release):
    priv, ring, _ = keypair
    rel, _ = release
    doc_sha = [f["sha256"] for f in rel["files"] if f["path"] == "doc.txt"][0]
    with pytest.raises(publish.PublishError):
        publish.sign_result(raw_of(public_result(doc_sha)), None, priv, rel)


@pytest.mark.parametrize("mutate,msg", [
    (lambda r: r.update(visibility="private"), "only public"),
    (lambda r: r.pop("publicIdentifier"), "only public"),
    (lambda r: r.pop("provenance"), "provenance"),
    (lambda r: r["provenance"].update(spectrumSha256="zz"), "provenance"),
    (lambda r: r.update(parameters=[]), "parameters"),
])
def test_unfit_results_are_refused(keypair, release, mutate, msg):
    priv, _, _ = keypair
    rel, sha = release
    r = public_result(sha)
    mutate(r)
    with pytest.raises(publish.PublishError, match=msg):
        publish.sign_result(raw_of(r), None, priv, rel)
    for raw in (b"not json", b"\xff", b"[]"):
        with pytest.raises(publish.PublishError):
            publish.sign_result(raw, None, priv, rel)


def test_verifier_rejects_edited_content_and_wrong_policy(keypair, release, tmp_path):
    priv, ring, kid = keypair
    rel, sha = release
    env = publish.sign_result(raw_of(public_result(sha)), None, priv, rel, now="2026-06-01T00:00:00Z")
    forged = json.loads(json.dumps(env))
    payload = json.loads(base64.b64decode(forged["payload"]))
    payload["result"]["parameters"][0]["median"] = 12345  # someone edits a published value
    forged["payload"] = base64.b64encode(json.dumps(payload).encode()).decode()
    v = publish.verify_result(forged, ring, release=rel)
    assert not v.ok and "bad_signature" in v.findings[0][1]
    assert not publish.verify_result(env, ring, release=rel, require_purpose="production").ok  # demo key refused
    assert not publish.verify_result(env, ring).ok  # a release manifest is required unless waived
    assert publish.verify_result(env, ring, require_release=False).ok
    ring.get(kid).status, ring.get(kid).revoked_at = "revoked", "2026-07-01T00:00:00Z"
    assert not publish.verify_result(env, ring, release=rel).ok


def test_verifier_checks_the_input_spectrum(keypair, release, tmp_path):
    priv, ring, _ = keypair
    rel, sha = release
    spectrum = tmp_path / "s.csv"
    spectrum.write_text("wavelength,depth\n1.0,0.01\n")
    r = public_result(sha)
    r["provenance"]["spectrumSha256"] = publish.sha256_file(spectrum)
    env = publish.sign_result(raw_of(r), None, priv, rel, now="2026-06-01T00:00:00Z")
    assert publish.verify_result(env, ring, release=rel, spectrum_path=spectrum).ok
    spectrum.write_text("wavelength,depth\n1.0,0.02\n")
    assert not publish.verify_result(env, ring, release=rel, spectrum_path=spectrum).ok


def test_payload_with_wrong_schema_or_other_type_is_refused(keypair, release):
    priv, ring, _ = keypair
    rel, sha = release
    other = dsse.sign(dsse.PAYLOAD_RESULT, json.dumps({"schema": "x", "signedAt": "2026-06-01T00:00:00Z", "result": {}}).encode(), priv)
    assert not publish.verify_result(other, ring, release=rel).ok
    wrong_type = dsse.sign(dsse.PAYLOAD_CHECKPOINT, b"{}", priv)
    assert not publish.verify_result(wrong_type, ring, release=rel).ok


# ---- fetching ----------------------------------------------------------------------------------------------------------------

class _Handler(BaseHTTPRequestHandler):
    body = b"{}"

    def do_GET(self):
        if self.path.endswith("redirect.id"):
            self.send_response(302)
            self.send_header("location", "http://127.0.0.1:1/x")
            self.end_headers()
        elif self.path.endswith("missing.id"):
            self.send_error(404)
        else:
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(type(self).body)

    def log_message(self, *a):
        pass


@pytest.fixture()
def server():
    srv = HTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}", _Handler
    srv.shutdown()


def test_fetch_public_result(server):
    base, handler = server
    handler.body = b'{"a":1}'
    raw, url = publish.fetch_public_result(base, "exo.test.result-0001")
    assert raw == b'{"a":1}' and url.endswith("/api/registry/public/results/exo.test.result-0001")
    for bad_id in ("A", "../x", "x" * 70, "exo test"):
        with pytest.raises(publish.PublishError):
            publish.fetch_public_result(base, bad_id)
    with pytest.raises(publish.PublishError):
        publish.fetch_public_result(base, "missing.id" if False else "exo.missing.id")
    with pytest.raises(publish.PublishError):
        publish.fetch_public_result(base, "exo.redirect.id")  # redirects are not followed
    handler.body = b"x" * (publish.MAX_RESULT_BYTES + 5)
    with pytest.raises(publish.PublishError, match="larger"):
        publish.fetch_public_result(base, "exo.test.result-0001")
    for api in ("http://example.org", "ftp://x", "file:///etc/passwd", "nonsense"):
        with pytest.raises(publish.PublishError):
            publish.fetch_public_result(api, "exo.test.result-0001")


# ---- command line, end to end -----------------------------------------------------------------------------------------------

def run(*argv, env=None):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = cli.main([str(a) for a in argv])
    return code, out.getvalue(), err.getvalue()


@pytest.fixture()
def workdir(tmp_path, monkeypatch):
    monkeypatch.setenv("EXO_KEY_PASSPHRASE", "workflow passphrase")
    root = tmp_path / "work"
    (root / "services" / "inference" / "models").mkdir(parents=True)
    (root / "services" / "inference" / "models" / "m.npz").write_bytes(b"weights" * 50)
    (root / "data.txt").write_text("data")
    return root


def test_full_workflow(workdir, tmp_path):
    w = workdir
    keys, pem = w / "keys.json", w / "k.pem"
    code, out, _ = run("key", "generate", "--out", pem, "--keyring", keys, "--purpose", "demo")
    assert code == 0 and "encrypted" in out
    assert run("key", "list", keys)[0] == 0
    # manifest of the release, plain and signed
    assert run("manifest", "create", "services", "data.txt", "--root", w, "--out", w / "rel.json")[0] == 0
    assert run("manifest", "verify", w / "rel.json", "--root", w)[0] == 0
    assert run("manifest", "sign", w / "rel.json", "--key", pem, "--out", w / "rel.dsse.json")[0] == 0
    assert run("manifest", "verify-signed", w / "rel.dsse.json", "--keys", keys, "--root", w, "--manifest", w / "rel.json")[0] == 0
    assert run("manifest", "verify-signed", w / "rel.dsse.json", "--keys", keys, "--root", w, "--require-purpose", "production")[0] == 1
    (w / "data.txt").write_text("tampered")
    code, out, _ = run("manifest", "verify", w / "rel.json", "--root", w)
    assert code == 1 and "SIZE_MISMATCH" in out or "HASH_MISMATCH" in out
    assert run("manifest", "verify-signed", w / "rel.dsse.json", "--keys", keys, "--root", w)[0] == 1
    (w / "data.txt").write_text("data")
    # a result: sign, verify, tamper
    model_sha = [f["sha256"] for f in M.load(w / "rel.json")["files"] if f["path"].endswith("m.npz")][0]
    (w / "res.json").write_bytes(raw_of(public_result(model_sha)))
    assert run("result", "publish", "--from-file", w / "res.json", "--key", pem, "--out", w / "res.dsse.json",
               "--release", w / "rel.json", "--log", w / "log.jsonl")[0] == 0
    code, out, _ = run("result", "verify", w / "res.dsse.json", "--keys", keys, "--release", w / "rel.json")
    assert code == 0 and "VERIFIED" in out
    env = json.loads((w / "res.dsse.json").read_text())
    env["payload"] = base64.b64encode(base64.b64decode(env["payload"]).replace(b"public", b"publiC")).decode()
    (w / "bad.dsse.json").write_text(json.dumps(env))
    code, out, _ = run("result", "verify", w / "bad.dsse.json", "--keys", keys, "--release", w / "rel.json")
    assert code == 1 and "NOT VERIFIED" in out
    # the log: append, verify, checkpoint, truncation
    assert run("log", "append", w / "log.jsonl", "--type", "note", "--data", '{"text":"unicode é"}')[0] == 0
    (w / "d.json").write_text('{"k":1}')
    assert run("log", "append", w / "log.jsonl", "--type", "note", "--data", f"@{w / 'd.json'}")[0] == 0
    assert run("log", "verify", w / "log.jsonl")[0] == 0
    assert run("log", "show", w / "log.jsonl", "--last", "2")[0] == 0
    assert run("checkpoint", "sign", w / "log.jsonl", "--key", pem, "--out", w / "cp.json")[0] == 0
    assert run("log", "verify", w / "log.jsonl", "--checkpoint", w / "cp.json", "--keys", keys)[0] == 0
    lines = (w / "log.jsonl").read_bytes().splitlines(keepends=True)
    (w / "log.jsonl").write_bytes(b"".join(lines[:-1]))  # drop the last entry
    assert run("log", "verify", w / "log.jsonl")[0] == 0  # alone: not visible
    code, out, _ = run("log", "verify", w / "log.jsonl", "--checkpoint", w / "cp.json", "--keys", keys)
    assert code == 1 and "truncated" in out
    # the node verifier agrees on all of it
    if NODE:
        (w / "log.jsonl").write_bytes(b"".join(lines))
        for argv in (["result", w / "res.dsse.json", "--keys", keys, "--release", w / "rel.json"],
                     ["manifest", w / "rel.json", "--root", w], ["chain", w / "log.jsonl"],
                     ["checkpoint", w / "cp.json", w / "log.jsonl", "--keys", keys]):
            r = subprocess.run([NODE, str(VERIFY_MJS)] + [str(a) for a in argv], capture_output=True, text=True)
            assert r.returncode == 0, r.stdout + r.stderr
        r = subprocess.run([NODE, str(VERIFY_MJS), "result", str(w / "bad.dsse.json"), "--keys", str(keys)], capture_output=True, text=True)
        assert r.returncode == 1 and "bad_signature" in r.stdout


def test_key_lifecycle_commands(workdir):
    w = workdir
    keys = w / "keys.json"
    assert run("key", "generate", "--out", w / "k1.pem", "--keyring", keys, "--purpose", "production")[0] == 0
    kid = list(K.KeyRing.load(keys).keys)[0]
    assert run("key", "retire", keys, kid)[0] == 0
    assert K.KeyRing.load(keys).get(kid).status == "retired"
    assert run("key", "revoke", keys, kid, "--reason", "laptop lost")[0] == 0
    assert K.KeyRing.load(keys).get(kid).revocation_reason == "laptop lost"
    code, _, err = run("key", "revoke", keys, kid, "--reason", "again")
    assert code == 2 and "stays revoked" in err
    assert run("key", "list", keys)[0] == 0
    assert run("key", "revoke", keys, "f" * 64, "--reason", "x")[0] == 2
    assert run("key", "generate", "--out", w / "k1.pem", "--keyring", keys, "--purpose", "demo")[0] == 2  # never overwrites


def test_passphrase_handling(workdir, monkeypatch):
    w = workdir
    monkeypatch.delenv("EXO_KEY_PASSPHRASE")
    code, _, err = run("key", "generate", "--out", w / "k.pem", "--keyring", w / "keys.json", "--purpose", "demo")
    assert code == 2 and "--no-passphrase" in err  # no passphrase and no terminal: refuses instead of writing a plain key
    assert run("key", "generate", "--out", w / "k.pem", "--keyring", w / "keys.json", "--purpose", "demo", "--no-passphrase")[0] == 0
    monkeypatch.setattr(cli.sys.stdin, "isatty", lambda: True)
    answers = iter(["typed pw", "typed pw"])
    monkeypatch.setattr(cli.getpass, "getpass", lambda prompt="": next(answers))
    assert run("key", "generate", "--out", w / "k2.pem", "--keyring", w / "keys.json", "--purpose", "demo")[0] == 0
    answers = iter(["a", "b"])
    assert run("key", "generate", "--out", w / "k3.pem", "--keyring", w / "keys.json", "--purpose", "demo")[0] == 2  # mismatch


def test_cli_usage_errors(workdir):
    w = workdir
    assert run("hash", w / "data.txt")[0] == 0
    assert run("hash", w / "nope")[0] == 2
    assert run("manifest", "verify", w / "nope.json")[0] == 2
    assert run("log", "append", w / "l", "--type", "note", "--data", "not json")[0] == 2
    assert run("log", "append", w / "l", "--type", "note", "--data", '{"f":1.5}')[0] == 2
    assert run("result", "publish", "--key", w / "k", "--out", w / "o")[0] == 2
    assert run("result", "verify", w / "nope.json", "--keys", w / "nokeys.json")[0] == 2
