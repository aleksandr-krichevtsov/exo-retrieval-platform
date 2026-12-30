# syntax=docker/dockerfile:1
# Web interface: built with Node.js, served as static files by nginx (unprivileged, Alpine). No Node.js in the final image.
# Build: docker compose build web   (or: bash scripts/build-images.sh)
ARG NODE_IMAGE=node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
ARG NGINX_IMAGE=nginx/nginx-unprivileged:1.30.9-alpine-slim@sha256:724b24441f3c0fd23b91bfcdb046038729a8662826745c1ef6e450fea87573c9

# --- build stage ---------------------------------------------------------------------------------------------------
# hadolint ignore=DL3006
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

# --- final stage ---------------------------------------------------------------------------------------------------
# hadolint ignore=DL3006
FROM ${NGINX_IMAGE}
ARG EXO_VERSION=0.0.0-unversioned
# Apply latest Alpine security fixes (e.g. busybox CVEs) before dropping back to the unprivileged nginx user (101:101).
USER root
RUN apk upgrade --no-cache
# The official image renders every /etc/nginx/templates/*.template with envsubst into /etc/nginx/conf.d at start; the .envsh
# script (sourced before that) fills in the defaults, so Compose needs no extra settings.
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --chmod=0755 docker-entrypoint.d/16-exo-upstream.envsh /docker-entrypoint.d/16-exo-upstream.envsh
COPY security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=5 --start-period=5s CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
LABEL org.opencontainers.image.title="exo-web" \
      org.opencontainers.image.version="${EXO_VERSION}" \
      org.opencontainers.image.source="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" \
      org.opencontainers.image.licenses="MIT"
