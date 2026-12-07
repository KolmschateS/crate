import { createHash } from "node:crypto";
import { access, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { errorText, run } from "./crate";

// What Chrome's <audio> decodes; AIFF (most of a Rekordbox folder) is not among them.
const PLAYABLE = new Set([".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus"]);

export const needsTranscode = (file: string) => !PLAYABLE.has(path.extname(file).toLowerCase());

/** Cache name of a file's browser copy: a hash of its real path (scope-free, filename-safe) and its mtime. */
export const previewName = (file: string, mtimeMs: number) =>
  `${createHash("sha1").update(file).digest("hex").slice(0, 16)}-${Math.floor(mtimeMs)}.flac`;

export const PREVIEW_MAX_BYTES = 2e9;
const STALE_TMP_MS = 3600_000;

/** Drops leftover `*.tmp` (older than an hour, so not one being written) and, while the folder holds more than `max`
 * bytes, the least recently used `ext` copies (by atime, or mtime when that is later). */
export async function prunePreviews(dir: string, max = PREVIEW_MAX_BYTES, ext = ".flac") {
  const names = await readdir(dir).catch(() => [] as string[]);
  const files = (await Promise.all(names.map(async (name) => {
    const s = await stat(path.join(dir, name)).catch(() => null);
    return s?.isFile() ? { name, size: s.size, used: Math.max(s.atimeMs, s.mtimeMs) } : null;
  }))).filter((f) => f !== null);
  const gone = (f: { name: string }) => rm(path.join(dir, f.name), { force: true });
  await Promise.all(files.filter((f) => f.name.endsWith(".tmp") && Date.now() - f.used > STALE_TMP_MS).map(gone));
  const copies = files.filter((f) => f.name.endsWith(ext)).sort((a, b) => a.used - b.used);
  let total = copies.reduce((n, f) => n + f.size, 0);
  for (const f of copies) {
    if (total <= max) break;
    await gone(f);
    total -= f.size;
  }
}

// One conversion per target at a time, across concurrent requests (and dev reloads).
const g = globalThis as unknown as { cratePreviews?: Map<string, Promise<string>>; cratePruned?: Set<string> };
const inflight = (g.cratePreviews ??= new Map());
const pruned = (g.cratePruned ??= new Set()); // folders cleaned since start

/** `file` itself if the browser plays it, else its lossless FLAC copy under `<cache>/preview`, made once with ffmpeg.
 * The source is only read; the copy appears by rename, so a half-written file is never served. */
export async function playable(file: string, cacheDir: string): Promise<string> {
  if (!needsTranscode(file)) return file;
  const dir = path.join(cacheDir, "preview");
  if (!pruned.has(dir)) {
    pruned.add(dir);
    await prunePreviews(dir);
  }
  const out = path.join(dir, previewName(file, (await stat(file)).mtimeMs));
  let job = inflight.get(out);
  if (!job) {
    job = convert(file, out).finally(() => inflight.delete(out));
    inflight.set(out, job);
  }
  return job;
}

async function convert(file: string, out: string) {
  if (await access(out).then(() => true, () => false)) return out;
  await mkdir(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  const r = await run(process.env.CRATE_FFMPEG ?? "ffmpeg", ["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-i", file, "-map", "0:a:0", "-c:a", "flac", "-f", "flac", tmp]);
  if (r.code !== 0) {
    await rm(tmp, { force: true });
    throw new Error(errorText(r));
  }
  await rename(tmp, out);
  // the copies of this file's older versions (same hash, other mtime) are stale
  const hash = path.basename(out).split("-")[0];
  const dir = path.dirname(out);
  for (const name of await readdir(dir)) if (name.startsWith(`${hash}-`) && name.endsWith(".flac") && name !== path.basename(out)) await rm(path.join(dir, name), { force: true });
  await prunePreviews(dir);
  return out;
}
