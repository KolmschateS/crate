import path from "node:path";
import { paths, readJson, readJsonCached } from "./config";
import { errorText, parseJson, runCrate } from "./crate";
import type { Command } from "@/lib/engine";
import { readIndex, readQueue, readRekordbox, readState } from "./data";
import { json } from "./http";
import { libraryTracks } from "./library";
import { readVinyl } from "./records";
import { DEFAULT_FAMILIES } from "@/lib/families";
import { effectiveTags } from "@/lib/rekordbox";
import type { LibraryIndex, SpectrumMap, SpectrumPoint } from "@/lib/types";

/** A track id the engine knows (library/inbox hash or vinyl:<release>:<position>); never starts with "-". */
export const validId = (v: string | null): v is string => !!v && /^[A-Za-z0-9][\w:.-]{0,63}$/.test(v);

/** Runs a read-only engine command and answers with its JSON; the engine's own error message as 400. */
export async function engineGet(cmd: Command, args: string[] = []) {
  const r = await runCrate(cmd, { args });
  const out = parseJson(r.stdout);
  if (r.code === 0 && out && !("error" in out)) return json(out);
  return json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, out ? 400 : 500);
}

/** The last `crate dupes` report, next to the state file. */
export async function readDupes() {
  return readJson<Record<string, unknown>>(path.join(path.dirname((await paths()).state), "dupes.json"));
}

type Info = Omit<SpectrumPoint, "id" | "x" | "y">;

/** The last `crate map` layout (map-<mode>.json next to the state file) joined with what Spectrum shows; unknown ids drop out. */
export async function readMap(mode: SpectrumMap["mode"]): Promise<SpectrumMap> {
  const cache = await readJsonCached<{ points?: { id: string; x: number; y: number }[] }>(path.join(path.dirname((await paths()).state), `map-${mode}.json`));
  const [index, state, rb, queue, vinyl] = await Promise.all([readIndex(), readState(), readRekordbox(), readQueue(), readVinyl()]);
  const families = rb?.families ?? DEFAULT_FAMILIES;
  const familiesOf = (tags: string[]) => Object.keys(families).filter((f) => tags.includes(f));
  const info = new Map<string, Info>();
  for (const [scope, idx] of [["library", index], ["inbox", { tracks: state.tracks } as LibraryIndex]] as const) {
    for (const t of idx ? libraryTracks(idx, rb, queue) : []) {
      if (info.has(t.id)) continue;
      const tags = effectiveTags(t.myTags ?? [], t.pending);
      const inRb = t.rbId ? { rbId: t.rbId, myTags: t.myTags, rating: t.rating, pending: t.pending } : {};
      info.set(t.id, { kind: "digital", scope, artist: t.artist, title: t.title, bpm: t.bpm, key: t.key, tags, families: familiesOf(tags), ...inRb });
    }
  }
  for (const item of vinyl.items) {
    for (const [pos, n] of Object.entries(item.note.tracks ?? {})) {
      if (!n.tags?.length) continue;
      const rt = item.tracks?.find((t) => t.position === pos);
      info.set(`vinyl:${item.id}:${pos}`, {
        kind: "vinyl", scope: "vinyl", artist: rt?.artist ?? item.artist, title: rt?.title ?? `${item.title ?? ""} ${pos}`.trim(),
        bpm: n.bpm, key: n.key, tags: n.tags, families: familiesOf(n.tags), release: item.id, position: pos,
      });
    }
  }
  const points = (cache?.points ?? []).filter((p) => info.has(p.id)).map((p) => ({ id: p.id, x: p.x, y: p.y, ...info.get(p.id)! }));
  return { mode, points, families, tags: vinyl.tags, tagSets: vinyl.tagSets };
}
