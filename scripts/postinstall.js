#!/usr/bin/env node
/**
 * Downloads a self-contained yt-dlp binary at install time.
 *
 * Why: `bin/yt-dlp` is a Python zipapp, so it needs a Python interpreter on the
 * host. Free hosts often ship a bare Node image with no Python, which would
 * break the app. yt-dlp also publishes PyInstaller builds that bundle their own
 * interpreter, so downloading one removes the Python requirement entirely.
 *
 * Runs automatically after `npm install`. Never fails the install: if the
 * download doesn't work we simply fall back to the zipapp in bin/ (or system
 * PATH), which the resolver in src/lib/binaries.ts handles.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");

// Platform assets published by yt-dlp. Anything unlisted falls back to the
// Python zipapp that is already committed to the repo.
const ASSETS = {
  "linux-x64": "yt-dlp_linux",
  "linux-arm64": "yt-dlp_linux_aarch64",
  "darwin-x64": "yt-dlp_macos",
  "darwin-arm64": "yt-dlp_macos",
  "win32-x64": "yt-dlp.exe",
};

const platform = `${process.platform}-${process.arch}`;
const asset = ASSETS[platform];

if (!asset) {
  console.log(`[postinstall] no standalone yt-dlp asset for ${platform}; using bin/yt-dlp zipapp`);
  process.exit(0);
}

const outDir = path.join(__dirname, "..", "bin");
const outFile = path.join(outDir, platform === "win32-x64" ? "yt-dlp-standalone.exe" : "yt-dlp-standalone");

// Skip if we already have it and it is a plausible binary.
try {
  const stat = fs.statSync(outFile);
  if (stat.size > 5_000_000) {
    console.log(`[postinstall] standalone yt-dlp already present (${(stat.size / 1e6).toFixed(1)} MB)`);
    process.exit(0);
  }
} catch {
  // not present yet — continue
}

const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;

function download(target) {
  return new Promise((resolve, reject) => {
    const request = (href) => {
      https
        .get(href, { headers: { "User-Agent": "grabtube-postinstall" } }, (response) => {
          // Follow GitHub's redirects to the CDN.
          if (
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location
          ) {
            request(response.headers.location);
            response.resume();
            return;
          }
          if (response.statusCode !== 200) {
            response.resume();
            reject(new Error(`HTTP ${response.statusCode} for ${href}`));
            return;
          }
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () => resolve(Buffer.concat(chunks)));
          response.on("error", reject);
        })
        .on("error", reject);
    };
    request(target);
  });
}

(async () => {
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const tmpFile = `${outFile}.download`;

    console.log(`[postinstall] fetching standalone yt-dlp for ${platform} …`);
    const buffer = await download(url);

    if (buffer.length < 5_000_000) {
      throw new Error(`downloaded file too small (${buffer.length} bytes)`);
    }

    fs.writeFileSync(tmpFile, buffer);
    fs.chmodSync(tmpFile, 0o755);

    // Sanity check: the binary must actually execute and report a version.
    const { execFileSync } = require("node:child_process");
    const version = execFileSync(tmpFile, ["--version"], { encoding: "utf8", timeout: 60_000 }).trim();

    fs.renameSync(tmpFile, outFile);
    console.log(
      `[postinstall] standalone yt-dlp ${version} installed (${(buffer.length / 1e6).toFixed(1)} MB, no Python needed)`,
    );
  } catch (error) {
    // Non-fatal: the app falls back to the committed Python zipapp.
    console.warn(
      `[postinstall] could not install standalone yt-dlp (${error.message}); ` +
        "falling back to bin/yt-dlp (requires Python on the host)",
    );
    try {
      fs.rmSync(`${outFile}.download`, { force: true });
    } catch {
      // ignore
    }
  }
})();
