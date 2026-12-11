import base64
import json
import os
import stat
import sys

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from conftest import flip_bit
from exo_integrity import dsse
from exo_integrity import keys as K

# RFC 8032 section 7.1 (Ed25519 test vectors): secret key, public key, message, signature.
RFC8032 = [
    ("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
     "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
     "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"),
    ("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
     "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
     "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"),
    ("c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
     "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025", "af82",
     "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a"),
    ("833fe62409237b9d62ec77587520911e9a759cec1d19755b7da901b96dca3d42",
     "ec172b93ad5e563bf4932c70e1245034c35467ef2efd4d64ebf819683467e2bf",
     "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
     "dc2a4459e7369633a52b1bf277839a00201009a3efbf3ecb69bea2186c26b58909351fc9ac90b3ecfdfbc7c66431e0303dca179c138ac17ad9bef1177331a704"),
]
L = 2**252 + 27742317777372353535851937790883648493  # group order of Ed25519 (RFC 8032 section 5.1)
TYPE = dsse.PAYLOAD_RESULT
PAYLOAD = b'{"signedAt":"2026-06-01T00:00:00Z","x":1}'


@pytest.mark.parametrize("sk,pk,msg,sig", RFC8032)
def test_rfc8032_known_answers(sk, pk, msg, sig):
    priv = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(sk))
    assert K.raw_public(priv.public_key()).hex() == pk
    assert priv.sign(bytes.fromhex(msg)).hex() == sig  # Ed25519 is deterministic: byte-identical signature
    info = K.PublicKeyInfo(K.kid_of(bytes.fromhex(pk)), K.b64u_encode(bytes.fromhex(pk)), "demo", "active", "2026-01-01T00:00:00Z")
    assert K.verify_signature(info, bytes.fromhex(msg), bytes.fromhex(sig))
    assert not K.verify_signature(info, bytes.fromhex(msg) + b"x", bytes.fromhex(sig))


def test_pae_format():
    # test vector of the DSSE specification (protocol.md, version 1.0.2)
    assert dsse.pae("http://example.com/HelloWorld", b"hello world") == b"DSSEv1 29 http://example.com/HelloWorld 11 hello world"
    assert dsse.pae("a", b"bc") == b"DSSEv1 1 a 2 bc"
    assert dsse.pae("", b"") == b"DSSEv1 0  0 "
    assert dsse.pae("é", b"\x00\xff") == b"DSSEv1 2 \xc3\xa9 2 \x00\xff"  # lengths are byte counts


def test_roundtrip_and_policy(keypair):
    priv, ring, kid = keypair
    env = dsse.sign(TYPE, PAYLOAD, priv)
    assert env["signatures"][0]["keyid"] == kid and set(env) == {"payloadType", "payload", "signatures"}
    v = dsse.verify(env, ring, TYPE)
    assert v.payload == PAYLOAD and v.key.kid == kid and v.ignored_unknown_keys == 0
    v2, obj = dsse.verify_with_policy(dsse.dumps(env), ring, TYPE, lambda o: o["signedAt"])
    assert obj["x"] == 1
    assert json.loads(dsse.dumps(env)) == env


def resign(env, payload=None, payload_type=None):
    out = json.loads(json.dumps(env))
    if payload is not None:
        out["payload"] = base64.b64encode(payload).decode()
    if payload_type is not None:
        out["payloadType"] = payload_type
    return out


def expect(code, env, ring, typ=TYPE):
    with pytest.raises(dsse.EnvelopeError) as e:
        dsse.verify(env, ring, typ)
    assert e.value.code == code


def test_every_payload_bit_flip_is_detected(keypair):
    priv, ring, _ = keypair
    env = dsse.sign(TYPE, PAYLOAD, priv)
    for bit in range(8 * len(PAYLOAD)):
        expect("bad_signature", resign(env, flip_bit(PAYLOAD, bit)), ring)


def test_every_signature_bit_flip_is_detected(keypair):
    priv, ring, _ = keypair
    env = dsse.sign(TYPE, PAYLOAD, priv)
    sig = base64.b64decode(env["signatures"][0]["sig"])
    for bit in range(8 * len(sig)):
        bad = json.loads(json.dumps(env))
        bad["signatures"][0]["sig"] = base64.b64encode(flip_bit(sig, bit)).decode()
        expect("bad_signature", bad, ring)


def test_payload_type_is_part_of_the_signature(keypair):
    priv, ring, _ = keypair
    env = dsse.sign(TYPE, PAYLOAD, priv)
    expect("wrong_payload_type", env, ring, dsse.PAYLOAD_CHECKPOINT)
    # an attacker relabels the same signed bytes as another kind of document: the signature no longer fits
    expect("bad_signature", resign(env, payload_type=dsse.PAYLOAD_CHECKPOINT), ring, dsse.PAYLOAD_CHECKPOINT)


