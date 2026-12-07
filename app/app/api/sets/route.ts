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

/** The sets in sets.json (next to the state file) with the info their rows show, plus that of `?ids=a,b` (suggestions). */
export async function GET(req: Request) {
  const file = path.join(path.dirname((await paths()).state), "sets.json");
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
      energy: trackGlyph(tags).energy, family: familyOf(tags, families), duration: t.duration ?? null, inRekordbox: !!t.rbId,
    };
  }
  return json({ sets, tracks, families } satisfies SetsPage);
}

const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;

/** Creates or updates a set (`id` absent: a new one); the engine checks the tracks are library tracks. */
export async function PUT(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = (await readBody(req)) as Record<string, unknown> | undefined;
  const tracks = Array.isArray(b?.tracks) ? (b.tracks as Record<string, unknown>[]) : null;
  const ok =
    b && (b.id === undefined || (typeof b.id === "string" && SET_ID.test(b.id))) && str(b.name, 100) && str(b.date, 10) && (b.description === undefined || str(b.description, 1000)) &&
    tracks && tracks.length <= 500 &&
    tracks.every((t) => t && str(t.id, 64) && SECTIONS.includes(t.section as never) && (t.note === undefined || str(t.note, 300)) &&
      (t.locked === undefined || typeof t.locked === "boolean") && (t.why === undefined || str(t.why, 300)) &&
      (t.alts === undefined || (Array.isArray(t.alts) && t.alts.length <= 10 && t.alts.every((a) => a && str(a.id, 64) && str(a.why, 300)))));
  if (!ok) return json({ error: `body must be {id?, name, date (YYYY-MM-DD), description?, tracks: [{id, section (${SECTIONS.join("|")}), note?, locked?, why?, alts?}]}` }, 400);
  const body = {
    ...(b.id ? { id: b.id } : {}), name: b.name, date: b.date, description: b.description ?? "",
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
