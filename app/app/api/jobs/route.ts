import { guard, json, readBody } from "@/lib/server/http";
import { JOB_TYPES, startJob } from "@/lib/server/jobs";
import type { JobType } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const { type, key } = ((await readBody(req)) ?? {}) as { type?: unknown; key?: unknown };
  if (!JOB_TYPES.includes(type as JobType)) return json({ error: `type must be one of ${JOB_TYPES.join(", ")}` }, 400);
  if (key !== undefined && !(type === "bandcampDownload" && typeof key === "string" && /^[at]\d+$/.test(key))) {
    return json({ error: "key must be a Bandcamp purchase key like a123" }, 400);
  }
  const args = type === "bandcampDownload" ? (key ? ["--key", key as string] : ["--missing"]) : [];
  const r = await startJob(type as JobType, args);
  return "job" in r ? json(r.job, 202) : json({ error: r.error, id: r.id }, r.status);
}
