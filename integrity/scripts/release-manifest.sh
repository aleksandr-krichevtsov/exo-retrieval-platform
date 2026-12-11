#!/usr/bin/env bash
# Regenerates the release manifest (SHA-256 of the model bundle and of the files that describe it).
# Usage: integrity/scripts/release-manifest.sh [version]      (run from anywhere; needs Python with the requirements)
# The manifest is deterministic: the same files give the same manifest bytes. Sign it afterwards with
#   python -m exo_integrity manifest sign integrity/manifests/release-<version>.json --key <private key> --out integrity/manifests/release-<version>.dsse.json
set -euo pipefail
VERSION="${1:-$(cat "$(dirname "$0")/../../VERSION")}"
cd "$(dirname "$0")/../.."
export PYTHONPATH="$PWD/integrity${PYTHONPATH:+:$PYTHONPATH}"
python -m exo_integrity manifest create \
  services/inference/models/surrogate-abc-v1.npz \
  db/seeds/01_abc_surrogate.sql \
  ml/configs/protocol.json \
  docs/ml/data-manifest.json \
  docs/ml/model-card.md \
  docs/ml/evidence \
  --root . --out "integrity/manifests/release-${VERSION}.json"
