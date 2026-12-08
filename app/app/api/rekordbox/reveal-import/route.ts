import { execFile } from "node:child_process";
import { errorText, parseJson, runCrate } from "@/lib/server/crate";
import { guard, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shows the engine's "Import into Rekordbox.m3u8" in Finder; the path comes from the engine, never the request. */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const r = await runCrate("rekordbox-status");
  const out = parseJson(r.stdout);
  if (!(r.code === 0 && out?.ok)) return json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, 500);
  const { path, count } = out.importPlaylist as { path: string; count: number };
  if (!count) return json({ error: "No tracks to import" }, 404);
  const err = await new Promise<Error | null>((done) => execFile("open", ["-R", path], (e) => done(e)));
  return err ? json({ error: err.message }, 500) : json({ ok: true, path, count });
}
