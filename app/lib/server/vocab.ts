import { stat } from "node:fs/promises";
import { paths, settingsPath } from "./config";
import { errorText, parseJson, runCrate } from "./crate";
import { toCamelot } from "@/lib/browse";
import type { Families, TagSets } from "@/lib/types";

/** `crate vocab`: Crate's vocabulary as the engine has it. `keys`: every key notation (no whitespace) -> Camelot. */
export type Vocab = { families: Families; tagSets: TagSets; styles: string[]; tags: Record<string, string[]>; keys: Record<string, string> };

const g = globalThis as unknown as { crateVocab?: { stamp: string; vocab: Promise<Vocab> } };
const version = async (file: string) => {
  const s = await stat(file).catch(() => null);
  return s ? `${s.mtimeMs}:${s.size}` : "-";
};

async function load(): Promise<Vocab> {
  const r = await runCrate("vocab");
  const out = parseJson(r.stdout);
  if (r.code !== 0 || !out || "error" in out) throw new Error(`crate vocab failed: ${typeof out?.error === "string" ? out.error : errorText(r)}`);
  return out as Vocab;
}

/** The engine's vocabulary, run once per version of settings.json and rekordbox.json; a failed run is tried again. */
export async function readVocab(): Promise<Vocab> {
  const stamp = `${await version(settingsPath())}|${await version((await paths()).rekordboxIndex)}`;
  if (g.crateVocab?.stamp !== stamp) {
    const vocab = load();
    g.crateVocab = { stamp, vocab };
    vocab.catch(() => g.crateVocab?.vocab === vocab && delete g.crateVocab);
  }
  return g.crateVocab!.vocab;
}

type Keyed = { key?: string | null; camelot?: string | null };

/** The file with `camelot` on every track: tracks stored before the engine wrote it get it from the engine's key table
 * (until the next sync, scan or index stores it). */
export async function withCamelot<T extends { tracks?: Record<string, Keyed> }>(data: T | null): Promise<T | null> {
  const tracks = Object.entries(data?.tracks ?? {});
  if (!data || tracks.every(([, t]) => "camelot" in t)) return data;
  const { keys } = await readVocab();
  return { ...data, tracks: Object.fromEntries(tracks.map(([id, t]) => [id, "camelot" in t ? t : { ...t, camelot: toCamelot(keys, t.key) }])) };
}