def test_signature_malleability_is_rejected(keypair):
    priv, ring, _ = keypair
    env = dsse.sign(TYPE, PAYLOAD, priv)
    raw = base64.b64decode(env["signatures"][0]["sig"])
    s = int.from_bytes(raw[32:], "little")
    assert s < L
    twin = raw[:32] + (s + L).to_bytes(32, "little")  # same R, S + L: equal modulo L, but not a canonical scalar
    bad = json.loads(json.dumps(env))
    bad["signatures"][0]["sig"] = base64.b64encode(twin).decode()
    expect("bad_signature", bad, ring)


def test_wrong_and_unknown_keys(keypair, tmp_path):
    priv, ring, kid = keypair
    other_pem = tmp_path / "o.pem"
    other_info = K.generate_keypair(other_pem, None, "demo")
    other = K.load_private_key(other_pem, None)
    forged = dsse.sign(TYPE, PAYLOAD, other)
    expect("no_trusted_signature", forged, ring)  # signed by a key the ring does not know
    forged["signatures"][0]["keyid"] = kid  # claims to be our key
    expect("bad_signature", forged, ring)
    good = dsse.sign(TYPE, PAYLOAD, priv)
    mixed = json.loads(json.dumps(good))
    mixed["signatures"].insert(0, {"keyid": other_info.kid, "sig": "AA=="})
    assert dsse.verify(mixed, ring, TYPE).ignored_unknown_keys == 1  # unknown signers are ignored
    both = json.loads(json.dumps(good))
    both["signatures"].append(dict(good["signatures"][0]))
    assert dsse.verify(both, ring, TYPE).key.kid == kid
    broken = json.loads(json.dumps(good))
    broken["signatures"].append({"keyid": kid, "sig": base64.b64encode(b"\x00" * 64).decode()})
    expect("bad_signature", broken, ring)  # strict: an invalid signature of a known key is an error even next to a valid one


@pytest.mark.parametrize("mutate", [
    lambda e: e.pop("signatures"), lambda e: e.update(extra=1), lambda e: e.update(signatures=[]),
    lambda e: e.update(signatures=[e["signatures"][0]] * 9), lambda e: e.update(payloadType=""), lambda e: e.update(payloadType=5),
    lambda e: e["signatures"][0].pop("sig"), lambda e: e["signatures"][0].update(keyid=5), lambda e: e["signatures"][0].update(x=1),
    lambda e: e.update(payload=e["payload"] + "\n"), lambda e: e.update(payload=e["payload"].replace("+", "-").replace("/", "_") + "!"),
    lambda e: e.update(payload=e["payload"].rstrip("=")), lambda e: e.update(payload=123), lambda e: e.update(payload="é"),
    lambda e: e["signatures"][0].update(sig=e["signatures"][0]["sig"] + "A"), lambda e: e["signatures"][0].update(sig=5),
])
def test_malformed_envelopes(keypair, mutate):
    priv, ring, _ = keypair
    env = dsse.sign(TYPE, PAYLOAD, priv)
    mutate(env)
    with pytest.raises(dsse.EnvelopeError) as e:
        dsse.verify(env, ring, TYPE)
    assert e.value.code in ("bad_envelope", "bad_signature")


def test_envelope_input_forms(keypair):
    _, ring, _ = keypair
    for bad in (b"not json", "[]", b"x" * (dsse.MAX_ENVELOPE_BYTES + 1), 5):
        with pytest.raises(dsse.EnvelopeError):
            dsse.parse(bad)


def test_payload_must_be_json_for_policy(keypair):
    priv, ring, _ = keypair
    env = dsse.sign(TYPE, b"\xff\xfenot json", priv)
    with pytest.raises(dsse.EnvelopeError, match="UTF-8 JSON"):
        dsse.verify_with_policy(env, ring, TYPE, lambda o: None)


# ---- key policy ---------------------------------------------------------------------------------------------------------

def test_key_policy(keypair):
    priv, ring, kid = keypair
    info = ring.get(kid)  # created 2026-01-01, demo, active
    assert ring.check_policy(kid, "2026-06-01T00:00:00Z").kid == kid
    cases = [
        (dict(kid="0" * 64, signed_at="2026-06-01T00:00:00Z"), "unknown_key"),
        (dict(kid=kid, signed_at="2026-06-01T00:00:00Z", require_purpose="production"), "wrong_purpose"),
        (dict(kid=kid, signed_at=None), "no_signing_time"),
        (dict(kid=kid, signed_at="2025-12-31T23:59:59Z"), "signed_before_key_existed"),
    ]
    for kw, code in cases:
        with pytest.raises(K.KeyringError) as e:
            ring.check_policy(**kw)
        assert e.value.code == code
    info.status, info.retired_at = "retired", "2026-03-01T00:00:00Z"
    ring.check_policy(kid, "2026-02-01T00:00:00Z")
    with pytest.raises(K.KeyringError, match="retired"):
        ring.check_policy(kid, "2026-04-01T00:00:00Z")
    info.status, info.revoked_at = "revoked", "2026-03-01T00:00:00Z"
    with pytest.raises(K.KeyringError) as e:  # a revoked key is refused whatever the claimed date
        ring.check_policy(kid, "2026-02-01T00:00:00Z")
    assert e.value.code == "revoked_key"


