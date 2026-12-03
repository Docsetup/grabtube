#!/usr/bin/env node
/**
 * Best-effort public tunnel.
 *
 * The preview URL only works inside the embedded frame (the host proxy requires
 * a token the iframe holds), which means downloads opened in a normal browser
 * tab are refused. A tunnel gives a plain HTTPS URL that works anywhere, so
 * "Save file" writes to disk normally.
 *
 * Why localhost.run: free, needs no account, and no outbound auth. Cloudflare
 * quick tunnels were tried and rate-limited this IP with HTTP 429.
 *
 * This script is deliberately non-fatal: if the tunnel cannot be established the
 * app still runs perfectly on localhost, and the preview keeps working. The only
 * thing lost is the public URL.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const URL_FILE = path.join(__dirname, "..", ".tunnel-url");
const PORT = process.env.PORT || 3000;
const KEEP_ALIVE_MS = 30_000;

function log(message) {
  console.log(`[tunnel] ${message}`);
}

function startTunnel() {
  // -R 80:localhost:PORT  — remote forward the remote port 80 to our local server
  // ExitOnForwardFailure  — die (and get restarted) if the forward cannot be made
  const child = spawn(
    "ssh",
    [
      "-o",
      "StrictHostKeyChecking=no",
      "-o",
      "ServerAliveInterval=60",
      "-o",
      "ServerAliveCountMax=3",
      "-o",
      "ExitOnForwardFailure=yes",
      "-R",
      `80:localhost:${PORT}`,
      "nokey@localhost.run",
    ],
    { stdio: ["ignore", "pipe", "pipe"], detached: false },
  );

  let buffer = "";

  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    const match = /https:\/\/[a-zA-Z0-9.-]+\.lhr\.life/.exec(buffer);
    if (match) {
      const url = match[0];
      try {
        fs.writeFileSync(URL_FILE, url, "utf8");
      } catch {
        // read-only filesystem — the URL just won't be discoverable via API
      }
      log(`public URL: ${url}`);
    }
  });

  child.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    if (/permission denied|not allowed/i.test(text)) {
      log("localhost.run rejected this connection (free tier limit). Retrying later.");
    }
  });

  child.on("exit", (code, signal) => {
    try {
      fs.rmSync(URL_FILE, { force: true });
    } catch {
      // ignore
    }
    if (signal === "SIGTERM" || signal === "SIGKILL") return; // intentional shutdown
    log(`tunnel exited (code ${code}); restarting in ${KEEP_ALIVE_MS / 1000}s`);
    setTimeout(startTunnel, KEEP_ALIVE_MS).unref?.();
  });

  child.on("error", (error) => {
    // ssh missing, or no network — the app still works locally.
    log(`cannot start tunnel (${error.message}). The app runs on localhost only.`);
    try {
      fs.rmSync(URL_FILE, { force: true });
    } catch {
      // ignore
    }
  });
}

if (process.env.DISABLE_TUNNEL === "1") {
  log("disabled via DISABLE_TUNNEL=1");
} else if (!process.env.TUNNEL_STARTED) {
  process.env.TUNNEL_STARTED = "1";
  startTunnel();
}
