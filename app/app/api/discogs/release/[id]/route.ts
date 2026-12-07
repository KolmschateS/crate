import { errorText, parseJson, runCrate } from "@/lib/server/crate";
import { guard, json } from "@/lib/server/http";
import { readReleases } from "@/lib/server/records";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const ID = /^\d{1,20}$/;
const BAD_ID = { error: "id must be a Discogs release id" };

/** A cached tracklist from releases.json; never calls Discogs. */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!ID.test(id)) return json(BAD_ID, 400);
  const cached = (await readReleases())[id];
  return cached ? json(cached) : json({ error: "Tracklist not loaded yet" }, 404);
}

/** A release's tracklist: from releases.json, else fetched once from Discogs by the engine (which caches it). */
export async function POST(req: Request, { params }: Ctx) {
  const bad = guard(req);
  if (bad) return bad;
  const { id } = await params;
  if (!ID.test(id)) return json(BAD_ID, 400);
  const cached = (await readReleases())[id];
  if (cached) return json(cached);
  const r = await runCrate("discogs-release", { args: [id] });
  const out = parseJson(r.stdout);
  if (r.code === 0 && out && !("error" in out)) return json(out);
  return json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, 502);
}
