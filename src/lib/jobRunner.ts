import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import { eq, inArray, lt, and } from "drizzle-orm";

import { db, withDbRetry } from "@/db";
import { downloadJobs, type DownloadJobRow } from "@/db/schema";

import { ffmpegPath, ytDlpPath } from "./binaries";

/**
 * Where finished media is written.
 *
 * Defaults to a folder *inside the project* rather than the OS temp dir: /tmp is
 * wiped whenever the preview server is rebuilt, which used to leave "ready" rows
 * in the database pointing at files that no longer existed (and a Save button
 * that did nothing). Override with DOWNLOAD_ROOT if you need a different disk.
 */
export const WORK_ROOT =
  process.env.DOWNLOAD_ROOT ?? path.join(process.cwd(), ".data", "downloads");
const MAX_CONCURRENT = 3;
const FILE_RETENTION_MINUTES = 360;
const MAX_JOB_MINUTES = 20;

const globalForJobs = globalThis as typeof globalThis & {
  __ytgrabProcesses?: Map<string, ChildProcessWithoutNullStreams>;
};

const running: Map<string, ChildProcessWithoutNullStreams> =
  globalForJobs.__ytgrabProcesses ?? new Map();
globalForJobs.__ytgrabProcesses = running;

export function activeJobIds(): string[] {
  return [...running.keys()];
}

export function isRunning(id: string): boolean {
  return running.has(id);
}

function jobDir(id: string) {
  return path.join(WORK_ROOT, id);
}

function parseSizeToBytes(value: string): number | null {
  const match = /^~?\s*([\d.]+)\s*(B|KiB|MiB|GiB|KB|MB|GB)$/i.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  const unit = match[2].toLowerCase();
  const factor =
    unit === "kib" || unit === "kb"
      ? 1024
      : unit === "mib" || unit === "mb"
        ? 1024 ** 2
        : unit === "gib" || unit === "gb"
          ? 1024 ** 3
          : 1;
  return Math.round(amount * factor);
}

