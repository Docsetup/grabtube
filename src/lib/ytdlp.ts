import { spawn } from "node:child_process";

import { ffmpegPath, ytDlpPath } from "./binaries";
import type { AudioFormatOption, VideoFormatOption, VideoSummary } from "./types";

type RawFormat = {
  format_id?: string;
  ext?: string;
  height?: number | null;
  width?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  abr?: number | null;
  tbr?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  format_note?: string | null;
  protocol?: string | null;
};

type RawInfo = {
  id?: string;
  title?: string;
  channel?: string | null;
  uploader?: string | null;
  uploader_url?: string | null;
  channel_url?: string | null;
  duration?: number | null;
  thumbnail?: string | null;
  view_count?: number | null;
  upload_date?: string | null;
  description?: string | null;
  is_live?: boolean | null;
  live_status?: string | null;
  extractor?: string | null;
  formats?: RawFormat[];
};

export class YtDlpError extends Error {}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/** Normalises user input into a canonical watch URL + video id. */
export function parseYouTubeUrl(input: string): { url: string; videoId: string } | null {
  const raw = input.trim();
  if (!raw) return null;

  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (!YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) return null;

  let videoId: string | null = null;

  if (parsed.hostname.toLowerCase().includes("youtu.be")) {
    videoId = parsed.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (parsed.pathname === "/watch") {
    videoId = parsed.searchParams.get("v");
  } else {
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments[0] === "shorts" || segments[0] === "embed" || segments[0] === "live" || segments[0] === "v") {
      videoId = segments[1] ?? null;
    }
  }

  if (!videoId || !/^[\w-]{11}$/.test(videoId)) return null;

  return { url: `https://www.youtube.com/watch?v=${videoId}`, videoId };
}

/**
 * Optional cookies file, passed to yt-dlp as `--cookies`.
 * YouTube aggressively rate-limits (or outright blocks) datacenter and cloud IPs
 * with a "Sign in to confirm you're not a bot" challenge. Exporting cookies from
 * a signed-in browser session is the standard workaround. See the README.
 */
function cookieArgs(): string[] {
  const file = process.env.YTDLP_COOKIES_FILE;
  if (file && file.trim()) return ["--cookies", file.trim()];
  return [];
}

/**
 * Player client used for metadata (format listing).
 *
 * Defaults to tv_embedded because it was the only client that both returned
 * metadata AND delivered actual media bytes during testing on a datacenter IP
 * where other clients got HTTP 403. Falls back to the default client if it
 * fails, so a working default is never lost.
 *
 * Overridable with YTDLP_PLAYER_CLIENT for experimentation.
 */
function playerClientArgs(): string[] {
  const preferred = process.env.YTDLP_PLAYER_CLIENT?.trim();
  const client = preferred === "default" ? null : (preferred ?? "tv_embedded");
  return client ? ["--extractor-args", `youtube:player_client=${client}`] : [];
}

function runJson(args: string[], timeoutMs = 60_000): Promise<RawInfo> {
  const bin = ytDlpPath();
  return new Promise<RawInfo>((resolve, reject) => {
    const child = spawn(bin, [...cookieArgs(), ...playerClientArgs(), ...args], {
          env: process.env,
        });
    let stdout = "";
    let stderr = "";

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new YtDlpError("Timed out while reading video information."));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new YtDlpError(error.message));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new YtDlpError(friendlyError(stderr)));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as RawInfo);
      } catch {
        reject(new YtDlpError("Could not parse the video information."));
      }
    });
  });
}

