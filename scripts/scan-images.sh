#!/usr/bin/env bash
# Scans every built platform image for known CVEs using Trivy pinned by version and @sha256 digest.
# Runs locally (after `bash scripts/build-images.sh`) and in CI job `images` BEFORE pushing to GHCR.
#
#   bash scripts/scan-images.sh                                            scan all 11 exo/*:<VERSION> images
#   bash scripts/scan-images.sh --out docs/containerization/evidence/trivy-scan-$(date +%F).md
#   bash scripts/scan-images.sh --version 0.1.0
#
# Policy: fails (exit 1) if any image has a fixable HIGH or CRITICAL vulnerability not justified in .trivyignore.yaml.
set -euo pipefail
cd "$(dirname "$0")/.."

# Pinned by both release version and OCI index digest (checked by `node scripts/pin-digests.mjs --check`).
TRIVY_IMAGE='ghcr.io/aquasecurity/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36'

EXO_VERSION="${EXO_VERSION:-$(tr -d '[:space:]' < VERSION)}"
OUT_FILE=''
SEVERITY="${TRIVY_SEVERITY:-HIGH,CRITICAL}"
IGNORE_UNFIXED="${TRIVY_IGNORE_UNFIXED:-1}"
IMAGES=(node-base identity catalog retrieval registry analytics inference assistant gateway web migrate)

while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT_FILE="${2:?--out needs a file path}"; shift ;;
    --version) EXO_VERSION="${2:?--version needs a tag}"; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

export MSYS_NO_PATHCONV=1
HOST_ROOT="$(pwd -W 2>/dev/null || pwd)"
CACHE_DIR="${TRIVY_CACHE_DIR:-$HOME/.cache/exo-trivy}"
mkdir -p "$CACHE_DIR"
HOST_CACHE="$(cd "$CACHE_DIR" && (pwd -W 2>/dev/null || pwd))"

IGNORE_ARGS=()
if [ -f ".trivyignore.yaml" ]; then
  IGNORE_ARGS=(-v "$HOST_ROOT/.trivyignore.yaml:/work/.trivyignore.yaml:ro")
fi

TRIVY_FLAGS=(--severity "$SEVERITY" --exit-code 1 --format table --table-mode detailed --no-progress)
if [ "$IGNORE_UNFIXED" = "1" ]; then
  TRIVY_FLAGS+=(--ignore-unfixed)
fi
if [ -f ".trivyignore.yaml" ]; then
  TRIVY_FLAGS+=(--ignorefile /work/.trivyignore.yaml)
fi

SCAN_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
COMMIT="$(git --no-optional-locks rev-parse --short=12 HEAD 2>/dev/null || echo unknown)"
if [ "$COMMIT" != "unknown" ] && [ -n "$(git --no-optional-locks status --porcelain 2>/dev/null || true)" ]; then
  COMMIT="${COMMIT} (dirty)"
fi
TMP_DETAILS="$(mktemp)"
trap 'rm -f "$TMP_DETAILS"' EXIT

declare -a SUMMARY_ROWS=()
PASSED=0
FAILED=0
DB_UPDATED=0

for name in "${IMAGES[@]}"; do
  ref="exo/${name}:${EXO_VERSION}"
  if ! docker image inspect "$ref" >/dev/null 2>&1; then
    echo "FAIL  $ref  (image not found locally; run 'bash scripts/build-images.sh' first)"
    SUMMARY_ROWS+=("| \`${ref}\` | FAIL | image not built |")
    FAILED=$((FAILED + 1))
    continue
  fi

  DB_FLAGS=()
  if [ "$DB_UPDATED" = "1" ] && [ -f "$CACHE_DIR/db/trivy.db" ]; then
    DB_FLAGS=(--skip-db-update)
  fi

  set +e
  output="$(docker run --rm \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$HOST_CACHE:/root/.cache/trivy" \
    ${IGNORE_ARGS[@]+"${IGNORE_ARGS[@]}"} \
    "$TRIVY_IMAGE" \
    image ${DB_FLAGS[@]+"${DB_FLAGS[@]}"} "${TRIVY_FLAGS[@]}" "$ref" 2>&1)"
  rc=$?
  set -e

  if [ -f "$CACHE_DIR/db/trivy.db" ]; then
    DB_UPDATED=1
  fi

  if [ "$rc" -eq 0 ]; then
    echo "PASS  $ref"
    SUMMARY_ROWS+=("| \`${ref}\` | PASS | 0 fixable ${SEVERITY} findings |")
    PASSED=$((PASSED + 1))
  else
    echo "FAIL  $ref  (exit $rc)"
    SUMMARY_ROWS+=("| \`${ref}\` | FAIL | fixable ${SEVERITY} findings or scan error (exit ${rc}) |")
    FAILED=$((FAILED + 1))
  fi

  {
    echo "### \`${ref}\` (exit ${rc})"
    echo
    echo '```text'
    printf '%s\n' "$output"
    echo '```'
    echo
  } >> "$TMP_DETAILS"
done

echo
echo "Trivy scan summary (${TRIVY_IMAGE}): Passed: ${PASSED}  Failed: ${FAILED}"

if [ -n "$OUT_FILE" ]; then
  POLICY_TEXT="severity=${SEVERITY}, exit-code=1, ignorefile=.trivyignore.yaml"
  if [ "$IGNORE_UNFIXED" = "1" ]; then
    POLICY_TEXT="${POLICY_TEXT}, ignore-unfixed=true"
  fi
  mkdir -p "$(dirname "$OUT_FILE")"
  {
    echo "# Container image CVE scan (Trivy)"
    echo
    echo "- **Date (UTC):** ${SCAN_DATE}"
    echo "- **Commit:** \`${COMMIT}\`"
    echo "- **Image version:** \`${EXO_VERSION}\`"
    echo "- **Scanner:** \`${TRIVY_IMAGE}\`"
    echo "- **Policy:** \`${POLICY_TEXT}\`"
    echo "- **Result:** Passed: ${PASSED}, Failed: ${FAILED}"
    echo
    echo "## Summary"
    echo
    echo "| Image | Result | Note |"
    echo "|---|---|---|"
    printf '%s\n' "${SUMMARY_ROWS[@]}"
    echo
    echo "## Full scanner output"
    echo
    cat "$TMP_DETAILS"
  } > "$OUT_FILE"
  echo "Report written to ${OUT_FILE}"
fi

[ "$FAILED" -eq 0 ]
