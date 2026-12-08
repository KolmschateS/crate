import { engineJson } from "@/lib/server/crate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The queued playlist changes in words ({changes: [{id, at, label, conflict?}]}). */
export async function GET() {
  return engineJson("playlist-changes", {}, 500);
}
