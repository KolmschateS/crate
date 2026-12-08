import { parseJson, runCrate } from "@/lib/server/crate";
import { readIndex, readQueue, readRekordbox } from "@/lib/server/data";
import { json } from "@/lib/server/http";
import { libraryTracks } from "@/lib/server/library";
import { readVocab } from "@/lib/server/vocab";
import { GIGS } from "@/lib/gig";
import { childrenOf, ROOT, type PlView } from "@/lib/playlists";
import { setInfo, setSections, type SetInfo, type SetsPage } from "@/lib/sets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The info set rows show of `?ids=a,b` (library ids). Without ids: the gig folders in 02 Gigs from the playlist tree
 * (one engine call), their tracks as library ids in play order, with those tracks' info. */
export async function GET(req: Request) {
  const asked = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(Boolean);
  const rb = await readRekordbox();
  const { families } = await readVocab();
  const index = await readIndex();
  const lib = index ? libraryTracks(index, rb, await readQueue()) : [];
  const sets: SetsPage["sets"] = {};
  if (!asked.length) {
    const r = await runCrate("playlists-view");
    const nodes = (r.code === 0 ? (parseJson(r.stdout) as PlView | null)?.nodes : null) ?? [];
    const byRb = new Map(lib.flatMap((t) => (t.rbId ? [[t.rbId, t.id] as const] : [])));
    for (const top of childrenOf(nodes, ROOT).filter((n) => n.kind === "folder" && n.name === GIGS)) {
      for (const gig of childrenOf(nodes, top.id)) {
        const tracks = setSections(nodes, gig.id).flatMap((l) => l.trackIds.flatMap((cid) => (byRb.has(cid) ? [{ id: byRb.get(cid)!, section: l.name }] : [])));
        sets[gig.id] = { name: gig.name, tracks };
      }
    }
  }
  const want = new Set([...asked, ...Object.values(sets).flatMap((s) => s.tracks.map((t) => t.id))]);
  const tracks: Record<string, SetInfo> = {};
  for (const t of lib) if (want.has(t.id)) tracks[t.id] = setInfo(t, families);
  return json({ sets, tracks, families } satisfies SetsPage);
}