def _ssh_kdf(pem: bytes):
    """Reads cipher name, KDF name and bcrypt rounds from an OpenSSH private-key file (PROTOCOL.key layout)."""
    body = base64.b64decode(b"".join(pem.strip().splitlines()[1:-1]))
    assert body.startswith(b"openssh-key-v1\x00")
    pos = len(b"openssh-key-v1\x00")

    def string():
        nonlocal pos
        n = int.from_bytes(body[pos:pos + 4], "big")
        out = body[pos + 4:pos + 4 + n]
        pos += 4 + n
        return out

    cipher, kdf, opts = string().decode(), string().decode(), string()
    salt_len = int.from_bytes(opts[:4], "big")
    rounds = int.from_bytes(opts[4 + salt_len:8 + salt_len], "big")
    return cipher, kdf, rounds


def test_generate_keypair_files(tmp_path):
    pem = tmp_path / "key.pem"
    info = K.generate_keypair(pem, b"pw", "production")
    if sys.platform != "win32":  # Windows does not keep POSIX permission bits (os.stat reports 0o666); there the passphrase and the NTFS ACLs protect the file
        assert stat.S_IMODE(os.stat(pem).st_mode) == 0o600
    data = pem.read_bytes()
    assert data.startswith(b"-----BEGIN OPENSSH PRIVATE KEY-----")
    cipher, kdf, rounds = _ssh_kdf(data)  # parsed here independently of the library that wrote the file
    assert (cipher, kdf) == ("aes256-ctr", "bcrypt") and rounds == K.KDF_ROUNDS >= 64
    with pytest.raises(FileExistsError):  # a key is never overwritten
        K.generate_keypair(pem, b"pw", "production")
    with pytest.raises(K.KeyringError):
        K.load_private_key(pem, None)  # encrypted: needs the passphrase
    with pytest.raises(K.KeyringError):
        K.load_private_key(pem, b"wrong")
    assert K.info_of_private(K.load_private_key(pem, b"pw")) == info.kid
    with pytest.raises(K.KeyringError):
        K.generate_keypair(tmp_path / "x.pem", None, "nonsense")
    with pytest.raises(K.KeyringError):
        K.load_private_key(tmp_path / "missing.pem", None)


def test_unencrypted_key_and_legacy_pkcs8_are_loadable(tmp_path):
    plain = tmp_path / "plain.pem"
    info = K.generate_keypair(plain, None, "demo")
    assert _ssh_kdf(plain.read_bytes())[:2] == ("none", "none")
    assert K.info_of_private(K.load_private_key(plain, None)) == info.kid
    legacy = tmp_path / "legacy.pem"
    legacy.write_bytes(K.load_private_key(plain, None).private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.BestAvailableEncryption(b"pw")))
    assert K.info_of_private(K.load_private_key(legacy, b"pw")) == info.kid


def test_only_ed25519_private_keys_are_accepted(tmp_path):
    rsa_pem = tmp_path / "rsa.pem"
    rsa_pem.write_bytes(rsa.generate_private_key(65537, 2048).private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    with pytest.raises(K.KeyringError, match="Ed25519"):
        K.load_private_key(rsa_pem, None)


def test_keyring_validation_and_save(keypair, tmp_path):
    _, ring, kid = keypair
    path = tmp_path / "keys.json"
    ring.save(path)
    assert K.KeyRing.load(path).get(kid).purpose == "demo"
    good = json.loads(path.read_text())

    def load_with(mutate):
        doc = json.loads(json.dumps(good))
        mutate(doc)
        p = tmp_path / "bad.json"
        p.write_text(json.dumps(doc))
        return K.KeyRing.load(p)

    for mutate in (
        lambda d: d["keys"][0].update(kid="1" * 64),                       # kid is not the hash of the key
        lambda d: d["keys"][0].update(crv="P-256"), lambda d: d["keys"][0].update(status="bogus"),
        lambda d: d["keys"][0].update(purpose="bogus"), lambda d: d["keys"][0].update(x="AAAA"),
        lambda d: d["keys"][0].update(x=d["keys"][0]["x"] + "="), lambda d: d["keys"][0].update(status="retired"),
        lambda d: d["keys"][0].update(status="revoked"), lambda d: d.update(schema="other"), lambda d: d["keys"].append(d["keys"][0]),
    ):
        with pytest.raises(K.KeyringError):
            load_with(mutate)
    with pytest.raises(K.KeyringError):
        K.KeyRing.load(tmp_path / "none.json")
    assert K.passphrase_bytes("") is None and K.passphrase_bytes("é") == "é".encode()
    assert "revokedAt" not in good["keys"][0] and ring.get(kid).to_json()["kid"] == kid
    info = ring.get(kid)
    info.status, info.revoked_at, info.revocation_reason = "revoked", "2026-02-01T00:00:00Z", "test"
    assert {"revokedAt", "revocationReason"} <= set(info.to_json())
    info.retired_at = "2026-01-15T00:00:00Z"
    assert "retiredAt" in info.to_json()
