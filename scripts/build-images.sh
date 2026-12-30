#!/usr/bin/env bash
# Builds every image of the platform in the right order (the shared node-base first, then the six Node services in
# parallel, inference, assistant, web and the migration job) and optionally publishes it.
#   bash scripts/build-images.sh                       build, tags exo/<name>:<VERSION>
#   bash scripts/build-images.sh --no-cache            ignore the layer cache (cold build)
#   bash scripts/build-images.sh --push ghcr.io/<owner>       build, then tag and push as <prefix>/exo-<name>:<VERSION> and :sha-<commit>
#   bash scripts/build-images.sh --push-only ghcr.io/<owner>  tag and push already-built local images (e.g. after scripts/scan-images.sh)
#   bash scripts/build-images.sh --clean               afterwards remove old versions (see scripts/clean-images.mjs)
set -euo pipefail
cd "$(dirname "$0")/.."

export EXO_VERSION="${EXO_VERSION:-$(tr -d '[:space:]' < VERSION)}"
export DOCKER_BUILDKIT=1 COMPOSE_BAKE=true
NO_CACHE=() PUSH='' PUSH_ONLY=0 CLEAN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --no-cache) NO_CACHE=(--no-cache) ;;
    --push) PUSH="${2:?--push needs a registry prefix, e.g. ghcr.io/owner}"; shift ;;
    --push-only) PUSH="${2:?--push-only needs a registry prefix, e.g. ghcr.io/owner}"; PUSH_ONLY=1; shift ;;
    --clean) CLEAN=1 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

if [ "$PUSH_ONLY" = 0 ]; then
  # Only the base file: the build must not depend on the development override or on secrets.
  COMPOSE=(docker compose -f docker-compose.yml --profile tools)
  start=$(date +%s)
  "${COMPOSE[@]}" build ${NO_CACHE[@]+"${NO_CACHE[@]}"}
  echo "built exo/*:${EXO_VERSION} in $(( $(date +%s) - start )) s"
  docker images --filter 'reference=exo/*' --format '  {{.Repository}}:{{.Tag}}  {{.Size}}'
fi

if [ -n "$PUSH" ]; then
  sha="sha-$(git rev-parse --short=12 HEAD)"
  for name in node-base identity catalog retrieval registry analytics inference assistant gateway web migrate; do
    for tag in "$EXO_VERSION" "$sha"; do
      docker tag "exo/${name}:${EXO_VERSION}" "${PUSH}/exo-${name}:${tag}"
      docker push "${PUSH}/exo-${name}:${tag}"
    done
  done
fi
[ "$CLEAN" = 1 ] && node scripts/clean-images.mjs --yes
exit 0
