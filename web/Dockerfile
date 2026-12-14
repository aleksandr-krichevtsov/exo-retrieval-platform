# syntax=docker/dockerfile:1
# Web interface: built with Node.js, served as static files by nginx (unprivileged, Alpine). No Node.js in the final image.
# Build: docker compose build web   (or: bash scripts/build-images.sh)
ARG NODE_IMAGE=node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.27-alpine@sha256:65e3e85dbaed8ba248841d9d58a899b6197106c23cb0ff1a132b7bfe0547e4c0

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