function friendlyError(stderr: string): string {
  const text = stderr.trim();
  const lowered = text.toLowerCase();
  if (lowered.includes("not a bot") || lowered.includes("sign in to confirm")) {
    return "YouTube is asking this server to prove it is not a bot. This is rate limiting on the server's IP address, not a problem with the link. It usually clears on its own after a while, or you can supply a cookies file (see YTDLP_COOKIES_FILE).";
  }
  // Observed in practice: metadata still works but every media stream returns
  // 403. This is YouTube throttling the server's IP, and it gets worse the more
  // you download from a datacenter address.
  if (lowered.includes("http error 403") || lowered.includes("unable to download video data")) {
    return "YouTube is refusing to serve the media stream to this server's IP address (HTTP 403). The link and formats are fine — this is IP-level throttling that builds up on cloud/datacenter addresses. It can clear after hours or days, or you can supply a cookies file (see YTDLP_COOKIES_FILE).";
  }
  if (lowered.includes("http error 429") || lowered.includes("too many requests")) {
    return "YouTube is rate limiting this server. Wait a few minutes and try again.";
  }
  if (lowered.includes("private video")) return "This video is private and cannot be accessed.";
  if (lowered.includes("sign in to confirm your age") || lowered.includes("age")) {
    return "This video is age restricted and requires sign-in.";
  }
  if (lowered.includes("video unavailable")) return "This video is unavailable.";
  if (lowered.includes("is not a valid url")) return "That does not look like a valid YouTube link.";
  if (lowered.includes("members-only")) return "This video is members-only content.";
  const lastLine = text.split("\n").filter((line) => line.startsWith("ERROR:")).pop();
  if (lastLine) return lastLine.replace(/^ERROR:\s*/, "");
  return text.split("\n").filter(Boolean).pop() ?? "yt-dlp could not process this link.";
}

function formatSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export { formatSize };

function formatSizeOf(fmt: RawFormat): number | null {
  return fmt.filesize ?? fmt.filesize_approx ?? null;
}

function isStoryboard(fmt: RawFormat): boolean {
  if (fmt.format_note?.toLowerCase().includes("storyboard")) return true;
  if (fmt.ext === "mhtml") return true;
  if ((fmt.vcodec ?? "").startsWith("none") && (fmt.acodec ?? "") === "none" && !fmt.height) return true;
  return false;
}

function buildVideoFormats(formats: RawFormat[]): VideoFormatOption[] {
  const usable = formats.filter((fmt) => {
    if (isStoryboard(fmt)) return false;
    if ((fmt.vcodec ?? "none") === "none") return false;
    if (!fmt.height || fmt.height < 100) return false;
    const protocol = (fmt.protocol ?? "").toLowerCase();
    if (protocol.includes("mhtml")) return false;
    return true;
  });

  const byHeight = new Map<number, RawFormat[]>();
  for (const fmt of usable) {
    const key = Math.round(fmt.height ?? 0);
    byHeight.set(key, [...(byHeight.get(key) ?? []), fmt]);
  }

  const options: VideoFormatOption[] = [];
  for (const [height, group] of byHeight) {
    // Prefer mp4/h264 for compatibility, then the largest file.
    const sorted = [...group].sort((a, b) => {
      const aScore = (a.ext === "mp4" ? 2 : a.ext === "webm" ? 1 : 0) * 1_000_000_000;
      const bScore = (b.ext === "mp4" ? 2 : b.ext === "webm" ? 1 : 0) * 1_000_000_000;
      const aSize = formatSizeOf(a) ?? 0;
      const bSize = formatSizeOf(b) ?? 0;
      return bScore + bSize - (aScore + aSize);
    });
    const best = sorted[0];
    if (!best) continue;
    options.push({
      itag: best.format_id ?? String(height),
      height,
      label: `${height}p`,
      ext: best.ext ?? "mp4",
      fps: best.fps ? Math.round(best.fps) : null,
      codec: best.vcodec && best.vcodec !== "none" ? best.vcodec.split(".")[0] : null,
      filesize: formatSizeOf(best) ?? null,
      needsMerge: (best.acodec ?? "none") === "none",
    });
  }

  return options.sort((a, b) => b.height - a.height);
}

