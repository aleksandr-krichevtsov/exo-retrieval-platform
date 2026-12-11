#!/usr/bin/env bash
# Runs every check of the integrity component and regenerates the measured evidence in docs/cryptography/evidence/.
#   integrity/scripts/run-all.sh [--quick]
# --quick: fewer repetitions (a smoke run; the evidence files are then NOT the ones quoted in the report).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PYTHONPATH="$PWD/integrity${PYTHONPATH:+:$PYTHONPATH}"
QUICK=""; [ "${1:-}" = "--quick" ] && QUICK="--quick"
EV=docs/cryptography/evidence
echo "== lint";       python -m pyflakes integrity/exo_integrity integrity/tests integrity/scripts
echo "== python tests + coverage"
( cd integrity && python -m coverage run --branch --source=exo_integrity -m pytest tests -q -p no:cacheprovider \
    && python -m coverage report -m --fail-under=90 | tee "../$EV/coverage-integrity.txt"; rm -f .coverage )
echo "== node tests";  node --test integrity/verify/verify.test.mjs | tail -9
echo "== artefacts";   bash integrity/scripts/verify-repo.sh | tail -3
echo "== attack simulation"; python integrity/scripts/attacks.py --out "$EV/attacks.json" > /dev/null
echo "== key container KDF"; python integrity/scripts/legacy_kdf_check.py --out "$EV/key-container-kdf.json" > /dev/null
echo "== birthday experiment"; python integrity/scripts/birthday.py --out "$EV/birthday.json" ${QUICK:+--max-bits 28} > /dev/null
echo "== timing test";  python integrity/scripts/timing.py --out "$EV/timing.json" ${QUICK:+--rounds 400} > /dev/null
echo "== benchmark";    python integrity/scripts/bench.py --out "$EV/benchmark.json" $QUICK > /dev/null
echo "all done; evidence in $EV"
