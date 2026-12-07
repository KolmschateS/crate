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
  if (type === "map") {
    if (key !== "sound" && key !== "tags") return json({ error: "key must be the map mode: sound or tags" }, 400);
  } else if (type === "gigparse") {
    if (typeof key !== "string" || !key.trim() || key.length > 1000) return json({ error: "key must be the gig description (1–1000 characters)" }, 400);
  } else if (type === "setExport") {
    if (typeof key !== "string" || !/^[a-z0-9]{1,32}$/.test(key)) return json({ error: "key must be a set id" }, 400);
  } else if (key !== undefined && !(type === "bandcampDownload" && typeof key === "string" && /^[at]\d+$/.test(key))) {
    return json({ error: "key must be a Bandcamp purchase key like a123" }, 400);
  }
  const args =
    type === "map" ? ["--mode", key as string] : type === "setExport" ? ["--id", key as string] : type === "gigparse" ? [key as string] : type === "bandcampDownload" ? (key ? ["--key", key as string] : ["--missing"]) : [];
  const r = await startJob(type as JobType, args);
  return "job" in r ? json(r.job, 202) : json({ error: r.error, id: r.id }, r.status);
}
