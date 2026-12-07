import { errorText, parseJson, runCrate } from "@/lib/server/crate";
import { json } from "@/lib/server/http";
import { readReleases } from "@/lib/server/records";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A release's tracklist: from releases.json, else fetched once from Discogs by the engine (which caches it). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return json({ error: "id must be a Discogs release id" }, 400);
  const cached = (await readReleases())[id];
  if (cached) return json(cached);
  const r = await runCrate("discogs-release", { args: [id] });
  const out = parseJson(r.stdout);
  if (r.code === 0 && out && !("error" in out)) return json(out);
  return json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, 502);
}
