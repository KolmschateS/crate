import { readCompass, readIndex, readQueue, readRekordbox } from "@/lib/server/data";
import { guard, json, readBody } from "@/lib/server/http";
import { libraryTracks, queryLibrary } from "@/lib/server/library";
import { readVocab } from "@/lib/server/vocab";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const page = queryLibrary(await readIndex(), new URL(req.url).searchParams, await readVocab(), await readRekordbox(), await readQueue());
  delete page.all;
  return json({ ...page, compass: await readCompass() });
}

/** {ids} (library ids) or {rbIds} (Rekordbox content ids, a playlist's): those tracks in that order; POST because a
 * list can be too long for a URL. Ids it does not know are left out. */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = ((await readBody(req)) ?? {}) as { ids?: unknown; rbIds?: unknown };
  const key = body.rbIds ? "rbId" : "id";
  const ids = body.rbIds ?? body.ids;
  if (!Array.isArray(ids) || ids.length > 20000 || !ids.every((x) => typeof x === "string")) return json({ error: "ids or rbIds must be a list of up to 20000 track ids" }, 400);
  const index = await readIndex();
  const by = new Map(index ? libraryTracks(index, await readRekordbox(), await readQueue()).map((t) => [t[key], t]) : []);
  return json({ tracks: ids.flatMap((id) => by.get(id) ?? []) });
}
