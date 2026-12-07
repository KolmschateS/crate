import path from "node:path";
import { paths, readJsonCached } from "@/lib/server/config";
import { parseJson, runCrate } from "@/lib/server/crate";
import { readIndex, readQueue, readRekordbox } from "@/lib/server/data";
import { guard, json, readBody } from "@/lib/server/http";
import { libraryTracks } from "@/lib/server/library";
import { trackGlyph } from "@/lib/fingerprint";
import { camelot } from "@/lib/labels";
import { effectiveTags, familyOf } from "@/lib/rekordbox";
import { SECTIONS, type GigSet, type SetInfo, type SetsPage } from "@/lib/sets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SET_ID = /^[a-z0-9]{1,32}$/;

/** The sets in sets.json (next to the state file) with the info their rows show, plus that of `?ids=a,b` (suggestions),
 * and the ids of the sets exported to Rekordbox (rekordbox-owned.json next to rekordbox.json). */
export async function GET(req: Request) {
  const p = await paths();
  const file = path.join(path.dirname(p.state), "sets.json");
  const sets = (await readJsonCached<{ sets?: Record<string, GigSet> }>(file))?.sets ?? {};
  const want = new Set([...Object.values(sets).flatMap((s) => s.tracks.flatMap((t) => [t.id, ...(t.alts ?? []).map((a) => a.id)])), ...(new URL(req.url).searchParams.get("ids") ?? "").split(",")]);
  const rb = await readRekordbox();
  const families = rb?.families ?? {};
  const index = await readIndex();
  const tracks: Record<string, SetInfo> = {};
  for (const t of index ? libraryTracks(index, rb, await readQueue()) : []) {
    if (!want.has(t.id)) continue;
    const tags = effectiveTags(t.myTags ?? [], t.pending);
    tracks[t.id] = {
      artist: t.artist ?? null, title: t.title ?? null, bpm: t.bpm ? Number(t.bpm) : null, key: t.key ? camelot(t.key) || t.key : null,
      energy: trackGlyph(tags).energy, family: familyOf(tags, families), tags, duration: t.duration ?? null, inRekordbox: !!t.rbId,
    };
  }
  const exported = (await readJsonCached<{ sets?: string[] }>(path.join(path.dirname(p.rekordboxIndex), "rekordbox-owned.json")))?.sets ?? [];
  return json({ sets, tracks, families, exported } satisfies SetsPage);
}

const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;

/** What is wrong with a set from the page, in words the DJ can act on; null when it is fine. */
function problem(b: Record<string, unknown> | undefined) {
  if (!b) return "Nothing to save";
  if (b.id !== undefined && !(typeof b.id === "string" && SET_ID.test(b.id))) return "Unknown set";
  if (!str(b.name, 100) || !(b.name as string).trim()) return "Give the set a name (at most 100 characters)";
  if (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) return "Pick a date for the set";
  if (b.description !== undefined && !str(b.description, 1000)) return "Keep the description under 1000 characters";
  if (b.excluded !== undefined && !(Array.isArray(b.excluded) && b.excluded.length <= 500 && b.excluded.every((i) => str(i, 64)))) return "The swapped-out tracks are malformed";
  if (!Array.isArray(b.tracks) || b.tracks.length > 500) return "A set holds at most 500 tracks";
  for (const [n, t] of (b.tracks as Record<string, unknown>[]).entries()) {
    const row = `Track ${n + 1}`;
    if (!t || !str(t.id, 64)) return `${row} is not a library track`;
    if (!SECTIONS.includes(t.section as never)) return `${row} has an unknown section: ${String(t.section)}`;
    if (t.note !== undefined && !str(t.note, 300)) return `${row}: keep the note under 300 characters`;
    if ((t.locked !== undefined && typeof t.locked !== "boolean") || (t.why !== undefined && !str(t.why, 300)) ||
      (t.alts !== undefined && !(Array.isArray(t.alts) && t.alts.length <= 10 && t.alts.every((a) => a && str(a.id, 64) && str(a.why, 300))))) return `${row} has malformed planner fields`;
  }
  return null;
}

/** Creates or updates a set (`id` absent: a new one); the engine checks the tracks are library tracks. */
export async function PUT(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = (await readBody(req)) as Record<string, unknown> | undefined;
  const err = problem(b);
  if (err || !b) return json({ error: err }, 400);
  const tracks = b.tracks as Record<string, unknown>[];
  const body = {
    ...(b.id ? { id: b.id } : {}), name: b.name, date: b.date, description: b.description ?? "", ...(b.excluded ? { excluded: b.excluded } : {}),
    tracks: tracks.map((t) => ({
      id: t.id, section: t.section, note: t.note ?? "",
      ...(t.locked ? { locked: true } : {}), ...(t.why !== undefined ? { why: t.why } : {}),
      ...(t.alts ? { alts: (t.alts as { id: string; why: string }[]).map((a) => ({ id: a.id, why: a.why })) } : {}),
    })),
  };
  const r = await runCrate("set-save", { stdin: JSON.stringify(body) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json({ ok: true, id: out.id }) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not save the set" }, 400);
}

export async function DELETE(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const id = ((await readBody(req)) as { id?: unknown } | undefined)?.id;
  if (typeof id !== "string" || !SET_ID.test(id)) return json({ error: "body must be {id}" }, 400);
  const r = await runCrate("set-delete", { args: ["--id", id] });
  return r.code === 0 && parseJson(r.stdout)?.ok ? json({ ok: true }) : json({ error: "The engine could not delete the set" }, 400);
}
