import path from "node:path";
import { paths, readJson } from "@/lib/server/config";
import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";
import type { GigMeta } from "@/lib/gig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const folderId = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 200;
const ids = (v: unknown) => Array.isArray(v) && v.length <= 500 && v.every((i) => typeof i === "string" && i.length <= 200);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** `?id=<folder id>`: that gig folder's sidecar entry in gigs.json ({gig: null} when it has none). Without id: what
 * Claude sees when it reads a gig description: tag names, the BPM range and past gig names and dates. */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    const file = path.join(path.dirname((await paths()).state), "gigs.json");
    const gigs = (await readJson<{ gigs?: Record<string, GigMeta> }>(file))?.gigs ?? {};
    return json({ gig: Object.hasOwn(gigs, id) ? gigs[id] : null });
  }
  const r = await runCrate("gig-context");
  const out = parseJson(r.stdout);
  return r.code === 0 && out ? json(out) : json({ error: "The engine could not read the library" }, 500);
}

/** Plans the gig for playlist folder `id` from {constraints, id, description?}: a new folder (a tmp: id the ops will
 * create) or again around the locked tracks of an existing one. Answers the planned rows; the page queues the ops. */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = ((await readBody(req)) ?? {}) as Record<string, unknown>;
  const error = !isObj(b.constraints) ? "The gig constraints are missing"
    : !folderId(b.id) ? "Pick the playlist folder to plan into"
    : b.description !== undefined && !(typeof b.description === "string" && b.description.length <= 1000) ? "Keep the description under 1000 characters" : null;
  if (error) return json({ error }, 400);
  const body = { constraints: b.constraints, id: b.id, ...(b.description !== undefined ? { description: b.description } : {}) };
  const r = await runCrate("gig-build", { stdin: JSON.stringify(body) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json(out) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not plan the gig" }, 400);
}

/** Saves a gig folder's locks, swapped-out tracks or picks ({id, locked?, excluded?, picks?}) in its sidecar entry. */
export async function PUT(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = ((await readBody(req)) ?? {}) as Record<string, unknown>;
  if (!folderId(b.id) || (b.locked !== undefined && !ids(b.locked)) || (b.excluded !== undefined && !ids(b.excluded)) || (b.picks !== undefined && !isObj(b.picks))) {
    return json({ error: "body must be {id, locked?: [id], excluded?: [id], picks?: {id: {why, alts}}}" }, 400);
  }
  const body = Object.fromEntries((["id", "locked", "excluded", "picks"] as const).flatMap((k) => (b[k] !== undefined ? [[k, b[k]]] : [])));
  const r = await runCrate("gig-save", { stdin: JSON.stringify(body) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json({ ok: true }) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not save the gig" }, 400);
}
