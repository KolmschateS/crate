import { json } from "@/lib/server/http";
import { readMap } from "@/lib/server/sound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The last `crate map` layout by sound or by tags, with each track's artist, title, tags, families, kind, BPM and key. */
export async function GET(req: Request) {
  const mode = new URL(req.url).searchParams.get("mode");
  if (mode !== "sound" && mode !== "tags") return json({ error: "query must be mode=sound|tags" }, 400);
  return json(await readMap(mode));
}
