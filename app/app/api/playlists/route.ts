import { engineJson } from "@/lib/server/crate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Rekordbox playlist tree with the queued playlist changes applied ({nodes, tracks, pending, conflicts,
 * recentlyDeleted}). */
export async function GET() {
  return engineJson("playlists-view");
}