function parseEta(value: string): number | null {
  const parts = value.split(":").map((part) => Number(part));
  if (parts.some((part) => !Number.isFinite(part))) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

export type BuildArgsInput = {
  kind: "video" | "audio";
  quality: string;
  container: string;
  targetDir: string;
};

/**
 * YouTube progressively blocks datacenter IP ranges. When it does, metadata
 * still works but every media stream returns HTTP 403. Rotating the player
 * client that yt-dlp impersonates often restores access, because each client
 * gets a different set of stream URLs.
 *
 * Order matters: the default (no override) is the most capable, so it goes
 * first and the fallbacks are only used once the default has failed.
 */
/**
 * Ordered by what actually worked during testing on a datacenter IP where
 * YouTube was returning 403 on the media streams:
 *
 *   tv_embedded  → metadata OK, and the DOWNLOAD SUCCEEDED (252 KB verified,
 *                  plus an 81 MB 720p merge with audio)
 *   android_vr   → metadata OK, but download 403
 *   mweb / ios / web_embedded → "No video formats found"
 *   null (default) → metadata OK
 *
 * So tv_embedded goes first: it is the only client that reliably yields bytes.
 */
const PLAYER_CLIENT_FALLBACKS: Array<string | null> = [
  "tv_embedded",
  null,
  "android_vr",
  "mweb",
  "tv",
  "web_embedded",
];

export function playerClientCount(): number {
  return PLAYER_CLIENT_FALLBACKS.length;
}

/** Builds the yt-dlp argv for a job. Exported for tests/readability. */
export function buildArgs(
  { kind, quality, container, targetDir }: BuildArgsInput,
  playerClient: string | null = null,
): string[] {
  const args = [
    "--ignore-config",
    "--no-warnings",
    "--no-playlist",
    "--no-mtime",
    "--newline",
    "--progress",
    "--retries",
    "3",
    "--fragment-retries",
    "5",
    "--socket-timeout",
    "25",
    "--concurrent-fragments",
    "4",
    "--restrict-filenames",
    "--no-overwrites",
    "-o",
    path.join(targetDir, "media.%(ext)s"),
  ];

  const ffmpeg = ffmpegPath();
  if (ffmpeg) args.push("--ffmpeg-location", ffmpeg);

  // Pass through cookies so downloads survive YouTube's bot checks on
  // datacenter IPs. See YTDLP_COOKIES_FILE in the README.
  const cookies = process.env.YTDLP_COOKIES_FILE;
  if (cookies && cookies.trim()) args.push("--cookies", cookies.trim());

  // Rotating the impersonated player client is the main workaround for
  // "unable to download video data: HTTP Error 403" on cloud IPs.
  if (playerClient) {
    args.push("--extractor-args", `youtube:player_client=${playerClient}`);
  }

  if (kind === "video") {
    const height = Number(quality);
    const cap = Number.isFinite(height) && height > 0 ? height : 1080;
    if (ffmpeg) {
      args.push(
        "-f",
        `bestvideo[height<=${cap}][ext=mp4]+bestaudio[ext=m4a]/` +
          `bestvideo[height<=${cap}]+bestaudio/` +
          `best[height<=${cap}]/best`,
        "--merge-output-format",
        "mp4",
      );
    } else {
      // No ffmpeg available: stick to progressive (already muxed) streams.
      args.push("-f", `best[height<=${cap}][vcodec!=none][acodec!=none]/best`);
    }
  } else {
    args.push("-f", "bestaudio/best");
    switch (container) {
      case "wav":
        args.push("-x", "--audio-format", "wav");
        break;
      case "m4a":
        args.push("-x", "--audio-format", "m4a");
        break;
      case "opus":
        args.push("-x", "--audio-format", "opus");
        break;
      default:
        args.push(
          "-x",
          "--audio-format",
          "mp3",
          "--audio-quality",
          `${quality}K`,
        );
    }
  }

  return args;
}

async function patch(id: string, values: Partial<DownloadJobRow>) {
  try {
    await withDbRetry(
      () => db.update(downloadJobs).set(values).where(eq(downloadJobs.id, id)),
      { label: "patch" },
    );
  } catch (error) {
    console.error("[jobRunner] failed to update job", id, error);
  }
}

async function findOutputFile(dir: string): Promise<{ name: string; size: number } | null> {
  let entries: string[] = [];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return null;
  }
  const candidates: Array<{ name: string; size: number }> = [];
  for (const entry of entries) {
    if (entry.endsWith(".part") || entry.endsWith(".ytdl") || entry.endsWith(".temp")) continue;
    const full = path.join(dir, entry);
    try {
      const stat = await fs.stat(full);
      if (stat.isFile() && stat.size > 0) candidates.push({ name: entry, size: stat.size });
    } catch {
      // ignore
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.size - a.size);
  return candidates[0];
}

export async function removeJobFiles(id: string) {
  try {
    await fs.rm(jobDir(id), { recursive: true, force: true });
  } catch {
    // ignore
  }
}

/** Kills a running process and cleans its temp files. */
export async function cancelJob(id: string) {
  const child = running.get(id);
  if (child) {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
    running.delete(id);
  }
  await removeJobFiles(id);
  await patch(id, {
    status: "canceled",
    stage: "Canceled",
    finishedAt: new Date(),
    progress: 0,
  });
}

export function runningCount(): number {
  return running.size;
}

export function canAcceptJob(): boolean {
  return running.size < MAX_CONCURRENT;
}

/**
 * Public entry point: runs a job, and if YouTube answers with 403 (IP
 * throttling, common on free cloud hosts) retries with the next impersonated
 * player client before giving up.
 */
export function launchJob(job: DownloadJobRow): void {
  void runWithClientFallback(job, 0);
}

async function runWithClientFallback(job: DownloadJobRow, clientIndex: number): Promise<void> {
  const failure = await runAttempt(job, clientIndex);

  if (!failure) return;

  const nextIndex = clientIndex + 1;
  if (nextIndex >= PLAYER_CLIENT_FALLBACKS.length) {
    await patch(job.id, {
      status: "error",
      stage: "Failed",
      error: failure,
      finishedAt: new Date(),
    });
    await removeJobFiles(job.id);
    return;
  }

  const nextClient = PLAYER_CLIENT_FALLBACKS[nextIndex];
  await patch(job.id, {
    status: "queued",
    stage: `Retrying (player ${nextIndex + 1}/${PLAYER_CLIENT_FALLBACKS.length})`,
    progress: 0,
    speed: null,
    etaSeconds: null,
    error: null,
  });

  await removeJobFiles(job.id);
  await runWithClientFallback(job, nextIndex);
}

/** Runs one attempt. Resolves with an error message, or null on success. */
function runAttempt(job: DownloadJobRow, clientIndex: number): Promise<string | null> {
  return new Promise<string | null>((resolveAttempt) => {
    void executeAttempt(job, clientIndex, resolveAttempt);
  });
}

async function executeAttempt(
  job: DownloadJobRow,
  clientIndex: number,
  resolveAttempt: (value: string | null) => void,
): Promise<void> {
  const dir = jobDir(job.id);
  const playerClient = PLAYER_CLIENT_FALLBACKS[clientIndex] ?? null;
  const args = buildArgs(
    {
      kind: job.kind as "video" | "audio",
      quality: job.quality,
      container: job.container,
      targetDir: dir,
    },
    playerClient,
  );

  const child = spawn(ytDlpPath(), [...args, job.sourceUrl], {
    env: { ...process.env, LC_ALL: "C" },
    cwd: dir,
  }) as ChildProcessWithoutNullStreams;

  running.set(job.id, child);

  const startedAt = Date.now();
  let buffer = "";
  let lastWrite = 0;
  let sawDestination = false;
  let lastProgress = 0;

  const flush = () => {
    void fs.mkdir(dir, { recursive: true });
  };
  flush();

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    if (trimmed.startsWith("[download] Destination:") || trimmed.startsWith("[download] Resuming")) {
      sawDestination = true;
    }

    if (trimmed.startsWith("[Merger]") || trimmed.startsWith("[ExtractAudio]") || trimmed.startsWith("[VideoRemuxer]")) {
      lastProgress = 100;
      void patch(job.id, { status: "processing", progress: 100, stage: "Finalising file" });
      return;
    }

    const progressMatch =
      /^\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+(~?\s*[\d.]+\s*[KMGT]?i?B)(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([\d:]+))?/.exec(
        trimmed,
      );

    if (progressMatch) {
      const percent = Number(progressMatch[1]);
      const total = parseSizeToBytes(progressMatch[2]);
      const speed = progressMatch[3] && !/unknown/i.test(progressMatch[3]) ? progressMatch[3] : null;
      const eta = progressMatch[4] ? parseEta(progressMatch[4]) : null;

      lastProgress = Math.max(lastProgress, Math.min(percent, 100));
      const now = Date.now();
      if (now - lastWrite > 400) {
        lastWrite = now;
        void patch(job.id, {
          status: "downloading",
          progress: Math.min(percent, 100),
          totalBytes: total,
          downloadedBytes: total ? Math.round((total * Math.min(percent, 100)) / 100) : null,
          speed,
          etaSeconds: eta,
          stage: sawDestination ? "Downloading media" : "Preparing",
        });
      }
      return;
    }

    if (trimmed.startsWith("ERROR:")) {
      void patch(job.id, { error: trimmed.replace(/^ERROR:\s*/, "").slice(0, 500) });
    }
  };

  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) handleLine(line);
  });

  child.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    for (const line of text.split("\n")) {
      if (line.trim().startsWith("ERROR:")) {
        void patch(job.id, { error: line.trim().replace(/^ERROR:\s*/, "").slice(0, 500) });
      }
    }
  });

  const finish = async (code: number | null, signal: NodeJS.Signals | null) => {
    running.delete(job.id);
    if (signal === "SIGKILL" || signal === "SIGTERM") {
      await removeJobFiles(job.id);
      return; // cancelJob already wrote the row
    }

    if (code !== 0) {
      const current = await loadJob(job.id);
      const message =
        current?.error?.slice(0, 500) || `yt-dlp exited with code ${code ?? "unknown"}.`;
      await removeJobFiles(job.id);
      // Hand the reason back so the caller can retry with a different player
      // client when YouTube is throttling this IP (HTTP 403).
      resolveAttempt(message);
      return;
    }

    const output = await findOutputFile(dir);
    if (!output) {
      await removeJobFiles(job.id);
      resolveAttempt(
        "The download finished but no output file was produced. Try a different quality.",
      );
      return;
    }

    await patch(job.id, {
      status: "ready",
      stage: "Ready",
      progress: 100,
      fileName: output.name,
      filePath: path.join(dir, output.name),
      fileSize: output.size,
      finishedAt: new Date(),
      expiresAt: new Date(Date.now() + FILE_RETENTION_MINUTES * 60_000),
    });
    resolveAttempt(null);
  };

  child.on("error", async (error) => {
    running.delete(job.id);
    await removeJobFiles(job.id);
    resolveAttempt(error.message);
  });

  child.on("close", (code, signal) => {
    if (Date.now() - startedAt > MAX_JOB_MINUTES * 60_000) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    void finish(code, signal);
  });

  // Hard timeout guard.
  setTimeout(
    () => {
      if (running.has(job.id)) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        running.delete(job.id);
        void patch(job.id, {
          status: "error",
          stage: "Timed out",
          error: `The job was stopped after ${MAX_JOB_MINUTES} minutes.`,
          finishedAt: new Date(),
        });
        void removeJobFiles(job.id);
      }
    },
    MAX_JOB_MINUTES * 60_000 + 5_000,
  ).unref?.();

  void patch(job.id, {
    status: "downloading",
    stage: "Starting",
    progress: lastProgress,
  });
}