export function buildAudioOptions(formats: RawFormat[]): AudioFormatOption[] {
  const audioOnly = formats.filter((fmt) => {
    if ((fmt.vcodec ?? "none") !== "none") return false;
    if ((fmt.acodec ?? "none") === "none") return false;
    const protocol = (fmt.protocol ?? "").toLowerCase();
    if (protocol.includes("mhtml")) return false;
    return true;
  });
  const best = audioOnly.sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0))[0];
  const bestExt = best?.ext ?? "m4a";

  const options: AudioFormatOption[] = [
    {
      id: "mp3-320",
      label: "MP3 · 320 kbps",
      container: "mp3",
      ext: "mp3",
      bitrateKbps: 320,
      description: "Highest quality MP3, plays everywhere",
      requiresFfmpeg: true,
    },
    {
      id: "mp3-192",
      label: "MP3 · 192 kbps",
      container: "mp3",
      ext: "mp3",
      bitrateKbps: 192,
      description: "Great balance of size and quality",
      requiresFfmpeg: true,
    },
    {
      id: "mp3-128",
      label: "MP3 · 128 kbps",
      container: "mp3",
      ext: "mp3",
      bitrateKbps: 128,
      description: "Smallest useful MP3 file",
      requiresFfmpeg: true,
    },
    {
      id: "m4a-original",
      label: `M4A · original (${bestExt === "m4a" ? "AAC" : "remuxed"})`,
      container: "m4a",
      ext: "m4a",
      bitrateKbps: best?.abr ? Math.round(best.abr) : null,
      description: "No re-encoding, exactly as streamed",
      requiresFfmpeg: false,
    },
    {
      id: "opus-original",
      label: "Opus · original",
      container: "opus",
      ext: "opus",
      bitrateKbps: best?.abr ? Math.round(best.abr) : null,
      description: "Smallest audio at high quality (WebM/Opus)",
      requiresFfmpeg: false,
    },
    {
      id: "wav",
      label: "WAV · lossless",
      container: "wav",
      ext: "wav",
      bitrateKbps: 1411,
      description: "Uncompressed, large files for editing",
      requiresFfmpeg: true,
    },
  ];

  return options;
}

export async function inspectVideo(url: string): Promise<VideoSummary> {
  const info = await runJson([
    "--no-warnings",
    "--ignore-config",
    "--no-playlist",
    "--skip-download",
    "--no-call-home",
    "--dump-single-json",
    url,
  ]);

  if (!info.id || !info.formats?.length) {
    throw new YtDlpError("No downloadable streams were found for this video.");
  }

  const videoFormats = buildVideoFormats(info.formats);
  const audioOptions = buildAudioOptions(info.formats);

  const muxedHeights = info.formats
    .filter(
      (fmt) =>
        (fmt.vcodec ?? "none") !== "none" &&
        (fmt.acodec ?? "none") !== "none" &&
        fmt.height &&
        !isStoryboard(fmt),
    )
    .map((fmt) => Math.round(fmt.height ?? 0));

  return {
    id: info.id,
    url,
    title: info.title?.trim() || "Untitled video",
    channel: info.channel ?? info.uploader ?? null,
    channelUrl: info.channel_url ?? info.uploader_url ?? null,
    durationSeconds: info.duration ? Math.round(info.duration) : null,
    thumbnail:
      info.thumbnail ??
      (info.id ? `https://i.ytimg.com/vi/${info.id}/hqdefault.jpg` : null),
    viewCount: info.view_count ?? null,
    uploadDate: info.upload_date ?? null,
    descriptionSnippet: info.description ? info.description.split("\n").filter(Boolean)[0]?.slice(0, 220) ?? null : null,
    isLive: Boolean(info.is_live) || info.live_status === "is_live",
    formats: videoFormats,
    audio: audioOptions,
    bestMuxedHeight: muxedHeights.length ? Math.max(...muxedHeights) : null,
  };
}
