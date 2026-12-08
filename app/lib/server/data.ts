import path from "node:path";
import { paths, readJsonCached } from "./config";
import { inside } from "./http";
import { withCamelot } from "./vocab";
import type { Compass } from "@/lib/fingerprint";
import type { BandcampIndex, CrateState, LibraryIndex, QueueEntry, RekordboxIndex, Views } from "@/lib/types";

export async function readState(): Promise<CrateState> {
  const s = await withCamelot(await readJsonCached<CrateState>((await paths()).state));
  return { meta: s?.meta ?? {}, tracks: s?.tracks ?? {}, questions: s?.questions ?? {} };
}

export async function readIndex(): Promise<LibraryIndex | null> {
  return withCamelot(await readJsonCached<LibraryIndex>((await paths()).libraryIndex));
}

export async function readRekordbox(): Promise<RekordboxIndex | null> {
  return withCamelot(await readJsonCached<RekordboxIndex>((await paths()).rekordboxIndex));
}

/** The engine keeps bandcamp.json next to the state file. */
export async function readBandcamp(): Promise<BandcampIndex | null> {
  return readJsonCached<BandcampIndex>(path.join(path.dirname((await paths()).state), "bandcamp.json"));
}

/** Edits waiting for rekordbox-write, next to rekordbox.json. */
export async function readQueue(): Promise<Record<string, QueueEntry> | null> {
  return readJsonCached<Record<string, QueueEntry>>(path.join(path.dirname((await paths()).rekordboxIndex), "rekordbox-queue.json"));
}

/** compass.json from `crate compass`, next to the state file; null until it ran. */
export async function readCompass(): Promise<Compass | null> {
  return readJsonCached<Compass>(path.join(path.dirname((await paths()).state), "compass.json"));
}

/** views.json (saved Library views) next to the state file; written only by `crate view`. */
export async function readViews(): Promise<Views> {
  return (await readJsonCached<Views>(path.join(path.dirname((await paths()).state), "views.json"))) ?? { views: {} };
}

type Raw ={ path?: unknown; spectrogram_png?: unknown };

/** Looks up a track's audio file or spectrogram by id and returns its real path if it lies inside the allowed roots. */
export async function trackFile(scope: string, id: string, key: "path" | "spectrogram_png") {
  const p = await paths();
  const tracks: Record<string, Raw> | undefined =
    scope === "inbox" ? (await readState()).tracks : scope === "library" ? (await readIndex())?.tracks : undefined;
  const t = tracks && Object.hasOwn(tracks, id) ? tracks[id] : undefined;
  if (!t) return null;
  return key === "path" ? inside(t.path, [...p.sources, p.library, p.quarantine]) : inside(t.spectrogram_png, [p.cache]);
}
