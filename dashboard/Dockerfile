# dashboard (Garden) — the Astro standalone server, built from `dashboard/` as its own context.
#
# Four stages so the runtime image carries production dependencies only. The `GARDEN_*`
# secrets are `access: 'secret'` in astro.config.mjs, so nothing is inlined at build time and
# the build needs no `.env` — but `validateSecrets: true` refuses a build where the required
# ones are unset, so the build step alone sets throwaway values. They exist only in that
# RUN's environment, never in an image layer's ENV, and the server reads the real ones at start.

# syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN GARDEN_TOKEN=unset-at-build GARDEN_SESSION_SECRET=unset-at-build \
    GARDEN_SECRET_KEY=unset-at-build pnpm build

FROM ${NODE_IMAGE} AS runtime-deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile --prod

FROM ${NODE_IMAGE}
# The standalone server reads HOST and PORT when it starts; GARDEN_PORT is read only by
# `astro dev` and at build time. deploy/garden/docker-compose.yml sets all three again.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4380 \
    GARDEN_DATA_DIR=/app/data
WORKDIR /app

COPY --from=runtime-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./package.json

# A named volume mounted here takes this owner on first use; it must exist before USER.
RUN mkdir -p /app/data && chown node:node /app/data

USER node

EXPOSE 4380

# the slim image has no curl; /api/health is public (src/middleware.ts)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4380)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "dist/server/entry.mjs"]
