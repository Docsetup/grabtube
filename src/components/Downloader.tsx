"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatBytes, formatDuration, formatSize } from "@/lib/dto";
import type { JobDto, VideoFormatOption, VideoSummary } from "@/lib/types";

const ACTIVE_STATES: JobDto["status"][] = ["queued", "downloading", "processing"];

const STATUS_META: Record<JobDto["status"], { label: string; className: string }> = {
  queued: { label: "Queued", className: "bg-slate-500/15 text-slate-300 ring-slate-400/30" },
  downloading: { label: "Downloading", className: "bg-sky-500/15 text-sky-300 ring-sky-400/30" },
  processing: { label: "Processing", className: "bg-amber-500/15 text-amber-300 ring-amber-400/30" },
  ready: { label: "Ready", className: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30" },
  error: { label: "Failed", className: "bg-rose-500/15 text-rose-300 ring-rose-400/30" },
  canceled: { label: "Canceled", className: "bg-slate-500/15 text-slate-400 ring-slate-500/30" },
  expired: { label: "Expired", className: "bg-slate-500/15 text-slate-400 ring-slate-500/30" },
};

type Props = { ffmpegAvailable: boolean; ytDlpVersion: string | null };

export default function Downloader({ ffmpegAvailable, ytDlpVersion }: Props) {
  const [url, setUrl] = useState("");
  const [phase, setPhase] = useState<"idle" | "inspecting" | "loaded">("idle");
  const [video, setVideo] = useState<VideoSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<"video" | "audio">("video");
  const [selectedVideo, setSelectedVideo] = useState<string>("");
  const [selectedAudio, setSelectedAudio] = useState<string>("mp3-320");
  const [submitting, setSubmitting] = useState(false);
  const [jobs, setJobs] = useState<JobDto[]>([]);
  const [inFrame, setInFrame] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [publicUrl, setPublicUrl] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  // The preview is embedded in a frame that blocks pop-ups to the sandbox host
  // and script-initiated downloads. Detect it so we can guide the user.
  useEffect(() => {
    try {
      setInFrame(window.self !== window.top);
    } catch {
      setInFrame(true);
    }
  }, []);

  const refreshJobs = useCallback(async () => {
    try {
      const response = await fetch("/api/jobs", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { jobs: JobDto[] };
      setJobs(data.jobs);
    } catch {
      // network hiccup: keep the previous list
    }
  }, []);

  useEffect(() => {
    void refreshJobs();
  }, [refreshJobs]);

  // Surface the public tunnel URL (when one is running) so it can be opened in
  // a normal browser tab, where downloads are not blocked by the frame sandbox.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/tunnel", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { online: boolean; url: string | null };
        if (!cancelled && data.online && data.url) setPublicUrl(data.url);
      } catch {
        // ignore — no tunnel
      }
    };
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const hasActive = jobs.some((job) => ACTIVE_STATES.includes(job.status));

  useEffect(() => {
    if (!hasActive) return;
    const timer = setInterval(() => void refreshJobs(), 800);
    return () => clearInterval(timer);
  }, [hasActive, refreshJobs]);

  const activeJobs = useMemo(
    () => jobs.filter((job) => ACTIVE_STATES.includes(job.status) || job.status === "ready"),
    [jobs],
  );
  const historyJobs = useMemo(
    () => jobs.filter((job) => !ACTIVE_STATES.includes(job.status) && job.status !== "ready"),
    [jobs],
  );

  const audioOptions = video?.audio ?? [];
  const selectedAudioOption = audioOptions.find((option) => option.id === selectedAudio) ?? null;
  const selectedVideoFormat: VideoFormatOption | null =
    video?.formats.find((format) => String(format.height) === selectedVideo) ?? null;

  useEffect(() => {
    if (video?.formats.length) {
      const preferred = video.formats.find((format) => format.height === 1080) ?? video.formats[0];
      setSelectedVideo(String(preferred.height));
    }
  }, [video]);

  const inspect = useCallback(
    async (raw?: string) => {
      const target = (raw ?? url).trim();
      if (!target) {
        setError("Paste a YouTube link first.");
        inputRef.current?.focus();
        return;
      }
      setPhase("inspecting");
      setError(null);
      setVideo(null);
      try {
        const response = await fetch("/api/inspect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: target }),
        });
        const data = (await response.json()) as { video?: VideoSummary; error?: string };
        if (!response.ok || !data.video) {
          setError(data.error ?? "Could not read that video.");
          setPhase("idle");
          return;
        }
        setVideo(data.video);
        setUrl(target);
        setPhase("loaded");
      } catch {
        setError("Network error while contacting the server.");
        setPhase("idle");
      }
    },
    [url],
  );

  const startDownload = useCallback(async () => {
    if (!video) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);

    const payload =
      mode === "video"
        ? {
            url: video.url,
            kind: "video" as const,
            quality: selectedVideo || "1080",
            container: "mp4",
          }
        : {
            url: video.url,
            kind: "audio" as const,
            quality: selectedAudioOption?.bitrateKbps ?? 320,
            container: selectedAudioOption?.container ?? "mp3",
          };

    try {
      const response = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as { job?: JobDto; error?: string };
      if (!response.ok || !data.job) {
        setError(data.error ?? "Could not start the download.");
        return;
      }
      setJobs((current) => [data.job as JobDto, ...current]);
      void refreshJobs();
    } catch {
      setError("Network error while starting the download.");
    } finally {
      setSubmitting(false);
    }
  }, [mode, refreshJobs, selectedAudioOption, selectedVideo, video]);

  const retryJob = useCallback(
    async (job: JobDto) => {
      setNotice(null);
      setError(null);
      setSubmitting(true);
      try {
        const response = await fetch("/api/jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: job.sourceUrl,
            kind: job.kind,
            quality: job.quality,
            container: job.container,
          }),
        });
        const data = (await response.json()) as { job?: JobDto; error?: string };
        if (!response.ok || !data.job) {
          setError(data.error ?? "Could not restart that download.");
          return;
        }
        setJobs((current) => [data.job as JobDto, ...current]);
        void refreshJobs();
      } catch {
        setError("Network error while restarting the download.");
      } finally {
        setSubmitting(false);
      }
    },
    [refreshJobs],
  );

  const removeJob = useCallback(async (id: string) => {
    setJobs((current) => current.filter((job) => job.id !== id));
    try {
      await fetch(`/api/jobs/${id}`, { method: "DELETE" });
    } catch {
      // ignore
    }
  }, []);

  const copyLink = useCallback(async (job: JobDto) => {
    if (!job.fileUrl) return;
    try {
      const absolute = new URL(job.fileUrl, window.location.origin).href;
      await navigator.clipboard.writeText(absolute);
      setCopied(job.id);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setNotice("Clipboard access was blocked by the browser.");
    }
  }, []);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-24 sm:px-6">
      <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5 shadow-2xl shadow-black/40 backdrop-blur-xl sm:p-7">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void inspect();
          }}
          className="flex flex-col gap-3 sm:flex-row"
        >
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg">🔗</span>
            <input
              ref={inputRef}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
              spellCheck={false}
              className="w-full rounded-2xl border border-white/10 bg-black/40 py-4 pl-11 pr-4 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-rose-400/60 focus:ring-4 focus:ring-rose-500/15 sm:text-base"
            />
            {url ? (
              <button
                type="button"
                onClick={() => {
                  setUrl("");
                  setVideo(null);
                  setPhase("idle");
                  setError(null);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/10 px-2 py-1 text-xs text-slate-300 hover:bg-white/20"
              >
                clear
              </button>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={phase === "inspecting"}
            className="rounded-2xl bg-gradient-to-r from-rose-500 to-orange-500 px-7 py-4 text-sm font-semibold text-white shadow-lg shadow-rose-900/40 transition hover:from-rose-400 hover:to-orange-400 disabled:cursor-not-allowed disabled:opacity-60 sm:text-base"
          >
            {phase === "inspecting" ? "Fetching…" : "Get formats"}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span className="text-slate-500">Try:</span>
          <button
            type="button"
            onClick={() => void inspect("https://www.youtube.com/watch?v=aqz-KE-bpKQ")}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 transition hover:border-rose-400/40 hover:text-rose-200"
          >
            Big Buck Bunny (CC)
          </button>
          <button
            type="button"
            onClick={() => void inspect("https://www.youtube.com/watch?v=b7RS5XtBkjs")}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 transition hover:border-rose-400/40 hover:text-rose-200"
          >
            Sintel (CC)
          </button>
          <span className="ml-auto flex items-center gap-3">
            <span className={`flex items-center gap-1.5 ${ytDlpVersion ? "text-emerald-300" : "text-rose-300"}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              yt-dlp {ytDlpVersion ? ytDlpVersion.split("+")[0] : "missing"}
            </span>
            <span className={`flex items-center gap-1.5 ${ffmpegAvailable ? "text-emerald-300" : "text-amber-300"}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              ffmpeg {ffmpegAvailable ? "ready" : "unavailable"}
            </span>
          </span>
        </div>

        {error ? (
          <p className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            {error}
          </p>
        ) : null}

        {notice ? (
          <p className="mt-4 rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-100">
            {notice}
          </p>
        ) : null}

        {publicUrl ? (
          <div className="mt-4 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100">
            <p className="font-semibold">Public URL is live — open this in a normal browser tab:</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <code className="rounded bg-black/40 px-2 py-1 text-xs text-emerald-200">{publicUrl}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(publicUrl).catch(() => {})}
                className="rounded-lg bg-white/10 px-2 py-1 text-xs text-emerald-100 hover:bg-white/20"
              >
                copy
              </button>
              <a
                href={publicUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg bg-emerald-500/80 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-400"
              >
                open ↗
              </a>
            </div>
            <p className="mt-1.5 text-xs text-emerald-200/80">
              In that tab, <strong>Save file</strong> downloads to your device — the frame
              restrictions that blocked it here do not apply.
            </p>
          </div>
        ) : null}

        {inFrame ? (
          <p className="mt-4 rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-xs leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-300">Note about this preview:</span> the app is
            running inside an embedded frame whose sandbox blocks pop-ups to the sandbox host and
            downloads started from script. When a job finishes, use{" "}
            <span className="font-semibold text-slate-300">Save file</span> (a direct link click) or
            open the <span className="font-semibold text-slate-300">download page</span>, which also
            plays the media inline so you can verify it.
          </p>
        ) : null}
      </section>

      {video ? (
        <section className="mt-6 overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] shadow-2xl shadow-black/40 backdrop-blur-xl">
          <div className="flex flex-col gap-5 p-5 sm:flex-row sm:p-6">
            <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-2xl bg-black/60 sm:w-64">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={video.thumbnail ?? ""} alt={video.title} className="h-full w-full object-cover" />
              {video.durationSeconds ? (
                <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-1.5 py-0.5 text-xs font-medium text-white">
                  {formatDuration(video.durationSeconds)}
                </span>
              ) : null}
            </div>

            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold leading-snug text-white sm:text-xl">{video.title}</h2>
              <p className="mt-1 text-sm text-slate-400">
                {video.channel ?? "Unknown channel"}
                {video.viewCount
                  ? ` · ${Intl.NumberFormat("en", { notation: "compact" }).format(video.viewCount)} views`
                  : ""}
              </p>
              <p className="mt-1 text-xs text-slate-500">Video ID {video.id}</p>

              <div className="mt-4 inline-flex rounded-xl border border-white/10 bg-black/30 p-1">
                <button
                  type="button"
                  onClick={() => setMode("video")}
                  className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                    mode === "video"
                      ? "bg-rose-500 text-white shadow shadow-rose-900/40"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  🎬 Video
                </button>
                <button
                  type="button"
                  onClick={() => setMode("audio")}
                  className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                    mode === "audio"
                      ? "bg-rose-500 text-white shadow shadow-rose-900/40"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  🎧 Audio
                </button>
              </div>
            </div>
          </div>

          <div className="border-t border-white/10 bg-black/20 p-5 sm:p-6">
            {mode === "video" ? (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Choose a resolution
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {video.formats.map((format) => {
                    const active = String(format.height) === selectedVideo;
                    return (
                      <button
                        key={format.itag}
                        type="button"
                        onClick={() => setSelectedVideo(String(format.height))}
                        className={`rounded-2xl border p-3 text-left transition ${
                          active
                            ? "border-rose-400/70 bg-rose-500/10 shadow-lg shadow-rose-900/20"
                            : "border-white/10 bg-white/[0.03] hover:border-white/25"
                        }`}
                      >
                        <div className="flex items-baseline justify-between">
                          <span className="text-base font-semibold text-white">
                            {format.label}
                            {format.fps && format.fps > 30 ? format.fps : ""}
                          </span>
                          <span className="text-[10px] uppercase text-slate-400">{format.ext}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">
                          {formatSize(format.filesize)}
                          {format.codec ? ` · ${format.codec}` : ""}
                        </p>
                        {format.needsMerge ? (
                          <p className="mt-1 text-[10px] text-amber-300/80">video + audio merge</p>
                        ) : (
                          <p className="mt-1 text-[10px] text-emerald-300/70">single file</p>
                        )}
                      </button>
                    );
                  })}
                  {!video.formats.length ? (
                    <p className="col-span-full rounded-xl border border-white/10 bg-white/[0.02] p-4 text-sm text-slate-400">
                      No downloadable video streams were reported for this video.
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Choose an audio format
                </p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {audioOptions.map((option) => {
                    const active = option.id === selectedAudio;
                    const blocked = option.requiresFfmpeg && !ffmpegAvailable;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        disabled={blocked}
                        onClick={() => setSelectedAudio(option.id)}
                        className={`rounded-2xl border p-3 text-left transition ${
                          active
                            ? "border-rose-400/70 bg-rose-500/10 shadow-lg shadow-rose-900/20"
                            : "border-white/10 bg-white/[0.03] hover:border-white/25"
                        } ${blocked ? "cursor-not-allowed opacity-40" : ""}`}
                      >
                        <div className="flex items-baseline justify-between">
                          <span className="text-sm font-semibold text-white">{option.label}</span>
                          <span className="text-[10px] uppercase text-slate-400">{option.ext}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">
                          {blocked ? "Needs FFmpeg on the server" : option.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void startDownload()}
              disabled={submitting}
              className="mt-5 w-full rounded-2xl bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 px-6 py-4 text-sm font-semibold text-white shadow-lg shadow-indigo-900/40 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 sm:text-base"
            >
              {submitting
                ? "Starting…"
                : mode === "video"
                  ? `Download ${selectedVideoFormat ? `${selectedVideoFormat.label} MP4` : "MP4"}`
                  : `Download ${selectedAudioOption?.label ?? "audio"}`}
            </button>
            <p className="mt-2 text-center text-xs text-slate-500">
              Files are kept on the server for 6 hours and can be saved again at any time.
            </p>
          </div>
        </section>
      ) : null}

      {activeJobs.length ? (
        <section className="mt-8">
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">
            Your downloads
          </h3>
          <div className="space-y-3">
            {activeJobs.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                onRemove={removeJob}
                onRetry={retryJob}
                onCopyLink={copyLink}
                copied={copied === job.id}
                retrying={submitting}
              />
            ))}
          </div>
        </section>
      ) : null}

      {historyJobs.length ? (
        <section className="mt-8">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">History</h3>
            <span className="text-xs text-slate-500">server copies are removed after 6 hours</span>
          </div>
          <div className="space-y-3">
            {historyJobs.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                onRemove={removeJob}
                onRetry={retryJob}
                onCopyLink={copyLink}
                copied={copied === job.id}
                retrying={submitting}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

type JobRowProps = {
  job: JobDto;
  onRemove: (id: string) => void;
  onRetry: (job: JobDto) => void | Promise<void>;
  onCopyLink: (job: JobDto) => void | Promise<void>;
  copied: boolean;
  retrying: boolean;
};

function JobRow({ job, onRemove, onRetry, onCopyLink, copied, retrying }: JobRowProps) {
  const meta = STATUS_META[job.status];
  const active = ACTIVE_STATES.includes(job.status);
  const total = job.totalBytes ?? null;
  const done = job.downloadedBytes ?? null;
  const dead = job.status === "expired" || job.status === "error";
  const savePageUrl = `/save/${job.id}`;
  const isAudio = job.kind === "audio";

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 backdrop-blur">
      <div className="flex items-start gap-3">
        <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-xl bg-black/50">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={job.thumbnail ?? ""} alt="" className="h-full w-full object-cover" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ${meta.className}`}
            >
              {meta.label}
            </span>
            <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] uppercase text-slate-300">
              {job.kind === "video"
                ? `${job.quality}p ${job.container}`
                : `${job.container} ${job.quality}k`}
            </span>
          </div>
          <p className="mt-1 truncate text-sm font-medium text-white">{job.title}</p>

          {active ? (
            <div className="mt-2">
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full ${
                    job.status === "processing"
                      ? "shimmer bg-amber-400/40"
                      : "bg-gradient-to-r from-rose-500 to-orange-400"
                  }`}
                  style={{ width: `${Math.max(job.progress, 3)}%` }}
                />
              </div>
              <div className="mt-1 flex flex-wrap justify-between gap-x-4 gap-y-1 text-[11px] text-slate-400">
                <span>
                  {job.stage ?? "Working"} · {job.progress.toFixed(1)}%
                </span>
                <span>
                  {formatBytes(done)} {total ? `/ ${formatBytes(total)}` : ""}
                  {job.speed ? ` · ${job.speed}` : ""}
                  {job.etaSeconds ? ` · ETA ${formatDuration(job.etaSeconds)}` : ""}
                </span>
              </div>
            </div>
          ) : (
            <p className="mt-1 text-xs text-slate-400">
              {job.error
                ? job.error
                : job.status === "ready"
                  ? `${formatBytes(job.fileSize)} · ready to save`
                  : job.status === "expired"
                    ? "Server copy expired — run it again"
                    : job.downloadCount > 0
                      ? `Saved ${job.downloadCount}×`
                      : "Nothing to download"}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          {job.status === "ready" && job.fileUrl ? (
            <>
              {/* A real, user-clicked link: no script, no target, no rel.
                  This is the most permissive download path in a sandboxed frame. */}
              <a
                href={job.fileUrl}
                download
                className="rounded-xl bg-emerald-500/90 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-emerald-900/30 transition hover:bg-emerald-400"
              >
                Save file
              </a>
              <a
                href={savePageUrl}
                className="rounded-xl border border-white/15 px-3 py-1.5 text-[11px] text-slate-300 transition hover:border-emerald-400/60 hover:text-white"
              >
                {isAudio ? "Play / download page ↗" : "Download page ↗"}
              </a>
              <button
                type="button"
                onClick={() => void onCopyLink(job)}
                className="rounded-xl border border-white/10 px-3 py-1.5 text-[11px] text-slate-400 transition hover:border-white/30 hover:text-white"
              >
                {copied ? "Copied ✓" : "Copy link"}
              </button>
            </>
          ) : null}

          {dead ? (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void onRetry(job)}
              className="rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {retrying ? "Restarting…" : "Retry"}
            </button>
          ) : null}

          {job.status === "canceled" ? (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void onRetry(job)}
              className="rounded-xl border border-white/15 px-3 py-2 text-xs text-slate-300 transition hover:border-indigo-400/60 hover:text-white disabled:opacity-50"
            >
              Run again
            </button>
          ) : null}

          {active ? (
            <button
              type="button"
              onClick={() => void onRemove(job.id)}
              className="rounded-xl border border-white/10 px-3 py-2 text-xs text-slate-300 transition hover:border-rose-400/50 hover:text-rose-200"
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onRemove(job.id)}
              className="rounded-xl border border-white/10 px-3 py-2 text-xs text-slate-400 transition hover:border-white/30 hover:text-white"
            >
              Remove
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
