import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";
import { camelot, parseBpm } from "@/lib/labels";
import type { TrackNote, VinylNote } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPMS = [33, 45, 78];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const short = (v: unknown, max: number) => typeof v === "string" && v.length <= max;

/** The note with only its known fields, or null when a field has the wrong shape. */
function clean(n: unknown): VinylNote | null {
  if (!isObj(n)) return null;
  const out: VinylNote = {};
  if (n.family !== undefined) {
    if (!short(n.family, 30)) return null;
    out.family = n.family as string;
  }
  if (n.styles !== undefined) {
    if (!Array.isArray(n.styles) || n.styles.length > 12 || !n.styles.every((s) => short(s, 40))) return null;
    out.styles = n.styles;
  }
  if (n.rpm !== undefined) {
    if (!isObj(n.rpm) || !Object.entries(n.rpm).every(([s, v]) => /^[A-Z]{1,2}$/.test(s) && RPMS.includes(v as number))) return null;
    out.rpm = n.rpm as Record<string, number>;
  }
  if (n.tracks !== undefined) {
    if (!isObj(n.tracks) || Object.keys(n.tracks).length > 60) return null;
    out.tracks = {};
    for (const [pos, t] of Object.entries(n.tracks)) {
      if (pos.length > 10 || !isObj(t)) return null;
      if ((t.bpm !== undefined && (!short(t.bpm, 7) || parseBpm(t.bpm as string) == null)) || (t.key !== undefined && (!short(t.key, 4) || camelot(t.key as string) == null))) return null;
      if (t.star !== undefined && typeof t.star !== "boolean") return null;
      if (t.tags !== undefined && (!Array.isArray(t.tags) || t.tags.length > 30 || !t.tags.every((s) => short(s, 40)))) return null;
      out.tracks[pos] = Object.fromEntries((["bpm", "key", "star", "tags"] as const).filter((k) => t[k] !== undefined).map((k) => [k, t[k]])) as TrackNote;
    }
  }
  if (n.note !== undefined) {
    if (!short(n.note, 300)) return null;
    out.note = n.note as string;
  }
  return out;
}

/** Stores the DJ's own note for one record in vinyl.json (local only; re-syncs keep it). */
export async function PUT(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = (await readBody(req)) as { id?: unknown; note?: unknown } | undefined;
  const note = clean(b?.note);
  if (typeof b?.id !== "string" || !/^\d{1,20}$/.test(b.id) || !note) {
    return json({ error: "body must be {id, note: {family?, styles?, rpm? (33|45|78 per side), tracks? {position: {bpm? (60–200), key? (Camelot or e.g. Am, F#m), star?, tags? (≤30)}}, note? (≤300)}}" }, 400);
  }
  const r = await runCrate("vinyl-note", { stdin: JSON.stringify({ id: b.id, note }) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json({ ok: true }) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not save the note" }, 400);
}
