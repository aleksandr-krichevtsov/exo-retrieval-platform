#!/bin/bash
# Pre-flight check before the first deployment: can the registry hand out every image WITHOUT credentials? Azure Container Apps
# pulls the images anonymously (no registry password is stored anywhere), so every package must be public. A new GitHub
# package is private until its owner changes the visibility (package page -> Package settings -> Change visibility -> Public).
#   bash infra/scripts/check-images.sh sha-0123456789ab [owner]        owner defaults to the repository owner
# Prints OK / MISSING per image; exit code 1 when any is missing (either private, or the tag does not exist).
set -u
TAG=${1:?usage: check-images.sh <tag> [owner]}
OWNER=$(printf %s "${2:-aleksandr-krichevtsov}" | tr 'A-Z' 'a-z')
ACCEPT='application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json'
bad=0
check() { # <repository name> <tag>
  local token code
  token=$(curl -s --max-time 20 "https://ghcr.io/token?scope=repository:${OWNER}/$1:pull" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{process.stdout.write(JSON.parse(s).token||'')}catch{}})")
  code=$(curl -s --max-time 20 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" -H "Accept: $ACCEPT" "https://ghcr.io/v2/${OWNER}/$1/manifests/$2")
  if [ "$code" = 200 ]; then echo "OK       ghcr.io/${OWNER}/$1:$2"; else echo "MISSING  ghcr.io/${OWNER}/$1:$2  (HTTP $code: private package or no such tag)"; bad=1; fi
}
for n in identity catalog retrieval registry analytics inference assistant gateway web migrate; do check "exo-$n" "$TAG"; done
check exo-rabbitmq 3.13.7
check exo-redis 8.2.12
[ "$bad" = 0 ] && echo "all images can be pulled anonymously" || { echo "make the packages marked MISSING public, or run CI on main first" >&2; exit 1; }
