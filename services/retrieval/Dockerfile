# syntax=docker/dockerfile:1
# retrieval service: its compiled code on top of the shared base image (services/base/Dockerfile).
# The six service Dockerfiles differ only in the service name and the port (scripts/check-containers.mjs checks it).
# Build: docker compose build retrieval   (or: bash scripts/build-images.sh)
ARG NODE_IMAGE=node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298

# --- build stage: compiler and development dependencies; nothing of it reaches the final image -----------------
# hadolint ignore=DL3006
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY common/package.json common/
COPY identity/package.json identity/
COPY catalog/package.json catalog/
COPY retrieval/package.json retrieval/
COPY registry/package.json registry/
COPY analytics/package.json analytics/
COPY gateway/package.json gateway/
RUN --mount=type=cache,target=/root/.npm npm ci
COPY common common
COPY retrieval retrieval
RUN npx tsc -b common retrieval

# --- final stage: the shared base image (named build context "base") plus this service's compiled code ------------
# hadolint ignore=DL3006
FROM base
ARG EXO_VERSION=0.0.0-unversioned
WORKDIR /app
ENV SERVICE=retrieval PORT=3000
COPY --from=build /app/common/package.json ./common/package.json
COPY --from=build /app/common/dist ./common/dist
COPY --from=build /app/common/contracts ./common/contracts
COPY --from=build /app/retrieval/package.json ./retrieval/package.json
COPY --from=build /app/retrieval/dist ./retrieval/dist
EXPOSE 3000
LABEL org.opencontainers.image.title="exo-retrieval" \
      org.opencontainers.image.version="${EXO_VERSION}" \
      org.opencontainers.image.source="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" \
      org.opencontainers.image.licenses="MIT"
# Exec form: node is the main process and receives SIGTERM (graceful shutdown) directly.
CMD ["node", "retrieval/dist/main.js"]
