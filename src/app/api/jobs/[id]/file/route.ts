import fs from "node:fs";
import { createReadStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

import { NextResponse } from "next/server";

import { eq, sql } from "drizzle-orm";

import { db } from "@/db";
import { downloadJobs } from "@/db/schema";
import { sanitizeFileName } from "@/lib/dto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function loadJob(id: string) {
  const rows = await db.select().from(downloadJobs).where(eq(downloadJobs.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * Used by the client before it triggers a save: lets the UI distinguish "not
 * finished yet" (409) from "file is gone" (410) instead of failing silently.
 */
export async function HEAD(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const job = await loadJob(id);

  if (!job) return new NextResponse(null, { status: 404 });

  if (job.status !== "ready" || !job.filePath || !job.fileName) {
    return new NextResponse(null, { status: 409 });
  }

  const stat = await fs.promises.stat(job.filePath).catch(() => null);
  if (!stat || !stat.isFile()) {
    return new NextResponse(null, { status: 410 });
  }

  const ext = path.extname(job.fileName).replace(".", "") || job.container;
  return new NextResponse(null, {
    status: 200,
    headers: {
      "Content-Length": String(stat.size),
      "X-File-Name": encodeURIComponent(sanitizeFileName(job.title, ext)),
    },
  });
}

const MIME_BY_EXT: Record<string, string> = {
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  m4a: "audio/mp4",
  opus: "audio/opus",
  ogg: "audio/ogg",
  webm: "video/webm",
  wav: "audio/wav",
  mkv: "video/x-matroska",
};

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const rows = await db.select().from(downloadJobs).where(eq(downloadJobs.id, id)).limit(1);
  const job = rows[0];

  if (!job) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }

  if (job.status !== "ready" || !job.filePath || !job.fileName) {
    return NextResponse.json(
      { error: "This download is not finished yet.", status: job.status },
      { status: 409 },
    );
  }

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(job.filePath);
  } catch {
    return NextResponse.json(
      { error: "The file has expired and was removed. Start the download again." },
      { status: 410 },
    );
  }

  const ext = path.extname(job.fileName).replace(".", "") || job.container;
  const downloadName = sanitizeFileName(job.title, ext);

  // Range support so <video>/<audio> elements can seek in the iframe.
  const range = request.headers.get("range");

  const nodeStream = createReadStream(
    job.filePath,
    range
      ? {
          start: Number(/bytes=(\d+)-(\d*)/.exec(range)?.[1] ?? 0),
          end: range.includes("-")
            ? Number(/bytes=(\d+)-(\d*)/.exec(range)?.[2] || stat.size - 1)
            : stat.size - 1,
        }
      : undefined,
  );
  const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;

  void db
    .update(downloadJobs)
    .set({ downloadCount: sql`${downloadJobs.downloadCount} + 1` })
    .where(eq(downloadJobs.id, id));

  // `?inline=1` lets the browser play the media instead of saving it. Useful in
  // the embedded preview, where pop-ups and script-initiated downloads are
  // blocked by the frame's sandbox flags.
  const inline = new URL(request.url).searchParams.get("inline") === "1";
  const mimeType = MIME_BY_EXT[ext.toLowerCase()] ?? "application/octet-stream";

  const baseHeaders: Record<string, string> = {
    "Content-Type": inline ? mimeType : "application/octet-stream",
    "Content-Disposition": inline
      ? `inline; filename="${downloadName}"`
      : `attachment; filename="${downloadName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };

  if (range) {
    const start = Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0);
    const end = Number(/bytes=\d+-(\d*)/.exec(range)?.[1] || stat.size - 1);
    return new Response(webStream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  return new Response(webStream, {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(stat.size) },
  });
}
