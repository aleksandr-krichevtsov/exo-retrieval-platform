# Image that applies the database migrations (node-pg-migrate, plain SQL files).
FROM node:22-alpine
WORKDIR /db
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY migrations ./migrations
CMD ["npm", "run", "migrate"]
