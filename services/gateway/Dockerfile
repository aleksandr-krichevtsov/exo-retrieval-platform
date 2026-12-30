# syntax=docker/dockerfile:1
# gateway service: its compiled code on top of the shared base image (services/base/Dockerfile).
# The six service Dockerfiles differ only in the service name and the port (scripts/check-containers.mjs checks it).
# Build: docker compose build gateway   (or: bash scripts/build-images.sh)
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
COPY gateway gateway
RUN npx tsc -b common gateway

# --- final stage: the shared base image (named build context "base") plus this service's compiled code ------------
# hadolint ignore=DL3006
FROM base
ARG EXO_VERSION=0.0.0-unversioned
WORKDIR /app
ENV SERVICE=gateway PORT=8080
COPY --from=build /app/common/package.json ./common/package.json
COPY --from=build /app/common/dist ./common/dist
COPY --from=build /app/common/contracts ./common/contracts
COPY --from=build /app/gateway/package.json ./gateway/package.json
COPY --from=build /app/gateway/dist ./gateway/dist
EXPOSE 8080
LABEL org.opencontainers.image.title="exo-gateway" \
      org.opencontainers.image.version="${EXO_VERSION}" \
      org.opencontainers.image.source="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" \
      org.opencontainers.image.licenses="MIT"
# Exec form: node is the main process and receives SIGTERM (graceful shutdown) directly.
CMD ["node", "gateway/dist/main.js"]
