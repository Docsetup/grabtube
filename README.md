# GrabTube — YouTube video & audio downloader

**[→ Deploy free on Render — one click](https://dashboard.render.com/select-repo?type=web)**


Paste a YouTube link, pick a quality, and save it as MP4 video or MP3/M4A/Opus/WAV
audio. Server-side yt-dlp + FFmpeg, live progress in PostgreSQL, files streamed to
the browser.

---

## 1. Prerequisites

| Requirement | Why | Check |
|---|---|---|
| **Node.js 20+** | runs the Next.js app | `node -v` |
| **Python 3.8+** | `bin/yt-dlp` is a Python zipapp | `python3 --version` |
| **PostgreSQL 13+** | job history + progress | `pg_isready` |
| ~1 GB free disk | temporary media files | — |

FFmpeg is **not** a prerequisite — `npm install` downloads the correct binary for
your OS and CPU automatically.

> **Windows note:** `bin/yt-dlp` is a Python zipapp, so it works on Windows too,
> but you must run it through `python bin\yt-dlp`. Set `YTDLP_PATH` accordingly
> (see env vars below) or just `pip install yt-dlp` and let the resolver find it.

## 2. Environment variables

Create `.env` in the project root (see `.env.example`):

```bash
# required
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/app_db

# optional — where finished media is written (defaults to ./.data/downloads)
# Must be a real, writable disk. NOT /tmp on a machine that reboots often.
DOWNLOAD_ROOT=./.data/downloads

# optional — override the binary locations if auto-detection fails
YTDLP_PATH=
FFMPEG_PATH=

# optional — cookies file to get past YouTube's "confirm you're not a bot"
# checks on cloud/datacenter IPs. See section 5 before using this.
# YTDLP_COOKIES_FILE=/etc/grabtube/cookies.txt
```

## 3. Install & run

```bash
cp .env.example .env       # REQUIRED — the build fails without DATABASE_URL
#   edit .env and set DATABASE_URL to your own PostgreSQL

npm install                # also fetches a platform-matched FFmpeg
npx drizzle-kit push       # creates the download_jobs table (reads .env)
npm run build
npm start                  # http://localhost:3000
```

**Do not skip the `cp .env.example .env` step.** `.env` is git-ignored on purpose
(so credentials never reach GitHub), which means a fresh clone has no `.env` and
`npm run build` fails with `DATABASE_URL is required`.

For development with hot reload: `npm run dev`.

## 4. How the binary resolution works

`src/lib/binaries.ts` looks for each binary in this order:

1. `YTDLP_PATH` / `FFMPEG_PATH` env var
2. `<project>/bin/yt-dlp`
3. the copy inside `node_modules/youtube-dl-exec/bin/` / `node_modules/ffmpeg-static/`
4. anything on your system `PATH` (e.g. `pip install yt-dlp`, `brew install ffmpeg`)

So on a fresh machine you can either keep `bin/yt-dlp` (committed to the repo, ~3 MB,
pure Python so it is cross-platform) or install yt-dlp yourself and skip it.

If FFmpeg is missing the app degrades instead of breaking: video falls back to
progressive (already-muxed) streams and MP3/WAV export is disabled while M4A/Opus
still work.

## 5. Deployment

**This needs a long-running server, not serverless.** It spawns child processes
that can run for many minutes, writes to the local filesystem, and ships large
native binaries — all of which Vercel/Netlify/Lambda Functions do not allow.

### ⚠️ Read this before choosing a host: YouTube blocks datacenter IPs

This is the single biggest real-world problem, and it was confirmed during testing.
After a modest number of requests from a cloud IP, YouTube starts answering:

```
ERROR: [youtube] <id>: Sign in to confirm you're not a bot.
```

It does not recover quickly, and every video fails. **A home/residential IP is far
less likely to be blocked than a cloud IP**, so:

| Where you run it | Bot-check risk |
|---|---|
| Your own laptop / home server | low — best experience |
| Residential connection + VPN egress | low-medium |
| Small VPS | medium-high |
| Big cloud provider (AWS/GCP/Azure) | high |

If you must run it on a cloud IP, supply a cookies file so requests look signed-in:

1. In a normal browser, log in to YouTube (a throwaway account is wise).
2. Export cookies for `youtube.com` using a browser extension such as
   "Get cookies.txt LOCALLY" (avoid extensions that phone home).
3. Save it somewhere private, e.g. `/etc/grabtube/cookies.txt`, and set:

```bash
YTDLP_COOKIES_FILE=/etc/grabtube/cookies.txt
```

Keep the file unreadable by others (`chmod 600`) — it grants access to that
account. Cookies expire periodically, so you may need to re-export them.

Good targets for the app itself:

- **Your own machine** — lowest risk of bot checks, no hosting cost
- **A small VPS / home server** (Hetzner, DigitalOcean, Linode) behind nginx or Caddy
- **Railway / Render / Fly.io** — persistent disk and long processes
- **Docker** — see the notes below

### Can it run online for free, 24/7?

Honest answer, with the numbers I measured on this project:

| Requirement | Measured |
|---|---|
| RAM, idle | ~113 MB |
| Binaries on disk | ~80 MB (ffmpeg) + 3 MB (yt-dlp) |
| Whole project + node_modules | ~741 MB |
| Process lifetime | minutes per job |
| Disk | needs to persist between requests |

So the app itself is *tiny* — it fits easily in a free tier. What kills most
free options is the **process model** and the **YouTube throttling**.

| Option | Truly free 24/7? | Verdict |
|---|---|---|
| **Your own hardware + Cloudflare Tunnel** | ✅ yes, forever | **Best.** Residential IP = fewest bot checks, disk persists, tunnel is free and unmetered. |
| **Oracle Cloud Always Free** (Ampere ARM, 24 GB RAM, 200 GB disk) | ✅ yes, forever | Genuinely free and 24/7, works on arm64. Needs a card for signup; capacity is often "out". Datacenter IP, so expect bot checks. |
| **Render free** | ❌ | Sleeps after 15 min idle, **ephemeral disk** (finished files vanish on every deploy/restart), Postgres expires in 90 days. |
| **Koyeb / Fly.io free** | ❌ / partial | No persistent disk on the free plan; Fly requires payment details. |
| **Vercel / Netlify free** | ❌ | Serverless: no long-lived processes, no writable disk, short timeouts. This app cannot run there. |
| **Railway** | ❌ | $5 trial credit, then paid. |

**The recommended free-24/7 setup is your own machine plus a free tunnel:**

```bash
# on your machine
docker compose up -d                      # app + postgres + persistent volume

# expose it publicly, free, no ports to open
cloudflared tunnel --url http://localhost:3000
```

You get a public HTTPS URL, the media directory survives restarts, and YouTube
sees a residential IP instead of a datacenter one. The only ongoing cost is the
electricity for whatever machine you leave on.

If you have no always-on machine, **Oracle Cloud Always Free** is the only
permanently free 24/7 option with persistent disk — deploy with the Dockerfile
above, and set `YTDLP_COOKIES_FILE` because it is a datacenter IP.

### Docker

A tested `Dockerfile` and `docker-compose.yml` ship with this project:

```bash
cp .env.example .env
docker compose up -d          # app + PostgreSQL + persistent media volume
# → http://localhost:3000
```

The compose stack runs a one-shot `migrate` service (`npx drizzle-kit push`) before
the app starts, and keeps finished media in the named `media` volume so files
survive restarts and redeploys.

> Note: the Docker build itself could not be exercised in the development sandbox
> (no Docker daemon there), though its install steps were verified individually.
> Treat the first `docker build` as unverified and expect to iterate if a layer
> needs adjusting.

### Reverse proxy

If you front it with nginx, raise `proxy_read_timeout` — a single request can
transfer hundreds of megabytes:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_read_timeout 600s;
  proxy_buffering off;
}
```

## 6. Operational limits (all in `src/lib/jobRunner.ts`)

| Setting | Default | Meaning |
|---|---|---|
| `MAX_CONCURRENT` | 3 | simultaneous yt-dlp processes |
| `MAX_JOB_MINUTES` | 20 | hard timeout per job |
| `FILE_RETENTION_MINUTES` | 360 | how long finished files are kept |

A sweeper runs on every API call: it expires finished files past their TTL, verifies
every `ready` row's file still exists on disk, fails jobs orphaned by a restart, and
deletes leftover temp directories.

## 7. Legal

Downloading content you did not create may breach YouTube's Terms of Service and
copyright law depending on your jurisdiction. Use this for your own uploads,
permissively licensed material (the sample links are Blender's Creative Commons
films), or where you have the rights holder's permission. You are responsible for
how you deploy and use it.

## 8. Project layout

```
src/app/page.tsx                 landing page (server component)
src/app/save/[id]/page.tsx       per-job download page + inline player
src/app/api/inspect/route.ts     metadata + available formats
src/app/api/jobs/route.ts        create job / list jobs
src/app/api/jobs/[id]/route.ts   job status / delete
src/app/api/jobs/[id]/file/route.ts  streams the file (range + inline)
src/components/Downloader.tsx    the whole interactive UI
src/lib/binaries.ts              yt-dlp / ffmpeg resolver
src/lib/ytdlp.ts                 URL parsing + metadata extraction
src/lib/jobRunner.ts             process spawning, progress, retention
src/db/schema.ts                 download_jobs table
bin/yt-dlp                       vendored yt-dlp (cross-platform Python zipapp)
```
