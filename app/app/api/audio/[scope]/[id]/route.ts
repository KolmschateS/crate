import { paths } from "@/lib/server/config";
import { trackFile } from "@/lib/server/data";
import { json, notFound, sendFile } from "@/lib/server/http";
import { playable } from "@/lib/server/preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The track's audio, as a cached FLAC copy when the browser cannot play the file's own format (AIFF). */
export async function GET(req: Request, { params }: { params: Promise<{ scope: string; id: string }> }) {
  const { scope, id } = await params;
  const file = await trackFile(scope, id, "path");
  if (!file) return notFound();
  let out: string;
  try {
    out = await playable(file, (await paths()).cache);
  } catch (e) {
    return json({ error: `Could not convert for playback: ${(e as Error).message}` }, 500);
  }
  return sendFile(req, out);
}
