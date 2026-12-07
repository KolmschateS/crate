import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";
import { engineGet, validId } from "@/lib/server/sound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Family outliers and missing style tags, minus the ignored ones. */
export async function GET() {
  return engineGet("tagcheck");
}

/** Hides one tag check item ({id, kind, tag}) so it does not come back; kept in tagcheck.json. */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = (await readBody(req)) as { id?: unknown; kind?: unknown; tag?: unknown } | undefined;
  const id = typeof b?.id === "string" ? b.id : null;
  const tag = typeof b?.tag === "string" && b.tag.length <= 100 ? b.tag : "";
  if (!validId(id) || (b?.kind !== "outlier" && b?.kind !== "missing") || !tag) {
    return json({ error: "body must be {id, kind: outlier|missing, tag}" }, 400);
  }
  const r = await runCrate("tagcheck-ignore", { stdin: JSON.stringify({ id, kind: b.kind, tag }) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json({ ok: true }) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not ignore the item" }, 400);
}
