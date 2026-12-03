import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Resolves the external binaries used by the downloader.
 *
 * Order of preference:
 *   1. a vendored copy inside the repository (`<cwd>/bin/...`)
 *   2. the copy shipped by the `youtube-dl-exec` / `ffmpeg-static` npm packages
 *   3. anything available on the system PATH (e.g. a pip installed yt-dlp)
 */
function firstExisting(candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return null;
}

function onPath(binary: string): string | null {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return firstExisting(
    dirs.map((dir) => path.join(dir, binary)),
  );
}

const cwd = process.cwd();

const ytDlpCandidates = [
  process.env.YTDLP_PATH ?? null,
  // Standalone (PyInstaller) build downloaded by scripts/postinstall.js.
  // Preferred because it needs no Python interpreter on the host.
  path.join(cwd, "bin", process.platform === "win32" ? "yt-dlp-standalone.exe" : "yt-dlp-standalone"),
  // Python zipapp committed to the repo — works anywhere Python 3 exists.
  path.join(cwd, "bin", "yt-dlp"),
  path.join(cwd, "node_modules", "youtube-dl-exec", "bin", "yt-dlp"),
  onPath("yt-dlp"),
  onPath("youtube-dl"),
];

const ffmpegCandidates = [
  process.env.FFMPEG_PATH ?? null,
  path.join(cwd, "bin", "ffmpeg"),
  path.join(cwd, "node_modules", "ffmpeg-static", "ffmpeg"),
  onPath("ffmpeg"),
];

let cachedYtDlp: string | null | undefined;
let cachedFfmpeg: string | null | undefined;

export function ytDlpPath(): string {
  if (cachedYtDlp === undefined) cachedYtDlp = firstExisting(ytDlpCandidates);
  if (!cachedYtDlp) {
    throw new Error(
      "yt-dlp binary is not available. Set YTDLP_PATH or install yt-dlp.",
    );
  }
  return cachedYtDlp;
}

export function ffmpegPath(): string | null {
  if (cachedFfmpeg === undefined) cachedFfmpeg = firstExisting(ffmpegCandidates);
  return cachedFfmpeg;
}

export function hasFfmpeg(): boolean {
  return ffmpegPath() !== null;
}

/** Cheap health probe used by /api/health and the UI status chips. */
export function binariesAvailable(): { ytDlp: boolean; ffmpeg: boolean; ytDlpVersion: string | null } {
  try {
    const ytDlp = ytDlpPath();
    const version = execFileSync(ytDlp, ["--version"], { encoding: "utf8" }).trim();
    return { ytDlp: true, ffmpeg: hasFfmpeg(), ytDlpVersion: version };
  } catch {
    return { ytDlp: false, ffmpeg: hasFfmpeg(), ytDlpVersion: null };
  }
}
