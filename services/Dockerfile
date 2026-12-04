# One image definition for every Node.js service; SERVICE selects which one is built.
#   docker build --build-arg SERVICE=identity -t exo/identity services
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY common/package.json common/
COPY identity/package.json identity/
COPY catalog/package.json catalog/
COPY retrieval/package.json retrieval/
COPY registry/package.json registry/
COPY gateway/package.json gateway/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ARG SERVICE
ENV NODE_ENV=production SERVICE=${SERVICE}
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/common/package.json ./common/package.json
COPY --from=build /app/common/dist ./common/dist
COPY --from=build /app/common/contracts ./common/contracts
COPY --from=build /app/${SERVICE}/package.json ./${SERVICE}/package.json
COPY --from=build /app/${SERVICE}/dist ./${SERVICE}/dist
USER node
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "exec node ${SERVICE}/dist/main.js"]
