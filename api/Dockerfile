# API (NestJS). Contexto do build: a raiz do monorepo.
#   docker build -f api/Dockerfile -t agent-central-api .
#   docker build -f api/Dockerfile --target migrate -t agent-central-migrate .
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY api/package.json api/
COPY web/package.json web/
# Sem scripts: o postinstall (prisma generate) precisa do schema, que vem depois.
RUN pnpm install --frozen-lockfile --filter api... --ignore-scripts
COPY api/ api/
# O prisma.config.ts exige DATABASE_URL só para carregar; o generate não conecta.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter api db:generate  && pnpm --filter api build
# Só as dependências de produção da API, sem links de workspace.
RUN pnpm --filter api deploy --prod --legacy --ignore-scripts /out \
 && cp -r api/dist /out/dist

# Aplica as migrações (rodar uma vez por deploy, antes da API): precisa do CLI do Prisma.
FROM build AS migrate
WORKDIR /repo/api
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4100
CMD ["node", "dist/main.js"]
