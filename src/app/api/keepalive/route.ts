import { pingDatabase } from "@/db";
import { binariesAvailable } from "@/lib/binaries";
import { activeJobIds, runningCount } from "@/lib/jobRunner";

export const dynamic = "force-dynamic";

/**
 * Keep-alive probe.
 *
 * Free hosts put idle services to sleep (Render: 15 minutes, Hugging Face
 * Spaces: 48 hours). A sleeping instance can't serve downloads, and on wake the
 * in-flight job list is lost. Pinging this endpoint on a schedule keeps the
 * process warm so the service stays reachable.
 *
 * Point a free cron service (cron-job.org, uptimerobot.com) at:
 *     https://YOUR-APP/api/keepalive
 * every 10-14 minutes. It also self-pings when it renders, which is enough to
 * hold the process up on hosts that allow outbound requests.
 */
export async function GET() {
  const [database] = await Promise.all([pingDatabase().catch(() => false)]);
  const binaries = binariesAvailable();

  const payload = {
    ok: database,
    database,
    ytDlp: binaries.ytDlp,
    ffmpeg: binaries.ffmpeg,
    running: runningCount(),
    activeJobs: activeJobIds().length,
    time: new Date().toISOString(),
  };

  return Response.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
