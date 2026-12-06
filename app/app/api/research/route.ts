import { guard, json } from "@/lib/server/http";
import { startJob } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts the Claude research run as a background job; poll it via /api/jobs/:id. */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const r = await startJob("research");
  return "job" in r ? json(r.job, 202) : json({ error: r.error, id: r.id }, r.status);
}
