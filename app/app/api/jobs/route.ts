import { guard, json, readBody } from "@/lib/server/http";
import { JOB_TYPES, startJob } from "@/lib/server/jobs";
import type { JobType } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const type = ((await readBody(req)) as { type?: unknown } | undefined)?.type;
  if (!JOB_TYPES.includes(type as JobType)) return json({ error: "type must be scan, index, apply, lookup or research" }, 400);
  const r = await startJob(type as JobType);
  return "job" in r ? json(r.job, 202) : json({ error: r.error, id: r.id }, r.status);
}
