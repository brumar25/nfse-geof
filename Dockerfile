# Servidor próprio em Docker: a API, o banco SQLite e o processo que assina e fala com o governo, num container só.
# Suba com `docker compose up -d` (veja compose.yaml e "Servidor próprio" no README). Não é a imagem da Cloudflare,
# que fica em container/Dockerfile.
FROM node:24-alpine

# openssl: o processo do governo lê o certificado com ele.
RUN apk add --no-cache openssl && corepack enable
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY src ./src
COPY container ./container
COPY migrations ./migrations

# O banco fica num volume em /data, do usuário sem privilégios que roda o processo.
RUN mkdir -p /data && chown node:node /data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 NFSE_DB_PATH=/data/emissor-nfse.db
EXPOSE 8787
CMD ["node", "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "src/node/main.ts"]
