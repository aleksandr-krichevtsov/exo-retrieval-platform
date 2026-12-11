"""Command line: python -m exo_integrity <group> <command> ...   (exit code 0 ok, 1 verification failed, 2 usage/IO error)."""
from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
from pathlib import Path
from typing import List, Optional

from . import chain, checkpoint, dsse, manifest, publish
from .hashing import canonical_json, sha256_file
from .keys import KeyRing, KeyringError, generate_keypair, load_private_key, passphrase_bytes

PASSPHRASE_ENV = "EXO_KEY_PASSPHRASE"
SIGNED_MANIFEST_SCHEMA = "exo.signed-manifest/v1"
POLICY_CODES = {"unknown_key", "revoked_key", "wrong_purpose", "no_signing_time", "signed_before_key_existed", "signed_after_retirement"}


class Usage(Exception):
    pass


def _passphrase(args, confirm: bool = False) -> Optional[bytes]:
    value = os.environ.get(args.passphrase_env)
    if value is None and sys.stdin.isatty():
        value = getpass.getpass("Key passphrase: ")
        if confirm and getpass.getpass("Repeat passphrase: ") != value:
            raise Usage("the passphrases differ")
    return passphrase_bytes(value)


def _read_json(path: str):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise Usage(f"cannot read {path}: {e}") from e


def _write(path: str, text: str) -> None:
    Path(path).write_text(text, encoding="utf-8")


# ---- hash / manifest -------------------------------------------------------------------------------------------

def cmd_hash(args) -> int:
    for p in args.files:
        print(f"{sha256_file(p)}  {p}")
    return 0


def cmd_manifest_create(args) -> int:
    m = manifest.build(Path(args.root), args.paths, exclude=args.exclude, created=args.created)
    out = {k: v for k, v in m.items()}
    _write(args.out, json.dumps(out, indent=2, sort_keys=True) + "\n")
    print(f"wrote {args.out}: {len(m['files'])} files, manifestSha256 {m['manifestSha256']}")
    return 0


def _print_report(report: manifest.Report) -> None:
    for f in report.findings:
        print(f"{f.status.upper():14} {f.path}" + (f"  ({f.detail})" if f.detail else ""))
    print(f"ok {report.count('ok')}, skipped {report.count('skipped')}, failed {len(report.findings) - report.count('ok') - report.count('skipped')}")


def cmd_manifest_verify(args) -> int:
    m = manifest.load(Path(args.manifest))
    report = manifest.verify(m, Path(args.root), allow_missing=args.allow_missing)
    _print_report(report)
    print(f"manifestSha256 {m['manifestSha256']}")
    return 0 if report.ok else 1


def cmd_manifest_sign(args) -> int:
    m = manifest.load(Path(args.manifest))
    key = load_private_key(Path(args.key), _passphrase(args))
    payload = canonical_json({"schema": SIGNED_MANIFEST_SCHEMA, "signedAt": chain.utc_now(),
                              "manifestSha256": m["manifestSha256"], "files": m["files"]})
    env = dsse.sign(dsse.PAYLOAD_MANIFEST, payload, key)
    _write(args.out, dsse.dumps(env))
    print(f"signed manifest {m['manifestSha256']} with key {env['signatures'][0]['keyid'][:16]} -> {args.out}")
    return 0


def cmd_manifest_verify_signed(args) -> int:
    ring = KeyRing.load(Path(args.keys))
    v, obj = dsse.verify_with_policy(_read_json(args.envelope), ring, dsse.PAYLOAD_MANIFEST,
                                     lambda o: o.get("signedAt") if isinstance(o, dict) else None, args.require_purpose)
    if obj.get("schema") != SIGNED_MANIFEST_SCHEMA:
        raise dsse.EnvelopeError("bad_payload", "not a signed manifest")
    m = {"files": obj["files"]}
    if manifest.digest_of_files(obj["files"]) != obj.get("manifestSha256"):
        raise dsse.EnvelopeError("bad_payload", "manifestSha256 does not match the signed file list")
    print(f"signature valid: key {v.key.kid[:16]} ({v.key.purpose}), signed at {obj['signedAt']}, manifest {obj['manifestSha256']}")
    if v.key.purpose == "demo":
        print("note: DEMO key")
    if args.manifest:
        plain = manifest.load(Path(args.manifest))
        if plain["manifestSha256"] != obj["manifestSha256"]:
            print("FAIL the manifest file is not the signed one")
            return 1
    report = manifest.verify(m, Path(args.root), allow_missing=args.allow_missing)
    _print_report(report)
    return 0 if report.ok else 1


# ---- log / checkpoint ----------------------------------------------------------------------------------------------

def cmd_log_append(args) -> int:
    data = json.loads(Path(args.data[1:]).read_text(encoding="utf-8")) if args.data.startswith("@") else json.loads(args.data)
    e = chain.append(Path(args.log), args.type, data)
    print(f"appended seq {e['seq']} type {e['type']} hash {e['hash']}")
    return 0


