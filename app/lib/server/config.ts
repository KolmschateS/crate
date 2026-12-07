import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { Families } from "@/lib/types";

export type Settings = {
  sources: string[];
  library: string;
  quarantine: string;
  state: string;
  libraryIndex: string;
  cache: string;
  rekordboxIndex: string;
  families?: Families;
  bandcampFan?: string;
  /** Where Import moves files to; written by the engine. */
  imports?: string;
  /** Where Import looks (the engine's default: ~/Downloads). */
  importFrom?: string[];
  /** Apply deletes each verified original (engine default: true). */
  deleteOriginals?: boolean;
};

// Used only until the engine has written its own settings file.
const DEFAULTS: Settings = {
  sources: ["~/Soulseek Downloads/complete", "~/Downloads", "~/Music/Crate/Bandcamp", "~/Music/Crate/Imports"],
  library: "~/Music/DJ",
  quarantine: "~/Music/Crate/Quarantine",
  state: "~/Music/Crate/.crate/state.json",
  libraryIndex: "~/Music/Crate/.crate/library.json",
  cache: "~/Music/Crate/.crate/cache",
  rekordboxIndex: "~/Music/Crate/.crate/rekordbox.json",
};

export const expand = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? path.join(homedir(), p.slice(2)) : p);

/** The crate-tool folder (holds the engine and research-prompt.md). */
export const crateRoot = () => process.env.CRATE_ROOT ?? path.resolve(process.cwd(), "..");

export const settingsPath = () => expand(process.env.CRATE_SETTINGS ?? "~/Music/Crate/.crate/settings.json");

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

// Parsed JSON per file, reused while the file's mtime and size are unchanged (the engine replaces files atomically).
const g = globalThis as unknown as { crateJsonCache?: Map<string, { key: string; data: unknown }> };
const cache = (g.crateJsonCache ??= new Map());

/** Like readJson, but parses a file again only after it changed; callers must not mutate the result. */
export async function readJsonCached<T>(file: string): Promise<T | null> {
  let key: string;
  try {
    const s = await stat(file);
    key = `${s.mtimeMs}:${s.size}`;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  const hit = cache.get(file);
  if (hit?.key === key) return hit.data as T;
  const data = await readJson<T>(file);
  cache.set(file, { key, data });
  return data;
}

/** Settings as written (paths may start with ~). */
export async function readSettings(): Promise<Settings> {
  return { ...DEFAULTS, ...(await readJson<Partial<Settings>>(settingsPath())) };
}

/** Settings with every path expanded. */
export async function paths() {
  const s = await readSettings();
  return {
    sources: s.sources.map(expand),
    library: expand(s.library),
    quarantine: expand(s.quarantine),
    state: expand(s.state),
    libraryIndex: expand(s.libraryIndex),
    cache: expand(s.cache),
    rekordboxIndex: expand(s.rekordboxIndex),
  };
}

const isPath = (v: unknown) => typeof v === "string" && (path.isAbsolute(v) || v === "~" || v.startsWith("~/"));

export function validateSettings(b: unknown): string | null {
  const o = b as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return "body must be an object";
  if (!Array.isArray(o.sources) || !o.sources.every(isPath)) return "sources must be a list of absolute or ~ paths";
  if (!isPath(o.library)) return "library must be an absolute or ~ path";
  if (!isPath(o.quarantine)) return "quarantine must be an absolute or ~ path";
  if (o.bandcampFan !== undefined && !(typeof o.bandcampFan === "string" && /^[\w-]{0,64}$/.test(o.bandcampFan))) return "bandcampFan must be a Bandcamp username";
  return null;
}

export async function writeSettings(b: Pick<Settings, "sources" | "library" | "quarantine" | "bandcampFan">) {
  const file = settingsPath();
  const next = { ...(await readSettings()), sources: b.sources, library: b.library, quarantine: b.quarantine };
  if (b.bandcampFan !== undefined) next.bandcampFan = b.bandcampFan;
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(next, null, 2) + "\n");
  await rename(tmp, file);
  return next;
}
