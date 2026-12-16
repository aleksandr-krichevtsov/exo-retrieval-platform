# syntax=docker/dockerfile:1
# Base image of the Node.js services: the runtime and ALL production dependencies of the npm workspace, installed once.
# Every service image (services/<name>/Dockerfile) starts FROM this image and adds only its own compiled code, so
#   - the dependency layer is built and cached once for six images (it changes only with package-lock.json),
#   - a code change rebuilds only its compiled code, never the dependencies,
#   - the runtime settings (non-root user, NODE_ENV, healthcheck program) are defined in one place.
# Build: docker compose build node-base   (or: bash scripts/build-images.sh)
ARG NODE_IMAGE=node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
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
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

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
