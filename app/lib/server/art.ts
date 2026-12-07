import { createHash } from "node:crypto";
import { access, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { errorText, run } from "./crate";
import { readState } from "./data";
import { prunePreviews } from "./preview";
import { readReleases } from "./records";

export const ART_MAX_BYTES = 500e6;
// shortcut: prune on first use and every 200 new images, not after each one (a stat per cached file); prune per image if the cap overshoots.
const PRUNE_EVERY = 200;

const g = globalThis as unknown as { crateArt?: Map<string, Promise<string | null>>; crateArtMade?: { n: number } };
const inflight = (g.crateArt ??= new Map());
const made = (g.crateArtMade ??= { n: 0 });
const exists = (f: string) => access(f).then(() => true, () => false);

/** One job per output at a time, across concurrent requests. */
function once(out: string, make: () => Promise<string | null>) {
  let job = inflight.get(out);
  if (!job) {
    job = make().finally(() => inflight.delete(out));
    inflight.set(out, job);
  }
  return job;
}

/** `out` as a JPEG from `input` via ffmpeg (local files only), written by rename. On failure: with `miss`, writes that
 * marker and returns null (so the file is not tried again), else throws. */
async function jpeg(input: string, out: string, args: string[], miss?: string): Promise<string | null> {
  if (await exists(out)) return out;
  if (miss && (await exists(miss))) return null;
  const dir = path.dirname(out);
  await mkdir(dir, { recursive: true });
  if (made.n++ % PRUNE_EVERY === 0) await prunePreviews(dir, ART_MAX_BYTES, ".jpg");
  const tmp = `${out}.${process.pid}.tmp`;
  const r = await run(process.env.CRATE_FFMPEG ?? "ffmpeg", ["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-i", input, ...args, "-c:v", "mjpeg", "-q:v", "3", "-f", "mjpeg", tmp]);
  if (r.code !== 0) {
    await rm(tmp, { force: true });
    if (!miss) throw new Error(errorText(r));
    await writeFile(miss, "");
    return null;
  }
  await rename(tmp, out);
  return out;
}

/** A `size`-px JPEG of the picture embedded in `file` (a real path), or null when it has none. The picture is extracted
 * once (at most 512 px) into `<cache>/art/<hash of path and mtime>.jpg`; each size is made from it once. */
export async function coverArt(file: string, cacheDir: string, size: 64 | 256): Promise<string | null> {
  const dir = path.join(cacheDir, "art");
  const hash = createHash("sha1").update(`${file}\0${Math.floor((await stat(file)).mtimeMs)}`).digest("hex").slice(0, 16);
  const base = path.join(dir, `${hash}.jpg`);
  const fit = "force_original_aspect_ratio=decrease";
  const got = await once(base, () => jpeg(file, base, ["-an", "-map", "0:v:0", "-frames:v", "1", "-vf", `scale='min(512,iw)':'min(512,ih)':${fit}`], path.join(dir, `${hash}.none`)));
  if (!got) return null;
  const out = path.join(dir, `${hash}-${size}.jpg`);
  return once(out, () => jpeg(base, out, ["-vf", `scale=${size}:${size}:${fit}`]));
}

/** The Discogs cover thumb of a matched inbox track (from the state, else releases.json), if it is an https URL. */
export async function discogsThumb(id: string): Promise<string | null> {
  const tracks = (await readState()).tracks;
  const d = Object.hasOwn(tracks, id) ? tracks[id].discogs : undefined;
  if (d?.match !== true) return null;
  const url = d.thumb ?? (await readReleases())[String(d.releaseId)]?.thumb;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}
