# syntax=docker/dockerfile:1
# Base image of the Node.js services: the runtime and ALL production dependencies of the npm workspace, installed once.
# Every service image (services/<name>/Dockerfile) starts FROM this image and adds only its own compiled code, so
#   - the dependency layer is built and cached once for six images (it changes only with package-lock.json),
#   - a code change rebuilds only its compiled code, never the dependencies,
#   - the runtime settings (non-root user, NODE_ENV, healthcheck program) are defined in one place.
# Build: docker compose build node-base   (or: bash scripts/build-images.sh)
ARG NODE_IMAGE=node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
# hadolint ignore=DL3006
FROM ${NODE_IMAGE}

ENV NODE_ENV=production
WORKDIR /app

# Only the package files first: this layer and the install below are reused until a dependency changes.
COPY package.json package-lock.json ./
COPY common/package.json common/
COPY identity/package.json identity/
COPY catalog/package.json catalog/
COPY retrieval/package.json retrieval/
COPY registry/package.json registry/
COPY analytics/package.json analytics/
COPY gateway/package.json gateway/
# The npm download cache is a BuildKit cache mount: it speeds up rebuilds and is not part of any layer.
# Remove npm/corepack/yarn after installing: runtime services execute `node` directly and never need package managers
# (shrinks the image and eliminates CVEs in bundled npm CLI dependencies).
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*

COPY base/healthcheck.js /usr/local/bin/healthcheck.js

# node_modules belongs to root and is read-only for the service; it runs as the unprivileged user "node" (UID 1000).
USER 1000:1000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=3s --retries=5 --start-period=10s CMD ["node", "/usr/local/bin/healthcheck.js"]
ARG EXO_VERSION=0.0.0-unversioned
LABEL org.opencontainers.image.title="exo-node-base" \
      org.opencontainers.image.version="${EXO_VERSION}" \
      org.opencontainers.image.source="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" \
      org.opencontainers.image.description="Node.js runtime with the production dependencies of the Exo Retrieval services" \
      org.opencontainers.image.licenses="MIT"
