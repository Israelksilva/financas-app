# syntax=docker/dockerfile:1
# Imagem única: API Node + front-end compilado, servidos na mesma porta.
# O SQLite fica em /data — monte um volume aí para não perder os dados.

ARG NODE_VERSION=24-alpine

# ── 1. Build do front-end ────────────────────────────────────────────────
FROM node:${NODE_VERSION} AS web-build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY web web
RUN npm run build -w web

# ── 2. Dependências de produção da API ──────────────────────────────────
FROM node:${NODE_VERSION} AS server-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server --no-audit --no-fund

# ── 3. Imagem final ──────────────────────────────────────────────────────
FROM node:${NODE_VERSION}
ENV NODE_ENV=production \
    PORT=3333 \
    DB_PATH=/data/financas.db \
    STATIC_DIR=/app/web/dist
WORKDIR /app

COPY --from=server-deps /app/node_modules ./node_modules
COPY server/package.json ./server/
COPY server/src ./server/src
COPY --from=web-build /app/web/dist ./web/dist

# su-exec: o entrypoint ajusta a posse do volume e então roda como "node" (sem root)
RUN apk add --no-cache su-exec && mkdir -p /data && chown node:node /data
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
VOLUME ["/data"]
EXPOSE 3333

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" || exit 1

WORKDIR /app/server
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.ts"]
