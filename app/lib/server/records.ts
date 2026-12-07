import path from "node:path";
import { paths, readJsonCached, readSettings } from "./config";
import { readCompass, readIndex, readRekordbox, readState } from "./data";
import { DEFAULT_FAMILIES } from "@/lib/families";
import { haveIn } from "@/lib/have";
import { COLOR_HEX, DEFAULT_TAG_SETS, vocabulary } from "@/lib/rekordbox";
import type { RecordItem, Release, Vinyl, VinylNote, Wantlist } from "@/lib/types";

type WantFile = { updatedAt?: string; username?: string; items?: Record<string, RecordItem>; likes?: Record<string, boolean> };
type VinylFile = { updatedAt?: string; items?: Record<string, RecordItem>; notes?: Record<string, VinylNote> };

/** wantlist.json, vinyl.json and releases.json live next to the state file, like the engine writes them. */
const file = async (name: string) => path.join(path.dirname((await paths()).state), name);

export const readReleases = async () => (await readJsonCached<Record<string, Release>>(await file("releases.json"))) ?? {};

/** The DJ's notes per record id, as stored in vinyl.json. */
export const readVinylNotes = async () => (await readJsonCached<VinylFile>(await file("vinyl.json")))?.notes ?? {};

const byArtist = (a: RecordItem, b: RecordItem) =>
  a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" }) || String(a.title).localeCompare(String(b.title));

export async function readWantlist(): Promise<Wantlist> {
  const w = await readJsonCached<WantFile>(await file("wantlist.json"));
  const releases = await readReleases();
  const have = haveIn(await readIndex(), await readState());
  const items = Object.entries(w?.items ?? {}).map(([id, it]) => {
    const tracks = releases[id]?.tracks.map((t) => ({ ...t, have: have(t.artist, t.title) })) ?? null;
    // With a cached tracklist, "library" means every track is there; without one, the release title decides.
    const marks = tracks?.length ? tracks.map((t) => t.have) : [have(it.artist, it.title)];
    return { ...it, id, liked: !!w?.likes?.[id], have: marks.every((m) => m === "library") ? "library" : marks.includes("inbox") ? "inbox" : null, tracks } as const;
  });
  return { updatedAt: w?.updatedAt ?? null, username: w?.username ?? null, items: items.sort(byArtist) };
}

export async function readVinyl(): Promise<Vinyl> {
  const v = await readJsonCached<VinylFile>(await file("vinyl.json"));
  const releases = await readReleases();
  // settings.json `families` is the engine's {name: {color, symbol}} with Rekordbox colour names; labels need hex.
  const families = Object.entries((await readSettings()).families ?? DEFAULT_FAMILIES).map(([name, f]) => ({ name, symbol: f.symbol, color: COLOR_HEX[f.color] }));
  const items = Object.entries(v?.items ?? {}).map(([id, it]) => {
    const note = v?.notes?.[id] ?? {};
    const counts: Record<string, number> = {};
    for (const t of Object.values(note.tracks ?? {})) for (const f of families) if (t.tags?.includes(f.name)) counts[f.name] = (counts[f.name] ?? 0) + 1;
    return { ...it, id, note, tracks: releases[id]?.tracks ?? null, families: counts };
  });
  const rb = await readRekordbox();
  const tagSets = rb?.tagSets ?? DEFAULT_TAG_SETS;
  return { updatedAt: v?.updatedAt ?? null, items: items.sort(byArtist), families, tags: vocabulary(rb?.tags ?? {}, tagSets), tagSets, compass: await readCompass() };
}
