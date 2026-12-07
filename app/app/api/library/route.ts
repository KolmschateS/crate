import { readCompass, readIndex, readQueue, readRekordbox } from "@/lib/server/data";
import { json } from "@/lib/server/http";
import { queryLibrary } from "@/lib/server/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return json({ ...queryLibrary(await readIndex(), new URL(req.url).searchParams, await readRekordbox(), await readQueue()), compass: await readCompass() });
}
