import { json } from "@/lib/server/http";
import { readDupes } from "@/lib/server/sound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The last dupes job's groups (null before the first run). */
export async function GET() {
  return json((await readDupes()) ?? { groups: null });
}
