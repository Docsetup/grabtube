# Deploy GrabTube online, 24/7, for free — with no PC of your own

Everything below happens **in a browser**. You need an email address, nothing
else. No credit card, no spare computer, no phone.

---

## What you end up with

A public HTTPS URL (e.g. `https://grabtube-xxxx.onrender.com`) that runs this
app around the clock, with a free Postgres database behind it.

---

## Step 0 — get the code onto GitHub (~5 min)

You only do this once.

1. Go to [github.com/new](https://github.com/new).
2. Name it `grabtube`, set **Public**, click **Create repository**.
3. Do **not** close the tab. You now need to get the files in.

**Getting the files in** (pick whichever works where you are):

- If your editor's file panel can download files, download them and drag them
  into the GitHub "uploading an existing file" area.
- If your editor has a terminal, run:
  ```bash
  cd /app
  git init && git add -A && git commit -m "GrabTube"
  git remote add origin https://github.com/YOU/grabtube.git
  git push -u origin main
  ```
  (GitHub will ask for a token — create one at
  [github.com/settings/tokens](https://github.com/settings/tokens) with the
  `repo` scope.)

**What must be included:** `src/`, `scripts/`, `bin/yt-dlp` (3 MB),
`package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts`,
`postcss.config.mjs`, `eslint.config.mjs`, `drizzle.config.ts`,
`render.yaml`, `Dockerfile`, `docker-compose.yml`, `README.md`,
`.env.example`.

**What must NOT be included** (already excluded by `.gitignore`):
`node_modules/`, `.next/`, `.data/`, `.env`, `bin/yt-dlp-standalone`
(that 41 MB binary is downloaded automatically at install time).

---

## Step 1 — free PostgreSQL (~2 min)

1. Go to [neon.com](https://neon.com) → **Sign up** (email, no card).
2. Create a project. You'll be shown a **connection string** like:
   ```
   postgresql://user:pass@ep-cool-name-123456.us-east-2.aws.neon.tech/neondb?sslmode=require
   ```
3. **Copy it.** This is your `DATABASE_URL`. Keep it private — it's a password.

Alternatives that also work: [supabase.com](https://supabase.com) (free),
[Aiven](https://aiven.io) (free). Neon is recommended: the app has retry logic
specifically for Neon's auto-suspend, so the first request after an idle period
takes ~2 s instead of failing.

---

## Step 2 — free hosting (~5 min)

### Option A: Render (recommended, one-click)

1. Go to [dashboard.render.com](https://dashboard.render.com) → **New** →
   **Web Service** (or open [select-repo?type=web](https://dashboard.render.com/select-repo?type=web)).
2. Connect GitHub and pick `grabtube`.
3. Render reads `render.yaml` and fills everything in for you. The only thing it
   asks for is `DATABASE_URL` — paste your Neon string.
4. Click **Create Web Service**. First build takes ~5-10 minutes.

That's it. You get `https://grabtube-xxxx.onrender.com`.

### Option B: Hugging Face Spaces (also free, more RAM)

1. [huggingface.co/join](https://huggingface.co/join) (email, no card).
2. **New Space** → name `grabtube`, SDK **Docker**, visibility **Public**.
3. Upload the repo files, or push with git:
   ```bash
   git clone https://huggingface.co/spaces/YOU/grabtube
   # copy the project files in, then
   git add -A && git commit -m "init" && git push
   ```
4. Space starts on its own at `https://YOU-grabtube.hf.space`.

---

## Step 3 — keep it awake 24/7 (~3 min)

Free hosts sleep idle services:

| Host | Sleeps after | Keep-alive needed |
|---|---|---|
| Render free | 15 min | **yes** |
| HF Spaces free | 48 h | rarely |

Use a free uptime pinger so it never sleeps:

1. Go to [cron-job.org](https://cron-job.org) (or [uptimerobot.com](https://uptimerobot.com)) → free account.
2. Create a job with URL `https://YOUR-APP.onrender.com/api/keepalive`,
   every **10 minutes**.

This endpoint is cheap (one DB ping) and reports health as JSON, so you also
get free monitoring out of it.

---

## Step 4 — verify

```
https://YOUR-APP/api/health
→ {"ok":true,"database":true,"ytDlp":true,"ffmpeg":true,"ytDlpVersion":"…"}
```

Then open the root URL, paste a YouTube link, and download.

**Saving files now works properly** — your app is a normal top-level website,
not embedded in a frame, so `Save file` writes to your disk. That was the thing
that was impossible in the preview.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `{"ok":false}` on /api/health | `DATABASE_URL` wrong or DB suspended — it retries automatically, refresh |
| "YouTube is asking this server to prove it is not a bot" | IP throttling. Add a cookies file (README §5) and set `YTDLP_COOKIES_FILE` |
| "HTTP Error 403 … media stream" | Same cause. The app already auto-retries 5 player clients; cookies help more |
| Build fails `DATABASE_URL is required` | You skipped Step 1, or didn't paste the secret |
| Downloads fine but no file appears | Disk is ephemeral on some plans — retry the job, and set a persistent volume if the host offers one |
| App is asleep / slow first load | Increase your keep-alive ping frequency |

---

## What it costs

Nothing, on both Render free and HF Spaces free. Limits you'll actually notice:

- **512 MB RAM** on Render (this app measured ~113 MB idle, ~300 MB peak) — fits
- **Cold starts** — with the cron ping, effectively none
- **Ephemeral disk** on some plans — the app handles it: rows become "expired"
  and can be retried with one click
- **Shared CPU** — a 1080p download takes a few minutes rather than seconds

The one thing no free tier fixes is YouTube's datacenter-IP throttling. If you
hit it, supply a cookies file. That's an inherent property of running YouTube
downloaders from cloud IPs, not a limitation of this code.
