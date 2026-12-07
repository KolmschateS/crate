import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";
import type { QueueEntry } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const names = (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 100 && v.every((n) => typeof n === "string" && n.length <= 100));

/** The engine's stdin ({contentId: {myTags?, rating?} | null}) with only known fields, or an error message. */
function toEngine(b: unknown): Record<string, QueueEntry | null> | string {
  const err = "body must be {<content id>: {myTags?: {add?: [names], remove?: [names]}, rating?: 0–5} | null} for 1–1000 tracks";
  if (!b || typeof b !== "object" || Array.isArray(b)) return err;
  const entries = Object.entries(b as Record<string, unknown>);
  if (!entries.length || entries.length > 1000) return err;
  const out: Record<string, QueueEntry | null> = {};
  for (const [id, v] of entries) {
    if (!/^\d+$/.test(id)) return err;
    if (v === null) {
      out[id] = null;
      continue;
    }
    const o = v as { myTags?: { add?: unknown; remove?: unknown }; rating?: unknown };
    if (!o || typeof o !== "object" || Array.isArray(o)) return err;
    if (o.rating !== undefined && !(Number.isInteger(o.rating) && (o.rating as number) >= 0 && (o.rating as number) <= 5)) return err;
    if (o.myTags !== undefined && (!o.myTags || typeof o.myTags !== "object" || !names(o.myTags.add) || !names(o.myTags.remove))) return err;
    const e: QueueEntry = {};
    if (o.myTags) e.myTags = { add: (o.myTags.add as string[]) ?? [], remove: (o.myTags.remove as string[]) ?? [] };
    if (o.rating !== undefined) e.rating = o.rating as number;
    out[id] = e;
  }
  return out;
}

export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = toEngine(await readBody(req));
  if (typeof body === "string") return json({ error: body }, 400);
  const r = await runCrate("rekordbox-queue", { stdin: JSON.stringify(body) });
  const out = parseJson(r.stdout);
  if (r.code === 0 && out?.ok) return json({ ok: true, queued: out.queued });
  return json({ error: typeof out?.error === "string" ? out.error : "The engine could not queue the change" }, 400);
}
