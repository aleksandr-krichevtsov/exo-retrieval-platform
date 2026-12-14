#!/usr/bin/env bash
# Copies the two third-party images the cloud deployment runs (RabbitMQ and Redis) into the project's own registry, byte for
# byte (registry to registry, the digest pinned in docker-compose.yml is the source), so that Azure Container Apps pulls
# everything from one place and is not stopped by the anonymous pull limit of Docker Hub, which is shared between many Azure customers.
#   bash scripts/mirror-third-party.sh ghcr.io/<owner>     (CI runs it on main after the platform images were pushed)
# Result: <prefix>/exo-rabbitmq:3.13.7 and <prefix>/exo-redis:8.2.12 (the tags infra/main.bicep expects). Needs: docker buildx, a login to the registry.
set -euo pipefail
PREFIX="${1:?usage: mirror-third-party.sh ghcr.io/<owner>}"
cd "$(dirname "$0")/.."
mirror() { # <name> <tag> <image reference as written in docker-compose.yml, up to the digest>
  local src
  src=$(grep -oE "image: *$3:[^ ]+" docker-compose.yml | head -1 | sed -E 's/^image: *//')
  [ -n "$src" ] || { echo "no image '$3' in docker-compose.yml" >&2; exit 1; }
  case "$src" in *@sha256:*) ;; *) echo "'$src' is not pinned by digest" >&2; exit 1 ;; esac
  echo "mirroring $src -> $PREFIX/exo-$1:$2"
  docker buildx imagetools create --tag "$PREFIX/exo-$1:$2" "$src"
}
mirror rabbitmq 3.13.7 'rabbitmq'
mirror redis 8.2.12 'redis'
