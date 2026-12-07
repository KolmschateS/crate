import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Likes stay local (wantlist.json); nothing is written to Discogs. */
export async function PUT(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = (await readBody(req)) as { id?: unknown; liked?: unknown } | undefined;
  if (typeof b?.id !== "string" || !/^\d{1,20}$/.test(b.id) || typeof b.liked !== "boolean") return json({ error: "body must be {id: release id, liked: boolean}" }, 400);
  const r = await runCrate("wantlist-like", { stdin: JSON.stringify({ id: b.id, liked: b.liked }) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json({ ok: true }) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not save the like" }, 400);
}
