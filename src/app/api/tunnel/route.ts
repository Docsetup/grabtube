import fs from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

/**
 * Reports this instance's public tunnel URL, if one is running.
 *
 * The tunnel is started best-effort by scripts/start-tunnel.js (wired into
 * `npm start`) and writes its URL to .tunnel-url. When it isn't available the
 * app still works on localhost and inside the preview — this endpoint just
 * reports that there is no public URL right now.
 */
export async function GET() {
  const file = path.join(process.cwd(), ".tunnel-url");

  let url: string | null = null;
  try {
    const contents = (await fs.readFile(file, "utf8")).trim();
    if (/^https:\/\/[a-zA-Z0-9.-]+\.lhr\.life$/.test(contents)) url = contents;
  } catch {
    // no tunnel running
  }

  return Response.json(
    {
      online: Boolean(url),
      url,
      note: url
        ? "This is a plain HTTPS URL. Open it in a normal browser tab and Save file will write to your disk."
        : "No public tunnel is running. The app still works on localhost and in the preview.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
