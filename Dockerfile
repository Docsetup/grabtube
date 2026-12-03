# GrabTube — production image
#
# Designed for free long-running hosts (Hugging Face Spaces, Koyeb, Render, a
# VPS). NOT suitable for serverless (Vercel/Netlify/Lambda): the app spawns
# child processes that run for minutes and writes to local disk.
#
# No Python is installed: scripts/postinstall.js downloads a self-contained
# yt-dlp (PyInstaller build, ~41 MB) that bundles its own interpreter. This is
# what makes the image work on bare Node hosts that have no Python.
#
# Build:  docker build -t grabtube .
# Run:    docker compose up -d

FROM node:20-slim AS base

# curl is needed by the HEALTHCHECK below.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# ---- full install (build tooling included) ----
# `next build` needs typescript, postcss and tailwind, which are devDependencies,
# so this stage deliberately does NOT use --omit=dev.
# postinstall downloads the standalone yt-dlp binary here.
FROM base AS deps
# NOTE: files and directories must be COPYed separately. Writing
# `COPY package.json package-lock.json scripts ./scripts/` sends all three INTO
# the scripts/ directory, leaving no lockfile at the root — which made
# `npm ci` fail with EUSAGE on Render.
COPY package.json package-lock.json ./
COPY scripts ./scripts/
RUN npm ci

# ---- build ----
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/bin ./bin
COPY package.json package-lock.json tsconfig.json next.config.ts postcss.config.mjs eslint.config.mjs ./
COPY src ./src
COPY bin/yt-dlp ./bin/yt-dlp
# A throwaway DATABASE_URL: the pool only connects at runtime, but the module
# throws at import time if the variable is missing.
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build
RUN npm run build

# ---- production-only dependencies (no build tooling) ----
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY scripts ./scripts/
RUN npm ci --omit=dev

# ---- runtime ----
FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV DOWNLOAD_ROOT=/data/downloads

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/bin ./bin
COPY --from=build /app/.next ./.next
COPY package.json next.config.ts drizzle.config.ts ./
COPY src/db ./src/db
COPY .env.example README.md ./

# Writable volume for finished media, so files survive container restarts.
VOLUME ["/data"]
RUN mkdir -p /data/downloads

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

# Create the schema on boot, then serve. scripts/init-db.js only needs `pg`
# (a runtime dependency) and is idempotent.
CMD ["sh", "-c", "node scripts/init-db.js; npm start"]
