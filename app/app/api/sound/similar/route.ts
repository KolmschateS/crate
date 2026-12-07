import { json } from "@/lib/server/http";
import { engineGet, validId } from "@/lib/server/sound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MODES = ["sound", "mix", "tags"];

/** Tracks that sound like (sound), mix with (mix: BPM ±6%, Camelot) or are tagged like (tags) a track. */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const id = sp.get("id"), mode = sp.get("mode") ?? "sound", k = sp.get("k") ?? "10";
  if (!validId(id) || !MODES.includes(mode) || !/^\d{1,2}$/.test(k) || +k < 1 || +k > 50) {
    return json({ error: "query must be id=<track id>&mode=sound|mix|tags&k=1–50" }, 400);
  }
  return engineGet("similar", ["--id", id, "--mode", mode, "--k", k]);
}
