import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";
import { readVinylNotes } from "@/lib/server/records";
import { readVocab } from "@/lib/server/vocab";
import { toCamelot } from "@/lib/browse";
import { parseBpm } from "@/lib/labels";
import type { TrackNote, VinylNote } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPMS = [33, 45, 78];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const short = (v: unknown, max: number) => typeof v === "string" && v.length <= max;

/** A key as Camelot through the engine's key table, "" when empty, null when unknown. */
const checks = (keys: Record<string, string>) => ({
  bpm: (v: unknown) => (typeof v === "string" && short(v, 7) ? parseBpm(v) : null),
  key: (v: unknown) => (typeof v === "string" && short(v, 8) ? (v.trim() ? toCamelot(keys, v) : "") : null),
});

/** The note with only its known fields, or null when a field has the wrong shape. A track's BPM or key the DJ left as
 * stored (`old`) is never a reason to refuse: when invalid it is normalised, or dropped and listed in `dropped`. */
function clean(n: unknown, old: VinylNote, dropped: string[], keys: Record<string, string>): VinylNote | null {
  if (!isObj(n)) return null;
  const CHECK = checks(keys);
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
      if (t.star !== undefined && typeof t.star !== "boolean") return null;
      if (t.tags !== undefined && (!Array.isArray(t.tags) || t.tags.length > 30 || !t.tags.every((s) => short(s, 40)))) return null;
      const keep = { ...t };
      for (const k of ["bpm", "key"] as const) {
        if (t[k] === undefined || CHECK[k](t[k]) != null) continue;
        if (t[k] !== old.tracks?.[pos]?.[k]) return null;
        const fixed = CHECK[k](String(t[k]));
        if (fixed) keep[k] = fixed;
        else {
          delete keep[k];
          dropped.push(`${pos} ${k} ${t[k]}`);
        }
      }
      out.tracks[pos] = Object.fromEntries((["bpm", "key", "star", "tags"] as const).filter((k) => keep[k] !== undefined).map((k) => [k, keep[k]])) as TrackNote;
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
  const dropped: string[] = [];
  const id = typeof b?.id === "string" && /^\d{1,20}$/.test(b.id) ? b.id : null;
  const note = id && clean(b?.note, (await readVinylNotes())[id] ?? {}, dropped, (await readVocab()).keys);
  if (!id || !note) {
    return json({ error: "body must be {id, note: {family?, styles?, rpm? (33|45|78 per side), tracks? {position: {bpm? (60–200), key? (Camelot or e.g. Am, F#m), star?, tags? (≤30)}}, note? (≤300)}}" }, 400);
  }
  const r = await runCrate("vinyl-note", { stdin: JSON.stringify({ id, note }) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json(dropped.length ? { ok: true, dropped } : { ok: true }) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not save the note" }, 400);
}
