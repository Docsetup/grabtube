FROM node:20-slim

# GrabTube — single-stage production image.
#
# Deliberately simple: earlier multi-stage versions failed on Render.
#   - `npm ci --omit=dev` failed there (works locally), so this build installs
#     everything once and reuses it. The larger image is fine on Render's free
#     disk; reliability matters more than size here.
#   - bin/yt-dlp-standalone is COMMITTED, so the build never downloads from
#     GitHub. scripts/postinstall.js sees it already exists and does nothing.
#
# NOT for serverless (Vercel/Netlify/Lambda): this app spawns child processes
# that run for minutes and writes to local disk.

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Files and directories must be COPYed separately — combining them into one
# COPY with a directory destination sends the files INTO that directory.
COPY package.json package-lock.json ./
COPY scripts ./scripts/
COPY bin ./bin/

# ci for reproducibility, install as a fallback if the lockfile ever drifts.
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

# Application source (see .dockerignore for what is excluded).
COPY . .

# src/db/index.ts validates this at import time; the real value comes from the
# host's environment at runtime.
ENV DATABASE_URL=postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV DOWNLOAD_ROOT=/data/downloads

RUN npm run build

# Writable volume for finished media, so files survive container restarts.
RUN mkdir -p /data/downloads
VOLUME ["/data"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

# Create the schema on boot (needs only `pg`, retries for Neon auto-suspend),
# then serve. Idempotent, safe on every start.
CMD ["sh", "-c", "node scripts/init-db.js; npm start"]
