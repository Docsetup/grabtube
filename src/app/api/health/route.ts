import { pingDatabase } from "@/db";
import { binariesAvailable } from "@/lib/binaries";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const dbUp = await pingDatabase();
    const binaries = binariesAvailable();
    return Response.json({ ok: dbUp, database: dbUp, ...binaries });
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }
}
