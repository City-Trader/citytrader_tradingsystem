# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
WORKDIR /app

# --- Dependencies stage ---
FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml .npmrc ./
COPY Backend/api/package.json Backend/api/package.json
COPY Backend/shared-types/package.json Backend/shared-types/package.json
COPY Backend/trading-core/package.json Backend/trading-core/package.json
COPY database/package.json database/package.json
RUN pnpm install --frozen-lockfile

# --- Development stage ---
FROM deps AS dev
COPY . .
RUN pnpm --filter @bui-help/database db:generate
EXPOSE 4000
CMD ["pnpm", "--filter", "@bui-help/api", "dev"]

# --- Build stage ---
FROM deps AS builder
COPY . .
RUN pnpm build \
  && mkdir -p Backend/shared-types/node_modules Backend/trading-core/node_modules

# --- Production runtime stage ---
FROM node:22-alpine AS production
RUN addgroup -S nodejs && adduser -S nestjs -G nodejs
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nestjs:nodejs /app/Backend/api/dist ./Backend/api/dist
COPY --from=builder --chown=nestjs:nodejs /app/Backend/api/node_modules ./Backend/api/node_modules
COPY --from=builder --chown=nestjs:nodejs /app/Backend/api/package.json ./Backend/api/package.json
COPY --from=builder --chown=nestjs:nodejs /app/Backend/shared-types/dist ./Backend/shared-types/dist
COPY --from=builder --chown=nestjs:nodejs /app/Backend/shared-types/node_modules ./Backend/shared-types/node_modules
COPY --from=builder --chown=nestjs:nodejs /app/Backend/shared-types/package.json ./Backend/shared-types/package.json
COPY --from=builder --chown=nestjs:nodejs /app/Backend/trading-core/dist ./Backend/trading-core/dist
COPY --from=builder --chown=nestjs:nodejs /app/Backend/trading-core/node_modules ./Backend/trading-core/node_modules
COPY --from=builder --chown=nestjs:nodejs /app/Backend/trading-core/package.json ./Backend/trading-core/package.json
COPY --from=builder --chown=nestjs:nodejs /app/database/dist ./database/dist
COPY --from=builder --chown=nestjs:nodejs /app/database/prisma ./database/prisma
COPY --from=builder --chown=nestjs:nodejs /app/database/node_modules ./database/node_modules
COPY --from=builder --chown=nestjs:nodejs /app/database/package.json ./database/package.json

USER nestjs
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "Backend/api/dist/main.js"]