def cmd_log_verify(args) -> int:
    expect_head, expect_len = args.expect_head, args.expect_length
    if args.checkpoint:
        if args.keys is None:
            raise Usage("--checkpoint needs --keys")
        if expect_head is not None or expect_len is not None:
            raise Usage("--expect-head and --expect-length cannot be combined with --checkpoint (the checkpoint carries both)")
        res = checkpoint.verify(_read_json(args.checkpoint), Path(args.log), KeyRing.load(Path(args.keys)), args.require_purpose)
    else:
        res = chain.verify_file(Path(args.log), expect_head=expect_head, expect_min_length=expect_len)
    for p in res.problems:
        print(f"FAIL entry {p.index}: {p.code}: {p.message}")
    print(f"{'OK' if res.ok else 'FAILED'}: {res.length} entries, head {res.head}")
    return 0 if res.ok else 1


def cmd_log_show(args) -> int:
    for e in chain.entries(Path(args.log))[-args.last:]:
        print(json.dumps(e, sort_keys=True))
    return 0


def cmd_checkpoint_sign(args) -> int:
    key = load_private_key(Path(args.key), _passphrase(args))
    env = checkpoint.create(Path(args.log), key)
    _write(args.out, dsse.dumps(env))
    print(f"checkpoint signed by {env['signatures'][0]['keyid'][:16]} -> {args.out}")
    return 0


# ---- keys -------------------------------------------------------------------------------------------------------------

def cmd_key_generate(args) -> int:
    pw = None if args.no_passphrase else _passphrase(args, confirm=True)
    if pw is None and not args.no_passphrase:
        raise Usage(f"set {args.passphrase_env} or run in a terminal; use --no-passphrase only for throw-away keys")
    info = generate_keypair(Path(args.out), pw, args.purpose)
    ring_path = Path(args.keyring)
    ring = KeyRing.load(ring_path) if ring_path.exists() else KeyRing([])
    ring.keys[info.kid] = info
    ring.save(ring_path)
    print(f"private key: {args.out} (mode 0600, {'encrypted' if pw else 'NOT encrypted'})")
    print(f"kid: {info.kid}\npublic key added to {args.keyring} as {args.purpose}")
    return 0


def cmd_key_list(args) -> int:
    for k in KeyRing.load(Path(args.keyring)).keys.values():
        print(f"{k.kid}  {k.purpose:10} {k.status:8} created {k.created_at}" + (f" retired {k.retired_at}" if k.retired_at else "") + (f" revoked {k.revoked_at}: {k.revocation_reason}" if k.revoked_at else ""))
    return 0


def _set_status(args, status: str) -> int:
    ring = KeyRing.load(Path(args.keyring))
    info = ring.get(args.kid)
    if info is None:
        raise Usage("unknown kid")
    if info.status == "revoked":
        raise Usage("a revoked key stays revoked")
    if info.status == "retired" and status == "retired":
        raise Usage("the key is already retired")
    now = chain.utc_now()
    info.status = status
    if status == "retired":
        info.retired_at = now
    else:
        info.revoked_at, info.revocation_reason = now, args.reason
    ring.save(Path(args.keyring))
    print(f"{args.kid[:16]} is now {status} ({now})")
    return 0


# ---- results ----------------------------------------------------------------------------------------------------------

def _release(path: Optional[str]) -> Optional[dict]:
    return manifest.load(Path(path)) if path else None


def cmd_result_publish(args) -> int:
    if bool(args.api) == bool(args.from_file):
        raise Usage("give either --api with --id, or --from-file")
    if args.api:
        raw, url = publish.fetch_public_result(args.api, args.id)
    else:
        raw, url = Path(args.from_file).read_bytes(), None
    key = load_private_key(Path(args.key), _passphrase(args))
    env = publish.sign_result(raw, url, key, _release(args.release), allow_unknown_model=args.allow_unknown_model,
                              log_path=Path(args.log) if args.log else None)
    _write(args.out, dsse.dumps(env))
    print(f"signed -> {args.out} (key {env['signatures'][0]['keyid'][:16]})" + (f", logged in {args.log}" if args.log else ""))
    return 0


