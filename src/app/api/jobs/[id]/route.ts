import { NextResponse } from "next/server";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { downloadJobs } from "@/db/schema";
import { toJobDto } from "@/lib/dto";
import { cancelJob, sweepJobs } from "@/lib/jobRunner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function load(id: string) {
  const rows = await db.select().from(downloadJobs).where(eq(downloadJobs.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  await sweepJobs();

  const row = await load(id);
  if (!row) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  return NextResponse.json({ job: toJobDto(row) });
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await load(id);
  if (!row) return NextResponse.json({ error: "Job not found." }, { status: 404 });

  if (row.status === "ready" || row.status === "error" || row.status === "expired" || row.status === "canceled") {
    await cancelJob(id);
  } else {
    await cancelJob(id);
  }

  await db.delete(downloadJobs).where(eq(downloadJobs.id, id));
  return NextResponse.json({ ok: true });
}
