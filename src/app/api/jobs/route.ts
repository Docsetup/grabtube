import fs from "node:fs/promises";
import path from "node:path";

import { NextResponse } from "next/server";

import { desc } from "drizzle-orm";

import { db } from "@/db";
import { downloadJobs } from "@/db/schema";
import { toJobDto } from "@/lib/dto";
import {
  canAcceptJob,
  ensureWorkRoot,
  launchJob,
  runningCount,
  sweepJobs,
  WORK_ROOT,
} from "@/lib/jobRunner";
import { hasFfmpeg } from "@/lib/binaries";
import { inspectVideo, parseYouTubeUrl, YtDlpError } from "@/lib/ytdlp";
import type { JobDto } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FFMPEG_ONLY_AUDIO = new Set(["mp3", "wav"]);

export async function GET() {
  await sweepJobs();
  const rows = await db
    .select()
    .from(downloadJobs)
    .orderBy(desc(downloadJobs.createdAt))
    .limit(24);

  return NextResponse.json({
    jobs: rows.map(toJobDto) satisfies JobDto[],
    running: runningCount(),
  });
}

type CreateBody = {
  url?: string;
  kind?: "video" | "audio";
  quality?: string;
  container?: string;
};

export async function POST(request: Request) {
  await sweepJobs();

  let body: CreateBody;
  try {
    body = (await request.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = parseYouTubeUrl(body.url ?? "");
  if (!parsed) {
    return NextResponse.json(
      { error: "A valid YouTube video link is required." },
      { status: 400 },
    );

  }

  const kind = body.kind === "audio" ? "audio" : "video";
  const container =
    kind === "audio" ? (body.container ?? "mp3") : (body.container ?? "mp4");
  const quality = String(body.quality ?? (kind === "audio" ? "320" : "1080"));

  if (kind === "audio" && FFMPEG_ONLY_AUDIO.has(container) && !hasFfmpeg()) {
    return NextResponse.json(
      { error: "FFmpeg is unavailable on this server, so MP3/WAV export is disabled. Pick M4A or Opus instead." },
      { status: 400 },
    );
  }

  if (kind === "video" && !hasFfmpeg()) {
    // still allowed, but yt-dlp will fall back to progressive streams
  }

  if (!canAcceptJob()) {
    return NextResponse.json(
      { error: "Too many downloads are running right now. Please wait a moment and try again." },
      { status: 429 },
    );
  }

  let summary;
  try {
    summary = await inspectVideo(parsed.url);
  } catch (error) {
    const message =
      error instanceof YtDlpError ? error.message : "Could not read this video.";
    return NextResponse.json({ error: message }, { status: 422 });
  }

  const [row] = await db
    .insert(downloadJobs)
    .values({
      sourceUrl: parsed.url,
      videoId: summary.id,
      title: summary.title,
      channel: summary.channel,
      durationSeconds: summary.durationSeconds,
      thumbnailUrl: summary.thumbnail,
      kind,
      quality,
      container,
      status: "queued",
      stage: "Queued",
    })
    .returning();

  try {
    await ensureWorkRoot();
    await fs.mkdir(path.join(WORK_ROOT, row.id), { recursive: true });
  } catch (error) {
    console.error("[jobs] could not create work dir", error);
  }

  launchJob(row);

  return NextResponse.json({ job: toJobDto(row) }, { status: 201 });
}
