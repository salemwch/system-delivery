# One recipe for every server in the platform (docs/09 §3):
#
#   docker build --target api -t delivery-api .                    core-api, core-worker, migrations
#   docker build --target web --build-arg APP=web -t delivery-web .        the staff console
#   docker build --target web --build-arg APP=merchant ...                 the merchant portal
#   docker build --target web --build-arg APP=track ...                    the public tracking page
#
# The base is pinned by its multi-platform digest: a tag can be moved under us.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /repo

# ── Build ───────────────────────────────────────────────────────────────────
FROM base AS manifests
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/driver/package.json apps/driver/
COPY apps/merchant/package.json apps/merchant/
COPY apps/track/package.json apps/track/
COPY apps/web/package.json apps/web/

FROM manifests AS build-api
RUN pnpm install --frozen-lockfile --filter @delivery/api
COPY apps/api apps/api
RUN pnpm --filter @delivery/api build \
  && pnpm --filter @delivery/api --prod deploy --legacy /out \
  && rm -rf /out/src

FROM manifests AS build-web
ARG APP
RUN pnpm install --frozen-lockfile --filter "@delivery/$APP"
COPY apps/$APP apps/$APP
# The build leaves a server with just the files it loads. Static files are served
# by it too, but it does not copy them itself.
RUN NEXT_TELEMETRY_DISABLED=1 pnpm --filter "@delivery/$APP" build \
  && cp -r "apps/$APP/.next/standalone" /out \
  && cp -r "apps/$APP/.next/static" "/out/apps/$APP/.next/static"

# ── Run ─────────────────────────────────────────────────────────────────────
FROM base AS runtime
# Nothing installs packages here, so nothing that can is left behind: npm brings
# its own dependencies, and with them its own vulnerabilities.
# `apk upgrade`: Alpine fixes its packages sooner than the Node image is rebuilt.
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
  /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
# So that cleaning up old releases can never touch another project's images.
LABEL app.delivery.release=true
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000

FROM runtime AS api
COPY --from=build-api /out ./
HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]

FROM runtime AS web
ARG APP
# HOSTNAME: Docker sets it to the container's id, and Next would listen there only.
ENV NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
COPY --from=build-web /out ./
WORKDIR /app/apps/$APP
# Any answer below 500 is the app answering: `/` redirects or asks for a sign-in.
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/', { redirect: 'manual' }).then((r) => process.exit(r.status < 500 ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
