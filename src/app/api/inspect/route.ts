import { NextResponse } from "next/server";

import { hasFfmpeg } from "@/lib/binaries";
import { inspectVideo, parseYouTubeUrl, YtDlpError } from "@/lib/ytdlp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let url = "";
  try {
    const body = (await request.json()) as { url?: string };
    url = (body.url ?? "").trim();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (!url) {
    return NextResponse.json({ error: "Paste a YouTube link first." }, { status: 400 });
  }

  const parsed = parseYouTubeUrl(url);
  if (!parsed) {
    return NextResponse.json(
      { error: "That is not a valid YouTube video link." },
      { status: 400 },
    );
  }

  try {
    const summary = await inspectVideo(parsed.url);
    return NextResponse.json({ video: summary, ffmpeg: hasFfmpeg() });
  } catch (error) {
    const message =
      error instanceof YtDlpError
        ? error.message
        : "Could not read this video. It may be private, age restricted, or region blocked.";
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
