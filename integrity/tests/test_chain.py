import json
import subprocess
import sys
from pathlib import Path

import pytest

from exo_integrity import chain as C
from exo_integrity.hashing import canonical_json, sha256_bytes

N = 12


def make_log(path, n=N):
    for i in range(n):
        C.append(path, "artifact_registered", {"path": f"file{i}.bin", "sha256": sha256_bytes(str(i).encode()), "n": i},
                 now=f"2026-12-11T10:{i:02d}:00Z", durable=False)
    return path.read_bytes()


def lines_of(content: bytes):
    return content[:-1].split(b"\n")


def join(lines):
    return b"\n".join(lines) + b"\n"


def reseal(entry: dict) -> bytes:
    """What an attacker with the source code can do: recompute the hash of an edited entry."""
    body = {k: v for k, v in entry.items() if k != "hash"}
    return canonical_json(dict(body, hash=C.entry_hash(body)))


def codes(res):
    return {p.code for p in res.problems}


def test_genesis_and_links(tmp_path):
    content = make_log(tmp_path / "log.jsonl")
    res = C.verify_bytes(content)
    assert res.ok and res.length == N
    es = [json.loads(x) for x in lines_of(content)]
    assert es[0]["prev"] == "0" * 64 and es[0]["seq"] == 0
    assert all(es[i]["prev"] == es[i - 1]["hash"] for i in range(1, N))
    assert res.head == es[-1]["hash"]
    assert C.entries(tmp_path / "log.jsonl")[3]["data"]["n"] == 3


def test_empty_log_is_valid():
    res = C.verify_bytes(b"")
    assert res.ok and res.length == 0 and res.head == "0" * 64


@pytest.mark.parametrize("i", range(N))
def test_changed_data_is_detected_at_the_entry(tmp_path, i):
    ls = lines_of(make_log(tmp_path / "l"))
    e = json.loads(ls[i])
    e["data"]["n"] = 999
    ls[i] = canonical_json(e)
    res = C.verify_bytes(join(ls))
    assert not res.ok and ("bad_hash", i) in {(p.code, p.index) for p in res.problems}


@pytest.mark.parametrize("i", range(N - 1))
def test_changed_and_resealed_entry_breaks_the_next_link(tmp_path, i):
    ls = lines_of(make_log(tmp_path / "l"))
    e = json.loads(ls[i])
    e["data"]["n"] = 999
    ls[i] = reseal(e)
    res = C.verify_bytes(join(ls))
    assert ("broken_link", i + 1) in {(p.code, p.index) for p in res.problems}


@pytest.mark.parametrize("i", range(N))
def test_deleted_entry_is_detected(tmp_path, i):
    ls = lines_of(make_log(tmp_path / "l"))
    del ls[i]
    res = C.verify_bytes(join(ls))
    if i == N - 1:
        assert res.ok  # removing the LAST entry is invisible to the chain alone (see the anchor tests)
    else:
        assert not res.ok


@pytest.mark.parametrize("i", range(N - 1))
def test_swapped_entries_are_detected(tmp_path, i):
    ls = lines_of(make_log(tmp_path / "l"))
    ls[i], ls[i + 1] = ls[i + 1], ls[i]
    assert not C.verify_bytes(join(ls)).ok


def test_inserted_and_duplicated_entries_are_detected(tmp_path):
    ls = lines_of(make_log(tmp_path / "l"))
    assert not C.verify_bytes(join(ls[:5] + [ls[4]] + ls[5:])).ok
    forged = {"seq": 5, "time": "2026-12-11T10:04:30Z", "type": "x", "data": {}, "prev": json.loads(ls[4])["hash"]}
    forged_line = canonical_json(dict(forged, hash=C.entry_hash(forged)))
    assert not C.verify_bytes(join(ls[:5] + [forged_line] + ls[5:])).ok  # later seq numbers and links no longer fit


def test_tail_truncation_needs_an_anchor(tmp_path):
    content = make_log(tmp_path / "l")
    head = C.verify_bytes(content).head
    short = join(lines_of(content)[:8])
    assert C.verify_bytes(short).ok  # the chain alone cannot see it ...
    res = C.verify_bytes(short, expect_head=head, expect_min_length=N)  # ... an anchor from outside can
    assert "truncated" in codes(res)
    assert "anchor_mismatch" in codes(C.verify_bytes(short, expect_head=head))


def test_full_rewrite_with_recomputed_hashes_needs_an_anchor(tmp_path):
    content = make_log(tmp_path / "l")
    anchor = C.verify_bytes(content)
    ls = lines_of(content)
    prev = "0" * 64
    for i, raw in enumerate(ls):  # the attacker changes entry 3 and recomputes every later hash
        e = json.loads(raw)
        if i == 3:
            e["data"]["n"] = 999
        e["prev"] = prev
        body = {k: v for k, v in e.items() if k != "hash"}
        e["hash"] = C.entry_hash(body)
        prev = e["hash"]
        ls[i] = canonical_json(e)
    forged = join(ls)
    assert C.verify_bytes(forged).ok  # internally consistent
    assert "anchor_mismatch" in codes(C.verify_bytes(forged, expect_head=anchor.head))
    assert "anchor_mismatch" in codes(C.verify_bytes(forged, expect_head=anchor.head, expect_min_length=N))


def test_anchor_inside_a_longer_log_still_matches(tmp_path):
    p = tmp_path / "l"
    content = make_log(p, 6)
    anchor = C.verify_bytes(content)
    C.append(p, "note", {}, now="2026-12-11T11:00:00Z", durable=False)
    assert C.verify_file(p, expect_head=anchor.head, expect_min_length=6).ok