def cmd_result_verify(args) -> int:
    v = publish.verify_result(_read_json(args.envelope), KeyRing.load(Path(args.keys)), release=_release(args.release),
                              spectrum_path=Path(args.spectrum) if args.spectrum else None,
                              require_purpose=args.require_purpose, require_release=not args.no_release_required)
    for level, msg in v.findings:
        print(f"{level.upper():5} {msg}")
    print("VERIFIED" if v.ok else "NOT VERIFIED")
    return 0 if v.ok else 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="exo-integrity", description="Integrity and authenticity tools of the exo-retrieval-platform")
    p.add_argument("--passphrase-env", default=PASSPHRASE_ENV, help="environment variable holding the key passphrase")
    sub = p.add_subparsers(dest="group", required=True)

    h = sub.add_parser("hash", help="SHA-256 of files"); h.add_argument("files", nargs="+"); h.set_defaults(fn=cmd_hash)

    m = sub.add_parser("manifest").add_subparsers(dest="cmd", required=True)
    c = m.add_parser("create"); c.add_argument("paths", nargs="+"); c.add_argument("--root", default="."); c.add_argument("--out", required=True)
    c.add_argument("--exclude", action="append", default=[]); c.add_argument("--created"); c.set_defaults(fn=cmd_manifest_create)
    v = m.add_parser("verify"); v.add_argument("manifest"); v.add_argument("--root", default="."); v.add_argument("--allow-missing", action="store_true"); v.set_defaults(fn=cmd_manifest_verify)
    s = m.add_parser("sign"); s.add_argument("manifest"); s.add_argument("--key", required=True); s.add_argument("--out", required=True); s.set_defaults(fn=cmd_manifest_sign)
    vs = m.add_parser("verify-signed"); vs.add_argument("envelope"); vs.add_argument("--keys", required=True); vs.add_argument("--root", default=".")
    vs.add_argument("--manifest"); vs.add_argument("--allow-missing", action="store_true"); vs.add_argument("--require-purpose", choices=["production", "demo"]); vs.set_defaults(fn=cmd_manifest_verify_signed)

    lg = sub.add_parser("log").add_subparsers(dest="cmd", required=True)
    a = lg.add_parser("append"); a.add_argument("log"); a.add_argument("--type", required=True); a.add_argument("--data", required=True, help="JSON object or @file"); a.set_defaults(fn=cmd_log_append)
    lv = lg.add_parser("verify"); lv.add_argument("log"); lv.add_argument("--expect-head"); lv.add_argument("--expect-length", type=int)
    lv.add_argument("--checkpoint"); lv.add_argument("--keys"); lv.add_argument("--require-purpose", choices=["production", "demo"]); lv.set_defaults(fn=cmd_log_verify)
    ls = lg.add_parser("show"); ls.add_argument("log"); ls.add_argument("--last", type=int, default=10); ls.set_defaults(fn=cmd_log_show)

    cp = sub.add_parser("checkpoint").add_subparsers(dest="cmd", required=True)
    cs = cp.add_parser("sign"); cs.add_argument("log"); cs.add_argument("--key", required=True); cs.add_argument("--out", required=True); cs.set_defaults(fn=cmd_checkpoint_sign)

    k = sub.add_parser("key").add_subparsers(dest="cmd", required=True)
    g = k.add_parser("generate"); g.add_argument("--out", required=True); g.add_argument("--keyring", required=True)
    g.add_argument("--purpose", choices=["production", "demo"], required=True); g.add_argument("--no-passphrase", action="store_true"); g.set_defaults(fn=cmd_key_generate)
    kl = k.add_parser("list"); kl.add_argument("keyring"); kl.set_defaults(fn=cmd_key_list)
    kr = k.add_parser("retire"); kr.add_argument("keyring"); kr.add_argument("kid"); kr.set_defaults(fn=lambda a: _set_status(a, "retired"))
    kv = k.add_parser("revoke"); kv.add_argument("keyring"); kv.add_argument("kid"); kv.add_argument("--reason", required=True); kv.set_defaults(fn=lambda a: _set_status(a, "revoked"))

    r = sub.add_parser("result").add_subparsers(dest="cmd", required=True)
    rp = r.add_parser("publish"); rp.add_argument("--api"); rp.add_argument("--id"); rp.add_argument("--from-file")
    rp.add_argument("--key", required=True); rp.add_argument("--out", required=True); rp.add_argument("--release"); rp.add_argument("--log")
    rp.add_argument("--allow-unknown-model", action="store_true"); rp.set_defaults(fn=cmd_result_publish)
    rv = r.add_parser("verify"); rv.add_argument("envelope"); rv.add_argument("--keys", required=True); rv.add_argument("--release")
    rv.add_argument("--spectrum"); rv.add_argument("--require-purpose", choices=["production", "demo"]); rv.add_argument("--no-release-required", action="store_true"); rv.set_defaults(fn=cmd_result_verify)
    return p


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.fn(args)
    except KeyringError as e:
        if e.code in POLICY_CODES:  # the signature is fine but the key may not be used for this: a verification failure
            print(f"FAIL {e.code}: {e}")
            return 1
        print(f"error: {e}", file=sys.stderr)
        return 2
    except (Usage, manifest.ManifestError, chain.ChainError, publish.PublishError, OSError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    except dsse.EnvelopeError as e:
        print(f"FAIL {e.code}: {e}")
        return 1
    except ValueError as e:  # bad JSON on the command line, bad canonical value, ...
        print(f"error: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
