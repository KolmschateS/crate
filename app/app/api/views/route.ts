import { randomUUID } from "node:crypto";
import { browseParams, parseBrowse, SORTS, type Filters } from "@/lib/browse";
import { parseJson, runCrate } from "@/lib/server/crate";
import { readIndex, readQueue, readRekordbox, readViews } from "@/lib/server/data";
import { guard, json, readBody } from "@/lib/server/http";
import { queryLibrary } from "@/lib/server/library";
import { readVocab } from "@/lib/server/vocab";
import type { SavedView } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID = /^[a-z0-9-]{1,40}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function GET() {
  return json(await readViews());
}

async function store(id: string, view: SavedView | null) {
  const r = await runCrate("view", { stdin: JSON.stringify({ id, view }) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json({ ok: true, id, view }) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not save the view" }, 400);
}

/** Saves a view ({id?, name, filters, sort, exportToRekordbox}); filters are normalised through the URL form, and an
 * exported view gets a fresh snapshot of the library ids of its tracks Rekordbox has (the engine maps them to content ids;
 * POST it again to refresh). */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = await readBody(req);
  const sort = isObj(b) && isObj(b.sort) ? b.sort : null;
  if (
    !isObj(b) || (b.id !== undefined && !(typeof b.id === "string" && ID.test(b.id))) || typeof b.name !== "string" || !b.name.trim() || b.name.length > 80 ||
    !isObj(b.filters) || !sort || !SORTS.includes(sort.key as string) || !["asc", "desc"].includes(sort.dir as string) ||
    (b.exportToRekordbox !== undefined && typeof b.exportToRekordbox !== "boolean")
  ) {
    return json({ error: "body must be {id?, name (1–80), filters, sort: {key, dir: asc|desc}, exportToRekordbox?: boolean}" }, 400);
  }
  const empty = parseBrowse(new URLSearchParams()).filters;
  const given = Object.fromEntries(Object.entries(b.filters).filter(([k]) => k in empty));
  let sp: URLSearchParams;
  try {
    sp = browseParams({ ...empty, ...given } as Filters, sort as SavedView["sort"]);
  } catch {
    return json({ error: "filters have the wrong shape" }, 400);
  }
  const { filters } = parseBrowse(sp);
  const exported = b.exportToRekordbox === true;
  sp.set("limit", "0");
  const trackIds = exported ? (queryLibrary(await readIndex(), sp, await readVocab(), await readRekordbox(), await readQueue()).all ?? []).flatMap((t) => (t.rbId ? [t.id] : [])) : [];
  const view: SavedView = { name: b.name.trim(), filters, sort: { key: sort.key as string, dir: sort.dir as "asc" | "desc" }, exportToRekordbox: exported, trackIds, updatedAt: new Date().toISOString() };
  return store((b.id as string | undefined) ?? randomUUID().slice(0, 8), view);
}

export async function DELETE(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const id = ((await readBody(req)) as { id?: unknown } | undefined)?.id;
  if (typeof id !== "string" || !ID.test(id)) return json({ error: "body must be {id}" }, 400);
  return store(id, null);
}
