#!/usr/bin/env bash
# Builds a part or the whole thesis: bash thesis/build.sh part1 | part2 | full   (see thesis/README.md)
set -euo pipefail
cd "$(dirname "$0")"
PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || PY=python
"$PY" tools/build.py "${1:-full}"
