import { createHash } from "node:crypto";
import { access, mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { errorText, run } from "./crate";

// What Chrome's <audio> decodes; AIFF (most of a Rekordbox folder) is not among them.
const PLAYABLE = new Set([".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus"]);

export const needsTranscode = (file: string) => !PLAYABLE.has(path.extname(file).toLowerCase());

/** Cache name of a file's browser copy: a hash of its real path (scope-free, filename-safe) and its mtime. */
export const previewName = (file: string, mtimeMs: number) =>
  `${createHash("sha1").update(file).digest("hex").slice(0, 16)}-${Math.floor(mtimeMs)}.flac`;

// One conversion per target at a time, across concurrent requests (and dev reloads).
const g = globalThis as unknown as { cratePreviews?: Map<string, Promise<string>> };
const inflight = (g.cratePreviews ??= new Map());

/** `file` itself if the browser plays it, else its lossless FLAC copy under `<cache>/preview`, made once with ffmpeg.
 * The source is only read; the copy appears by rename, so a half-written file is never served. */
export async function playable(file: string, cacheDir: string): Promise<string> {
  if (!needsTranscode(file)) return file;
  const out = path.join(cacheDir, "preview", previewName(file, (await stat(file)).mtimeMs));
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
  const r = await run(process.env.CRATE_FFMPEG ?? "ffmpeg", ["-nostdin", "-v", "error", "-y", "-i", file, "-map", "0:a:0", "-c:a", "flac", "-f", "flac", tmp]);
  if (r.code !== 0) {
    await rm(tmp, { force: true });
    throw new Error(errorText(r));
  }
  await rename(tmp, out);
  return out;
}
