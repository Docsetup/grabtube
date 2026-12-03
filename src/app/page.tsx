import Downloader from "@/components/Downloader";
import { binariesAvailable } from "@/lib/binaries";

export const dynamic = "force-dynamic";

const steps = [
  {
    title: "1 · Paste the link",
    body: "Any youtube.com/watch, youtu.be, /shorts or /embed URL works.",
    icon: "🔗",
  },
  {
    title: "2 · Pick a format",
    body: "MP4 up to 4K, or MP3 / M4A / Opus / WAV audio at the bitrate you want.",
    icon: "🎛️",
  },
  {
    title: "3 · Save the file",
    body: "The server downloads and muxes it, then streams it to your browser.",
    icon: "💾",
  },
];

const features = [
  { icon: "🎬", title: "Full video", text: "Separate video and audio streams are merged back into a single MP4 with FFmpeg." },
  { icon: "🎧", title: "Audio extraction", text: "Convert to MP3 320/192/128 kbps, keep the original AAC or Opus track, or export WAV." },
  { icon: "📊", title: "Live progress", text: "Percentage, size, speed and ETA are polled from the job running on the server." },
  { icon: "🗂️", title: "Job history", text: "Every job is stored in PostgreSQL so you can re-save a finished file for 90 minutes." },
];

export default function Home() {
  const binaries = binariesAvailable();

  return (
    <main className="relative">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-6 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-rose-500 to-orange-500 text-lg shadow-lg shadow-rose-900/40">
            ⬇
          </span>
          <div>
            <p className="text-base font-semibold tracking-tight text-white">GrabTube</p>
            <p className="text-[11px] text-slate-400">video &amp; audio downloader</p>
          </div>
        </div>
        <a
          href="#how"
          className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs text-slate-300 transition hover:border-rose-400/40 hover:text-white"
        >
          How it works
        </a>
      </header>

      <section className="mx-auto w-full max-w-5xl px-4 pb-8 pt-6 text-center sm:px-6 sm:pt-10">
        <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-300">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
          Powered by yt-dlp + FFmpeg, running server side
        </span>
        <h1 className="mt-5 text-4xl font-bold leading-[1.05] tracking-tight text-white sm:text-6xl">
          Save YouTube as
          <span className="bg-gradient-to-r from-rose-400 via-orange-300 to-amber-300 bg-clip-text text-transparent">
            {" "}
            video or audio
          </span>
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm text-slate-300 sm:text-base">
          Paste a link, choose your quality and grab an MP4 — or strip it down to a clean MP3
          in one click. No pop-ups, no installer, no browser extension.
        </p>
      </section>

      <Downloader
        ffmpegAvailable={binaries.ffmpeg}
        ytDlpVersion={binaries.ytDlpVersion}
      />

      <section id="how" className="mx-auto w-full max-w-5xl px-4 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-3">
          {steps.map((step) => (
            <div
              key={step.title}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur"
            >
              <span className="text-2xl">{step.icon}</span>
              <h3 className="mt-3 text-sm font-semibold text-white">{step.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{step.body}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {features.map((feature) => (
            <div
              key={feature.title}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-black/40 text-lg">
                  {feature.icon}
                </span>
                <h3 className="text-sm font-semibold text-white">{feature.title}</h3>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">{feature.text}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 rounded-2xl border border-sky-400/20 bg-sky-400/[0.06] p-5 text-xs leading-relaxed text-sky-100/90">
          <p className="font-semibold text-sky-200">Getting the file onto your device</p>
          <p className="mt-1">
            <strong>Save file</strong> is a plain, directly-clicked download link — no pop-ups and no
            script involvement, which is what the embedded preview allows. If your browser shows{" "}
            <em>&quot;preview only available in arena code&quot;</em> or &quot;refused to
            connect&quot;, that is the sandbox refusing traffic from outside the embedded frame, not
            a broken download: those links only resolve inside the preview. Use{" "}
            <strong>Play / download page</strong> to listen inline (proving the media is intact) or
            to re-open the download link, and note that the server keeps finished files for 6 hours.
            Running the same code outside the frame — on your own machine with{" "}
            <code>npm run dev</code> — saves files with no restrictions.
          </p>
        </div>

        <div className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-400/[0.06] p-5 text-xs leading-relaxed text-amber-100/90">
          <p className="font-semibold text-amber-200">Use it responsibly</p>
          <p className="mt-1">
            Downloading content you did not create may breach YouTube&apos;s Terms of Service and
            copyright law depending on where you live. Use GrabTube for your own uploads, for
            material published under a permissive licence (such as Creative Commons, like the
            sample links above), or where you otherwise have permission from the rights holder.
            GrabTube does not host or cache media beyond the short-lived job files described above.
          </p>
        </div>
      </section>

      <footer className="mx-auto mt-10 w-full max-w-5xl px-4 pb-10 text-center text-xs text-slate-500 sm:px-6">
        Built with Next.js, Drizzle ORM + PostgreSQL, yt-dlp and FFmpeg.
      </footer>
    </main>
  );
}
