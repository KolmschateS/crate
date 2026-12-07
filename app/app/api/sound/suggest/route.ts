import { json } from "@/lib/server/http";
import { engineGet, validId } from "@/lib/server/sound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** My Tag suggestions for a track with their source and why; the engine never writes them. */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  return validId(id) ? engineGet("suggest", ["--id", id]) : json({ error: "query must be id=<track id>" }, 400);
}
