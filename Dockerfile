# syntax=docker/dockerfile:1
# Adinath Operator Studio — all-in-one image.
#
# Build context MUST be the PARENT repo (adinath-growth-platform), because the
# app indexes the knowledge shelf at ../docs and ../content relative to the app:
#
#   docker build -f open-carrusel/Dockerfile -t adinath-studio .
#
# Runtime secrets come from -e / compose env only. .env* files are excluded by
# the parent .dockerignore and never enter the image.

FROM node:22-bookworm-slim AS deps
WORKDIR /srv/open-carrusel
ENV PUPPETEER_CACHE_DIR=/usr/lib/puppeteer
COPY open-carrusel/package.json open-carrusel/package-lock.json ./
RUN npm ci --no-audit --no-fund
# Full chrome (not chrome-headless-shell): the export pipeline uses new
# headless mode, which requires the full browser binary.
RUN npx puppeteer browsers install chrome

FROM deps AS build
COPY open-carrusel/ ./
# Parent-repo knowledge sources — the app resolves them as ../docs / ../content.
COPY docs /srv/docs
COPY content /srv/content
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /srv/open-carrusel
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PUPPETEER_CACHE_DIR=/usr/lib/puppeteer \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# Shared libraries chrome needs to launch headless.
RUN apt-get update && apt-get install -y --no-install-recommends \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0 \
      libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 \
      libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=deps /usr/lib/puppeteer /usr/lib/puppeteer
# Standalone server (brings its own traced node_modules).
COPY --from=build /srv/open-carrusel/.next/standalone ./
COPY --from=build /srv/open-carrusel/.next/static ./.next/static
COPY --from=build /srv/open-carrusel/public ./public
# Knowledge shelf for runtime indexing (chat chunks + verify:knowledge).
COPY --from=build /srv/docs /srv/docs
COPY --from=build /srv/content /srv/content
# Runtime-writable state: carousels/prompts/traces/gateway + reference uploads.
RUN mkdir -p /srv/open-carrusel/data /srv/open-carrusel/public/uploads \
 && chown -R node:node /srv/open-carrusel /srv/docs /srv/content
USER node
EXPOSE 3000
VOLUME ["/srv/open-carrusel/data", "/srv/open-carrusel/public/uploads"]
CMD ["node", "server.js"]
