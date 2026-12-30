# syntax=docker/dockerfile:1
# Job image that applies the database migrations (node-pg-migrate, plain SQL files) and exits; with another command it runs
# the cloud database setup (cloud/setup.mjs). Alpine: the job needs
# only Node.js and pure-JavaScript packages. Not a long-running service, so it has no healthcheck.
# Build: docker compose build migrate   (or: bash scripts/build-images.sh)
ARG NODE_IMAGE=node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
# hadolint ignore=DL3006
FROM ${NODE_IMAGE}
ARG EXO_VERSION=0.0.0-unversioned
ENV NODE_ENV=production
WORKDIR /db
# Apply latest Alpine security fixes (e.g. busybox CVEs) before installing production dependencies.
RUN apk upgrade --no-cache
COPY package.json package-lock.json ./
# Remove npm/corepack/yarn after installing: migrations invoke node-pg-migrate directly without npm at runtime.
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*
COPY migrations ./migrations
# Cloud jobs (Azure Container Apps) run from this image: roles and ownership on a managed server, the seed, promotion of an
# account (cloud/setup.mjs). The seed file is the one that db/scripts/load-abc-model.sh loads.
COPY cloud/setup.mjs ./cloud/setup.mjs
COPY seeds ./seeds
COPY docker-entrypoint.sh /usr/local/bin/migrate-entrypoint.sh
USER 1000:1000
HEALTHCHECK NONE
LABEL org.opencontainers.image.title="exo-migrate" \
      org.opencontainers.image.version="${EXO_VERSION}" \
      org.opencontainers.image.source="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" \
      org.opencontainers.image.licenses="MIT"
ENTRYPOINT ["sh", "/usr/local/bin/migrate-entrypoint.sh"]
CMD ["./node_modules/.bin/node-pg-migrate", "up", "--migrations-dir", "migrations", "--migrations-table", "schema_migrations", "--migrations-schema", "public"]
