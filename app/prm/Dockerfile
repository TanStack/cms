# PRM production image. Build from the REPO ROOT (workspace deps live there):
#   docker build -f app/prm/Dockerfile -t prm .
# No secrets at build time: all keys (PRM_AUTH_SECRET, PRM_MCP_KEY, ...) are
# injected as runtime env by the deploy layer and never baked into a layer.

FROM node:24-bookworm-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /workspace
# corepack reads the pinned pnpm version from the root package.json.
COPY package.json ./
RUN corepack enable && corepack install
COPY . .
# Install and build only the PRM and its workspace dependency closure.
RUN pnpm install --frozen-lockfile --filter 'prm...' \
 && pnpm --filter prm build

FROM node:24-bookworm-slim AS runtime
ARG PRM_BUILD_SHA=unknown
ENV NODE_ENV=production \
    PRM_DATA_DIR=/data \
    PRM_BUILD_SHA=$PRM_BUILD_SHA \
    PORT=3000 HOST=0.0.0.0 NITRO_HOST=0.0.0.0
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY --from=build --chown=node:node /workspace/app/prm/.output ./.output
USER node
# cms.db, uploads/, backups/, prm.json and secrets.env all live here.
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:3000/api/cms/v1/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
