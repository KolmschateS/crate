import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";

export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export const notFound = () => new Response("Not found", { status: 404 });

/** Rejects non-JSON bodies (415) and a present Origin that isn't this app on localhost (403). */
export function guard(req: Request): Response | null {
  const ctype = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (ctype !== "application/json") return json({ error: "Content-Type must be application/json" }, 415);
  const origin = req.headers.get("origin");
  if (origin === null) return null;
  try {
    const o = new URL(origin);
    const local = o.hostname === "127.0.0.1" || o.hostname === "localhost";
    if (local && o.protocol === "http:" && o.host === req.headers.get("host")) return null;
  } catch {}
  return json({ error: "Foreign origin" }, 403);
}

export async function readBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

/** Real path of `file` if it is a regular file inside one of `roots`, else null. */
export async function inside(file: unknown, roots: string[]): Promise<string | null> {
  if (typeof file !== "string" || !file) return null;
  try {
    const real = await realpath(file);
    if (!(await stat(real)).isFile()) return null;
    for (const r of roots) {
      const root = await realpath(r).catch(() => null);
      if (root && (real === root || real.startsWith(root + path.sep))) return real;
    }
  } catch {}
  return null;
}

const MIME: Record<string, string> = {
  ".mp3": "audio/mpeg", ".flac": "audio/flac", ".wav": "audio/wav", ".aif": "audio/aiff", ".aiff": "audio/aiff",
  ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".png": "image/png", ".jpg": "image/jpeg",
};

/** Streams a file, honouring a single `bytes=` Range (206 / 416). */
export async function sendFile(req: Request, file: string): Promise<Response> {
  const size = (await stat(file)).size;
  const type = MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const headers: Record<string, string> = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  let start = 0, end = size - 1, status = 200;
  const range = req.headers.get("range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && m[1]) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    } else if (m && m[2]) {
      start = Math.max(0, size - Number(m[2]));
    }
    if (!m || (!m[1] && !m[2]) || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    status = 206;
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = String(size ? end - start + 1 : 0);
  return new Response(size ? fileStream(file, start, end, req.signal) : null, { status, headers });
}

/** The bytes start–end of `file`, read only as the client pulls. The file closes when the request aborts or the body
 * is cancelled (the player aborts on every seek), so nothing is enqueued after close; Readable.toWeb did, crashing the
 * server with ERR_INVALID_STATE. */
function fileStream(file: string, start: number, end: number, signal: AbortSignal) {
  const node = createReadStream(file, { start, end });
  const chunks = node[Symbol.asyncIterator]();
  const stop = () => void node.destroy();
  signal.addEventListener("abort", stop, { once: true });
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const { done, value } = await chunks.next();
        if (done) c.close();
        else c.enqueue(value);
      } catch (e) {
        c.error(e); // a read error, or the abort's premature close
      }
    },
    cancel: stop,
  });
}
