FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Extra options for the package download, for example on a network that drops connections:
#   NPM_CI_FLAGS="--maxsockets=3" docker compose up --build
ARG NPM_CI_FLAGS=""
RUN npm ci --no-audit --no-fund $NPM_CI_FLAGS

FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S tuffy && adduser -S tuffy -G tuffy && mkdir -p /data/storage && chown tuffy:tuffy /data/storage
ENV STORAGE_DIR=/data/storage
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/db ./db
COPY --from=build /app/scripts ./scripts
USER tuffy
EXPOSE 3000
# Bring the database up to date, then start the app.
CMD ["sh", "-c", "node scripts/migrate.mjs && node server.js"]