def test_bad_anchor_value(tmp_path):
    content = make_log(tmp_path / "l", 3)
    assert "bad_anchor" in codes(C.verify_bytes(content, expect_head="xyz", expect_min_length=3))


@pytest.mark.parametrize("edit,code", [
    (lambda ls: ls.__setitem__(2, ls[2].replace(b"{", b"{ ", 1)), "not_canonical"),
    (lambda ls: ls.__setitem__(2, b" " + ls[2]), "not_canonical"),
    (lambda ls: ls.__setitem__(2, b"not json"), "not_json"),
    (lambda ls: ls.__setitem__(2, b"\xff\xfe"), "not_json"),
    (lambda ls: ls.__setitem__(2, b"[]"), "bad_fields"),
    (lambda ls: ls.__setitem__(2, json.dumps({**json.loads(ls[2]), "extra": 1}, sort_keys=True, separators=(",", ":")).encode()), "bad_fields"),
    (lambda ls: ls.__setitem__(2, b"x" * (C.MAX_LINE_BYTES + 1)), "line_too_long"),
    (lambda ls: ls.insert(2, b""), "empty_line"),
])
def test_malformed_lines(tmp_path, edit, code):
    ls = lines_of(make_log(tmp_path / "l", 5))
    edit(ls)
    assert code in codes(C.verify_bytes(join(ls)))


def test_file_level_malformations(tmp_path):
    content = make_log(tmp_path / "l", 4)
    assert "no_final_newline" in codes(C.verify_bytes(content[:-1]))
    assert not C.verify_bytes(content.replace(b"\n", b"\r\n")).ok


def field_edit(i, field, value):
    def edit(ls):
        e = json.loads(ls[i])
        e[field] = value
        ls[i] = canonical_json(e)
    return edit


@pytest.mark.parametrize("field,value,code", [
    ("seq", 7, "bad_seq"), ("seq", True, "bad_seq"), ("type", "Bad Type", "bad_type"), ("data", [], "bad_data"),
    ("time", "yesterday", "bad_time"), ("time", "2026-13-40T99:99:99Z", "bad_time"), ("prev", "zz", "bad_hash_format"),
    ("hash", "ab" * 32, "bad_hash"), ("time", "2026-12-11T09:00:00Z", "time_goes_back"),
])
def test_field_level_problems(tmp_path, field, value, code):
    ls = lines_of(make_log(tmp_path / "l", 5))
    field_edit(3, field, value)(ls)
    assert code in codes(C.verify_bytes(join(ls)))


def test_float_in_a_line_is_not_canonical(tmp_path):
    ls = lines_of(make_log(tmp_path / "l", 3))
    ls[1] = ls[1].replace(b'"n":1', b'"n":1.5')
    assert "not_canonical" in codes(C.verify_bytes(join(ls)))


# ---- append -------------------------------------------------------------------------------------------------------------

def test_append_rejects_bad_input(tmp_path):
    p = tmp_path / "l"
    with pytest.raises(C.ChainError):
        C.append(p, "Bad-Type", {})
    with pytest.raises(C.ChainError):
        C.append(p, "ok", [])  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        C.append(p, "ok", {"x": 1.5})
    C.append(p, "ok", {}, now="2026-12-11T10:00:00Z")
    with pytest.raises(C.ChainError, match="earlier"):
        C.append(p, "ok", {}, now="2026-12-11T09:00:00Z")
    with pytest.raises(C.ChainError, match="larger"):
        C.append(p, "ok", {"big": "x" * C.MAX_LINE_BYTES}, now="2026-12-11T10:00:01Z")


def test_append_refuses_a_damaged_log(tmp_path):
    p = tmp_path / "l"
    make_log(p, 3)
    p.write_bytes(p.read_bytes().replace(b'"n":2', b'"n":9'))
    with pytest.raises(C.ChainError, match="damaged"):
        C.append(p, "ok", {})
    p.write_bytes(p.read_bytes()[:-1])
    with pytest.raises(C.ChainError, match="newline"):
        C.append(p, "ok", {})
    p.write_bytes(b"{not json}\n")
    with pytest.raises(C.ChainError):
        C.append(p, "ok", {})


def test_utc_now_has_the_log_format():
    assert C._parse_time(C.utc_now())


_WORKER = (
    "import sys; from pathlib import Path; from exo_integrity import chain as C\n"
    "k = int(sys.argv[2])\n"
    "for j in range(15): C.append(Path(sys.argv[1]), 'worker', {'k': k, 'j': j}, durable=False)\n"
)


def test_concurrent_appenders_do_not_fork_the_chain(tmp_path):
    p = tmp_path / "l"
    here = Path(__file__).resolve().parents[1]
    procs = [subprocess.Popen([sys.executable, "-c", _WORKER, str(p), str(k)], cwd=here, stderr=subprocess.PIPE) for k in range(4)]
    errors = [pr.communicate()[1] for pr in procs]
    assert [pr.returncode for pr in procs] == [0] * 4, errors
    res = C.verify_file(p)
    assert res.ok and res.length == 60


def test_fallback_lock_without_fcntl(tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "fcntl", None)  # `import fcntl` now raises ImportError (as on Windows)
    p = tmp_path / "l"
    C.append(p, "a", {}, durable=False)
    C.append(p, "b", {}, durable=False)
    assert C.verify_file(p).ok and not (tmp_path / "l.lock").exists()
    (tmp_path / "l.lock").write_text("held")
    monkeypatch.setattr(C, "_time", type("T", (), {"monotonic": iter([0, 100]).__next__, "sleep": staticmethod(lambda s: None)}))
    with pytest.raises(C.ChainError, match="held"):
        C.append(p, "c", {}, durable=False)
