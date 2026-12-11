"""scripts/check-append-only.sh against a throw-away git repository: growth is accepted, a rewrite is refused."""
import shutil
import subprocess

import pytest

from conftest import REPO
from exo_integrity import chain

SCRIPT = REPO / "integrity" / "scripts" / "check-append-only.sh"


def _working_bash():
    """A bash that runs: on Windows, `bash` on PATH can be the WSL launcher without an installed distribution, so each candidate is tried."""
    candidates = [shutil.which("bash"), r"C:\Program Files\Git\bin\bash.exe", r"C:\Program Files\Git\usr\bin\bash.exe"]
    for c in candidates:
        if c and shutil.which(c):
            try:
                if subprocess.run([c, "-c", "exit 0"], capture_output=True, timeout=30).returncode == 0:
                    return c
            except (OSError, subprocess.SubprocessError):
                pass
    return None


BASH = _working_bash()
pytestmark = pytest.mark.skipif(not shutil.which("git") or BASH is None, reason="needs git and a working bash")


def git(cwd, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.org", *args], cwd=cwd, check=True, capture_output=True)


@pytest.fixture()
def repo(tmp_path):
    root = tmp_path / "r"
    (root / "integrity" / "scripts").mkdir(parents=True)
    (root / "integrity" / "log").mkdir()
    shutil.copy(SCRIPT, root / "integrity" / "scripts" / SCRIPT.name)
    git(root, "init", "-q", "-b", "main")
    return root


def test_script_runs_from_a_copy_inside_the_repo(repo):
    log = repo / "integrity" / "log" / "experiment-log.jsonl"
    for i in range(3):
        chain.append(log, "note", {"i": i}, now=f"2026-12-11T10:0{i}:00Z", durable=False)
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "base")
    base = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, capture_output=True, text=True).stdout.strip()
    sh = repo / "integrity" / "scripts" / SCRIPT.name
    def run():
        p = subprocess.run([BASH, str(sh), base], cwd=repo, capture_output=True, text=True)
        return p.returncode, p.stdout + p.stderr

    assert run()[0] == 0  # unchanged
    chain.append(log, "note", {"i": 3}, now="2026-12-11T10:09:00Z", durable=False)
    assert run()[0] == 0  # grown

    # a rewrite that recomputes every hash: the chain verifies on its own, the append-only rule refuses it
    entries = chain.entries(log)
    entries[1]["data"]["i"] = 99
    prev = "0" * 64
    out = b""
    for e in entries:
        e["prev"] = prev
        e.pop("hash")
        e["hash"] = chain.entry_hash(e)
        prev = e["hash"]
        out += chain.canonical_json(e) + b"\n"
    log.write_bytes(out)
    assert chain.verify_bytes(out).ok
    code, text = run()
    assert code == 1 and "not an extension" in text

    log.write_bytes(b"".join(log.read_bytes().splitlines(keepends=True)[:2]))  # truncated
    assert run()[0] == 1
    log.unlink()
    assert run()[0] == 1
    assert subprocess.run([BASH, str(sh), "no-such-ref"], cwd=repo, capture_output=True).returncode == 2


def test_new_file_at_base_is_accepted(repo):
    (repo / "x").write_text("x")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "base")
    p = subprocess.run([BASH, str(repo / "integrity/scripts" / SCRIPT.name), "HEAD"], cwd=repo, capture_output=True, text=True)
    assert p.returncode == 0 and "new file" in p.stdout
