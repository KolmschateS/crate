import path from "node:path";
import { paths, readJsonCached, readSettings } from "./config";
import { readIndex, readState } from "./data";
import { DEFAULT_FAMILIES } from "@/lib/families";
import { haveIn } from "@/lib/have";
import type { RecordItem, Release, Vinyl, VinylNote, Wantlist } from "@/lib/types";

type WantFile = { updatedAt?: string; username?: string; items?: Record<string, RecordItem>; likes?: Record<string, boolean> };
type VinylFile = { updatedAt?: string; items?: Record<string, RecordItem>; notes?: Record<string, VinylNote> };

/** wantlist.json, vinyl.json and releases.json live next to the state file, like the engine writes them. */
const file = async (name: string) => path.join(path.dirname((await paths()).state), name);

export const readReleases = async () => (await readJsonCached<Record<string, Release>>(await file("releases.json"))) ?? {};

const byArtist = (a: RecordItem, b: RecordItem) =>
  a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" }) || String(a.title).localeCompare(String(b.title));

export async function readWantlist(): Promise<Wantlist> {
  const w = await readJsonCached<WantFile>(await file("wantlist.json"));
  const releases = await readReleases();
  const have = haveIn(await readIndex(), await readState());
  const items = Object.entries(w?.items ?? {}).map(([id, it]) => {
    const tracks = releases[id]?.tracks.map((t) => ({ ...t, have: have(t.artist, t.title) })) ?? null;
    const marks = [have(it.artist, it.title), ...(tracks ?? []).map((t) => t.have)];
    return { ...it, id, liked: !!w?.likes?.[id], have: marks.includes("library") ? "library" : marks.includes("inbox") ? "inbox" : null, tracks } as const;
  });
  return { updatedAt: w?.updatedAt ?? null, username: w?.username ?? null, items: items.sort(byArtist) };
}

export async function readVinyl(): Promise<Vinyl> {
  const v = await readJsonCached<VinylFile>(await file("vinyl.json"));
  const releases = await readReleases();
  const items = Object.entries(v?.items ?? {}).map(([id, it]) => ({ ...it, id, note: v?.notes?.[id] ?? {}, tracks: releases[id]?.tracks ?? null }));
  const families = (await readSettings()).families;
  return { updatedAt: v?.updatedAt ?? null, items: items.sort(byArtist), families: Array.isArray(families) ? families : DEFAULT_FAMILIES };
}
