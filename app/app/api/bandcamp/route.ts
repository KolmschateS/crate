import path from "node:path";
import { readBandcamp, readState } from "@/lib/server/data";
import { json } from "@/lib/server/http";
import type { BandcampList } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DONE = ["applied", "quarantined"];

/** Purchases newest first; a download whose files still wait in the inbox is "in_inbox". Redownload links stay on the server. */
export async function GET() {
  const [bc, state] = await Promise.all([readBandcamp(), readState()]);
  const waiting = Object.values(state.tracks).filter((t) => t.path && !DONE.includes(t.status ?? "")).map((t) => t.path!);
  const items = Object.entries(bc?.items ?? {}).map(([key, i]) => {
    const folder = bc?.downloads[key]?.folder;
    const inInbox = i.status === "downloaded" && !!folder && waiting.some((p) => p.startsWith(folder + path.sep));
    return { key, artist: i.artist, title: i.title, type: i.type, url: i.url, purchased: i.purchased, art: i.art, status: inInbox ? "in_inbox" as const : i.status };
  });
  items.sort((a, b) => (b.purchased ?? "").localeCompare(a.purchased ?? ""));
  return json({ syncedAt: bc?.updatedAt ?? null, fan: bc?.fan ?? null, items } satisfies BandcampList);
}
