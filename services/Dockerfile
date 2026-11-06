# Build from the repository root: --build-arg SERVICE=puzzle-service or score-service.
FROM node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS build
ARG SERVICE
WORKDIR /build/services/${SERVICE}
COPY services/${SERVICE}/package.json services/${SERVICE}/package-lock.json ./
RUN npm ci
COPY services/${SERVICE}/src ./src
COPY lib/scoring.ts /build/lib/scoring.ts
COPY scripts/build-service.cjs /build/scripts/build-service.cjs
RUN npm run build
# The score service's migrations are added in its runtime target below.

FROM node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS runtime
ARG SERVICE
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY services/${SERVICE}/package.json services/${SERVICE}/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /build/services/${SERVICE}/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]

FROM runtime AS puzzle

FROM runtime AS score
COPY services/score-service/migrations ./migrations
COPY services/score-service/certs/global-bundle.pem ./certs/global-bundle.pem
