import { existsSync } from "node:fs";
import path from "node:path";
import { paths, readJson } from "@/lib/server/config";
import { engineJson, runCrate } from "@/lib/server/crate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Rekordbox playlist tree with the queued playlist changes applied ({nodes, tracks, pending, conflicts,
 * recentlyDeleted}). The first time, the old sets in sets.json become gig folders (`crate gig-migrate`, once). */
export async function GET() {
  const dir = path.dirname((await paths()).state);
  if (existsSync(path.join(dir, "sets.json")) && !(await readJson<{ migrated?: boolean }>(path.join(dir, "gigs.json")))?.migrated) {
    await runCrate("gig-migrate"); // waits for a Rekordbox sync by itself; a failure is tried again on the next load
  }
  return engineJson("playlists-view");
}
