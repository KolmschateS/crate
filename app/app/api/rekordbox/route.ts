import { readRekordbox } from "@/lib/server/data";
import { json } from "@/lib/server/http";
import type { RekordboxMissing } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const rb = await readRekordbox();
  const missing = Object.entries(rb?.tracks ?? {})
    .filter(([, t]) => !t.exists)
    .map(([id, t]) => ({ id, artist: t.artist, title: t.title, path: t.path }));
  return json({ syncedAt: rb?.updatedAt ?? null, missing } satisfies RekordboxMissing);
}
