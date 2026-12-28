FROM node:22-slim AS build-env
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM build-env AS builder

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN npm ci --workspace=@fiber-freight/shared --workspace=@fiber-freight/worker --include-workspace-root

COPY packages/shared ./packages/shared
COPY apps/worker ./apps/worker

RUN npm run build -w @fiber-freight/shared && npm run build -w @fiber-freight/worker

FROM build-env AS prod-deps

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN npm ci --omit=dev --workspace=@fiber-freight/shared --workspace=@fiber-freight/worker --include-workspace-root

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000
ENV DB_PATH=/app/data/freight-pay.sqlite

COPY --from=prod-deps /app/package.json ./package.json
COPY --from=prod-deps /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=prod-deps /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=prod-deps /app/node_modules ./node_modules

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist
COPY --from=builder /app/apps/worker/drizzle ./apps/worker/drizzle

RUN mkdir -p /app/data

EXPOSE 4000
CMD ["node", "apps/worker/dist/index.js"]
