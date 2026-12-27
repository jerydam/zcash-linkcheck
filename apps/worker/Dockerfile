# The scanner. Build from the repo root: docker build -f apps/worker/Dockerfile .
FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches patches
COPY packages/core/package.json packages/core/
COPY packages/fetchers/package.json packages/fetchers/
COPY apps/worker/package.json apps/worker/
RUN pnpm install --frozen-lockfile --prod --filter "@zcash-linkcheck/worker..."

FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium ca-certificates tini \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --uid 10001 scanner
WORKDIR /app
COPY --from=deps /app ./
COPY tsconfig.base.json ./
COPY rules rules
COPY packages/core/src packages/core/src
COPY packages/fetchers/src packages/fetchers/src
COPY apps/worker/src apps/worker/src
# Root owns the code, so a page that broke out of the browser could not change it.
USER scanner
ENV NODE_ENV=production ZLC_CHROMIUM=/usr/bin/chromium PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# tini collects finished browser processes.
ENTRYPOINT ["tini", "--"]
CMD ["node", "apps/worker/src/main.ts"]
