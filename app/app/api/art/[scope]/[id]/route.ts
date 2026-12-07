import { coverArt, discogsThumb } from "@/lib/server/art";
import { paths } from "@/lib/server/config";
import { trackFile } from "@/lib/server/data";
import { json, notFound, sendFile } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The track's embedded cover as a 64 or 256 px JPEG; for a Discogs-matched inbox track without one, a redirect to
 * the Discogs thumb; else 404. */
export async function GET(req: Request, { params }: { params: Promise<{ scope: string; id: string }> }) {
  const { scope, id } = await params;
  const size = Number(new URL(req.url).searchParams.get("size") ?? 256);
  if (size !== 64 && size !== 256) return json({ error: "size must be 64 or 256" }, 400);
  const file = await trackFile(scope, id, "path");
  const art = file ? await coverArt(file, (await paths()).cache, size).catch(() => null) : null;
  if (art) return sendFile(req, art);
  const thumb = scope === "inbox" ? await discogsThumb(id) : null;
  return thumb ? Response.redirect(thumb, 302) : notFound();
}
