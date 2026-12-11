import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from exo_integrity import keys as K  # noqa: E402
from exo_integrity import manifest as M  # noqa: E402

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
PUBLIC_RESULT_EXAMPLE = REPO / "docs" / "api" / "examples" / "captured" / "getPublicResult.json"


@pytest.fixture()
def keypair(tmp_path):
    """(private key, key ring, kid) of a throw-away demo key; the private file is created with the real routine."""
    pem = tmp_path / "k.pem"
    info = K.generate_keypair(pem, None, "demo", now="2026-01-01T00:00:00Z")  # unencrypted: the passphrase KDF is slow by design and has its own tests
    ring = K.KeyRing([info])
    return K.load_private_key(pem, None), ring, info.kid


@pytest.fixture()
def release(tmp_path):
    """A release manifest with one model file; returns (manifest dict, model sha256)."""
    root = tmp_path / "rel"
    (root / "services" / "inference" / "models").mkdir(parents=True)
    model = root / "services" / "inference" / "models" / "m.npz"
    model.write_bytes(b"model-bytes" * 100)
    (root / "doc.txt").write_text("hello")
    m = M.build(root, ["services", "doc.txt"])
    return m, [f["sha256"] for f in m["files"] if f["path"].endswith("m.npz")][0]


def public_result(model_sha: str, public_id: str = "exo.test.result-0001") -> dict:
    """The public result of the API example, with the model hash replaced."""
    doc = json.loads(PUBLIC_RESULT_EXAMPLE.read_text())
    body = [c for c in doc if c["name"] == "ok"][0]["response"]["body"]
    body["provenance"]["modelArtifactSha256"] = model_sha
    body["publicIdentifier"] = public_id
    return body


def flip_bit(data: bytes, bit: int) -> bytes:
    b = bytearray(data)
    b[bit // 8] ^= 1 << (bit % 8)
    return bytes(b)
