import Link from "next/link";
import { notFound } from "next/navigation";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { downloadJobs } from "@/db/schema";
import { formatBytes, formatDuration } from "@/lib/dto";

export const dynamic = "force-dynamic";

const PLAYABLE_AUDIO = new Set(["mp3", "m4a", "opus", "ogg", "wav"]);

export default async function SavePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const rows = await db.select().from(downloadJobs).where(eq(downloadJobs.id, id)).limit(1);
  const job = rows[0];

  if (!job) notFound();

  const ext = (job.fileName ?? job.container).split(".").pop() ?? job.container;
  const fileUrl = `/api/jobs/${job.id}/file`;
  const playable = job.status === "ready" && (job.kind === "audio" || PLAYABLE_AUDIO.has(ext));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
      <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-6 shadow-2xl shadow-black/40 backdrop-blur-xl sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          {job.kind === "video" ? "Video download" : "Audio download"}
        </p>
        <h1 className="mt-2 text-xl font-semibold leading-snug text-white sm:text-2xl">
          {job.title}
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          {job.channel ?? "Unknown channel"}
          {job.durationSeconds ? ` · ${formatDuration(job.durationSeconds)}` : ""}
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-black/25 p-3">
            <dt className="text-slate-500">Format</dt>
            <dd className="mt-0.5 font-semibold text-white">
              {job.kind === "video" ? `${job.quality}p ${job.container}` : `${job.container} ${job.quality}k`}
            </dd>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/25 p-3">
            <dt className="text-slate-500">Size</dt>
            <dd className="mt-0.5 font-semibold text-white">{formatBytes(job.fileSize)}</dd>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/25 p-3">
            <dt className="text-slate-500">Status</dt>
            <dd className="mt-0.5 font-semibold text-white capitalize">{job.status}</dd>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/25 p-3">
            <dt className="text-slate-500">Expires</dt>
            <dd className="mt-0.5 font-semibold text-white">
              {job.expiresAt
                ? new Date(job.expiresAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : "—"}
            </dd>
          </div>
        </dl>

        {job.status === "ready" ? (
          <>
            {/* A plain, user-clicked link with no script and no target — this is the
                most permissive download path available in an embedded preview. */}
            <a
              href={fileUrl}
              download
              className="mt-6 block w-full rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-6 py-4 text-center text-base font-semibold text-white shadow-lg shadow-emerald-900/40 transition hover:from-emerald-400 hover:to-teal-400"
            >
              ⬇ Download to your device
            </a>

            {playable ? (
              <div className="mt-5">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Or play it right here
                </p>
                <audio controls preload="none" className="w-full">
                  <source src={`${fileUrl}?inline=1`} />
                  Your browser cannot play this format.
                </audio>
              </div>
            ) : (
              <div className="mt-5 overflow-hidden rounded-2xl border border-white/10 bg-black">
                <video controls preload="metadata" className="aspect-video w-full">
                  <source src={`${fileUrl}?inline=1`} />
                  Your browser cannot play this format.
                </video>
              </div>
            )}

            <details className="mt-5 rounded-xl border border-white/10 bg-black/25 p-4 text-xs text-slate-400">
              <summary className="cursor-pointer font-semibold text-slate-300">
                Nothing happens when you press download?
              </summary>
              <p className="mt-2 leading-relaxed">
                This preview is embedded in a frame, and the embedder blocks both pop-ups to the
                sandbox host and downloads started from script. A direct click on the link above is
                the most permissive path. If your browser still refuses, the media and the code are
                both fine — you can verify by playing it above — and running the app outside the
                frame (or on your own machine with <code>npm run dev</code>) lets the file save
                normally.
              </p>
            </details>
          </>
        ) : (
          <div className="mt-6 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-5 text-sm text-amber-100">
            <p className="font-semibold text-amber-200">
              {job.status === "expired" ? "This file has been removed" : "Not ready yet"}
            </p>
            <p className="mt-1 text-xs leading-relaxed">
              {job.error ??
                (job.status === "downloading" || job.status === "processing"
                  ? "The download is still running — check back in a moment."
                  : "Start the download again from the main page.")}
            </p>
          </div>
        )}

        <Link
          href="/"
          className="mt-6 inline-flex items-center gap-2 text-xs text-slate-400 transition hover:text-white"
        >
          ← back to GrabTube
        </Link>
      </div>
    </main>
  );
}