async function loadJob(id: string): Promise<DownloadJobRow | null> {
  try {
    const rows = await withDbRetry(
      () => db.select().from(downloadJobs).where(eq(downloadJobs.id, id)).limit(1),
      { label: "loadJob" },
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Called opportunistically from API routes:
 *  - expires finished files past their retention window
 *  - fails jobs whose process disappeared (e.g. server restart)
 */
export async function sweepJobs(): Promise<void> {
  const now = new Date();

  try {
    const stale = await db
      .select()
      .from(downloadJobs)
      .where(
        and(
          inArray(downloadJobs.status, ["downloading", "processing", "queued"]),
          lt(downloadJobs.createdAt, new Date(now.getTime() - 5 * 60_000)),
        ),
      );

    for (const row of stale) {
      if (running.has(row.id)) continue;
      await db
        .update(downloadJobs)
        .set({
          status: "error",
          stage: "Interrupted",
          error: "The job was interrupted (server restarted). Please try again.",
          finishedAt: now,
        })
        .where(eq(downloadJobs.id, row.id));
      await removeJobFiles(row.id);
    }

    const expired = await db
      .select()
      .from(downloadJobs)
      .where(and(eq(downloadJobs.status, "ready"), lt(downloadJobs.expiresAt, now)));

    for (const row of expired) {
      await db
        .update(downloadJobs)
        .set({ status: "expired", stage: "Expired", filePath: null, fileName: null })
        .where(eq(downloadJobs.id, row.id));
      await removeJobFiles(row.id);
    }

    // A "ready" row is only trustworthy if its file is still on disk. The server
    // can be restarted (or the disk cleared) between the download finishing and
    // the user clicking Save, so verify before the UI renders a Save button.
    const readyRows = await db
      .select()
      .from(downloadJobs)
      .where(eq(downloadJobs.status, "ready"));

    for (const row of readyRows) {
      if (!row.filePath) {
        await markExpired(row.id);
        continue;
      }
      const stat = await fs.stat(row.filePath).catch(() => null);
      if (!stat || !stat.isFile() || stat.size === 0) {
        await markExpired(row.id);
      } else if (row.fileSize && stat.size !== row.fileSize) {
        await db
          .update(downloadJobs)
          .set({ fileSize: stat.size })
          .where(eq(downloadJobs.id, row.id));
      }
    }

    await removeOrphanDirectories(now);
  } catch (error) {
    console.error("[jobRunner] sweep failed", error);
  }
}

async function markExpired(id: string): Promise<void> {
  await db
    .update(downloadJobs)
    .set({
      status: "expired",
      stage: "File removed",
      filePath: null,
      fileName: null,
      error: "This file is no longer stored on the server. Run the download again.",
      finishedAt: new Date(),
    })
    .where(eq(downloadJobs.id, id));
}

/** Deletes work directories that no longer belong to any live job (crash leftovers). */
async function removeOrphanDirectories(now: Date): Promise<void> {
  try {
    const entries = await fs.readdir(WORK_ROOT, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(WORK_ROOT, entry.name);
      const stat = await fs.stat(dir).catch(() => null);
      if (!stat) continue;
      // Younger than the retention window (plus slack) — leave it alone.
      if (now.getTime() - stat.mtimeMs < (FILE_RETENTION_MINUTES + 60) * 60_000) continue;
      const uuid = /^[0-9a-f-]{36}$/i.test(entry.name);
      if (uuid && running.has(entry.name)) continue;
      await fs.rm(dir, { recursive: true, force: true });
    }
  } catch {
    // the work root may not exist yet
  }
}

export async function ensureWorkRoot(): Promise<void> {
  await fs.mkdir(WORK_ROOT, { recursive: true });
}
