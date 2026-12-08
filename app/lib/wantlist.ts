import { plural } from "@/lib/utils";
import type { WantItem } from "@/lib/types";

export type WantFilters = { q: string; label: string; year: string; style: string; liked: boolean; missing: boolean };

/** The releases matching the filters. "Not yet in my library" keeps every release with a missing track, and the ones
 * in `keep` (opened by the user), so a row never vanishes when its tracklist arrives. */
export function filterWants(items: WantItem[], f: WantFilters, keep: Set<string>) {
  const needle = f.q.trim().toLowerCase();
  return items.filter(
    (i) =>
      (!f.label || i.label === f.label) &&
      (!f.year || String(i.year) === f.year) &&
      (!f.style || i.styles.includes(f.style)) &&
      (!f.liked || i.liked) &&
      (!f.missing || i.have !== "library" || keep.has(i.id)) &&
      (!needle || [i.artist, i.title, i.label].some((v) => (v ?? "").toLowerCase().includes(needle))),
  );
}

export const WANT_SORTS = { added: "Recently added", artist: "Artist A–Z", year: "Year", label: "Label A–Z" };
export type WantSort = keyof typeof WANT_SORTS;

const az = (a: string | null, b: string | null) => (a ?? "").localeCompare(b ?? "", undefined, { sensitivity: "base" });
/** Newest first, missing values last. */
const newest = (a: number | null, b: number | null) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : b - a);
const time = (s?: string | null) => (s ? Date.parse(s) : null);

/** A sorted copy: Recently added and Year newest first with unknown values last, Artist and Label A–Z. */
export function sortWants(items: WantItem[], sort: WantSort) {
  const cmp = {
    added: (a: WantItem, b: WantItem) => newest(time(a.added), time(b.added)),
    artist: (a: WantItem, b: WantItem) => az(a.artist, b.artist),
    year: (a: WantItem, b: WantItem) => newest(a.year, b.year),
    label: (a: WantItem, b: WantItem) => az(a.label, b.label),
  }[sort];
  return [...items].sort(cmp);
}

export const HAVE = { library: "in library", inbox: "in inbox" };

/** "3/4 in library" while some cached tracks are missing, "in library" when all are there. */
export function haveText(i: WantItem) {
  const owned = i.tracks?.filter((t) => t.have === "library").length ?? 0;
  if (i.tracks && owned > 0 && owned < i.tracks.length) return `${owned}/${i.tracks.length} in library`;
  return i.have ? HAVE[i.have] : null;
}

/** "42 of 688 releases" with filters on, "688 releases" without. */
export const countText = (shown: number, total: number) => (shown < total ? `${shown} of ${plural(total, "release")}` : plural(total, "release"));
