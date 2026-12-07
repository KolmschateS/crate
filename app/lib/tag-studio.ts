import { effectiveTags, familyOf, rivals, withTag } from "@/lib/rekordbox";
import type { Families, LibraryTrack, TagSets, TagSuggestion, TrackNote, Vinyl, VinylNote } from "@/lib/types";

export type CheckKind = "outlier" | "missing";
type CheckItem = { id: string; kind: CheckKind; tag: string };
export type TagCheck = {
  outliers: (CheckItem & { majority: string | null; majorityCount: number; share: number })[];
  missing: (CheckItem & { count: number })[];
};
/** One queue row; `key` is unique in its list (a track can have several tag check items). */
export type QueueItem = { key: string; id: string; artist?: string; title?: string; reason: string; check?: { kind: CheckKind; tag: string }; done?: boolean };

export const LISTS = [
  { key: "five", label: "No tag ★5" },
  { key: "outliers", label: "Outliers" },
  { key: "missing", label: "Missing style" },
  { key: "inbox", label: "00 Inbox" },
  { key: "vinyl", label: "Vinyl" },
] as const;
export type ListKey = (typeof LISTS)[number]["key"];

/** The Tag tab's smart lists from the library (with queued edits), the tag check, the vinyl notes and `vinylTags` saved since. */
export function smartLists({ tracks, families, check, vinyl, vinylTags = {} }: {
  tracks: LibraryTrack[]; families: Families; check: TagCheck | null; vinyl: Vinyl | null; vinylTags?: Record<string, string[]>;
}): Record<ListKey, QueueItem[]> {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const item = (t: LibraryTrack, reason: string): QueueItem => ({ key: t.id, id: t.id, artist: t.artist, title: t.title, reason });
  const five: QueueItem[] = [], inbox: QueueItem[] = [];
  for (const t of tracks) {
    if (!t.rbId) continue;
    const fam = familyOf(effectiveTags(t.myTags ?? [], t.pending), families);
    const rating = t.pending?.rating ?? t.rating ?? 0;
    if (rating === 5 && !fam) five.push(item(t, "no family"));
    if (!fam || !rating) inbox.push(item(t, [!fam && "no family", !rating && "no rating"].filter(Boolean).join(" · ")));
  }
  // A check item the queued tags already resolve (the outlier's family changed, the missing tag is on) is gone.
  const fromCheck = (c: CheckItem, reason: string): QueueItem[] => {
    const t = byId.get(c.id);
    const on = t && effectiveTags(t.myTags ?? [], t.pending).includes(c.tag);
    return t && on === (c.kind === "outlier") ? [{ ...item(t, reason), key: `${c.id}:${c.kind}:${c.tag}`, check: { kind: c.kind, tag: c.tag } }] : [];
  };
  const fams = new Set(vinyl?.families.map((f) => f.name));
  const vinylItems = (vinyl?.items ?? []).flatMap((r) =>
    (r.tracks ?? [])
      .filter((t) => !(vinylTags[`vinyl:${r.id}:${t.position}`] ?? r.note.tracks?.[t.position]?.tags ?? []).some((x) => fams.has(x)))
      .map((t) => ({ key: `vinyl:${r.id}:${t.position}`, id: `vinyl:${r.id}:${t.position}`, artist: t.artist || r.artist, title: t.title ?? undefined, reason: r.styles.length ? `Discogs: ${r.styles.join(" · ")}` : "" })),
  );
  return {
    five,
    outliers: (check?.outliers ?? []).flatMap((o) => fromCheck(o, `${o.tag}? ${o.majorityCount}/10 neighbours: ${o.majority ?? "–"}`)),
    missing: (check?.missing ?? []).flatMap((m) => fromCheck(m, `${m.tag}? ${m.count}/10 neighbours`)),
    inbox,
    vinyl: [...new Map(vinylItems.map((v) => [v.key, v])).values()],
  };
}

/** The frozen queue (null: the live list) with the live reasons; items the live list no longer holds are resolved and
 * left out, but the current one stays, marked done. */
export function queueView(frozen: QueueItem[] | null, live: QueueItem[], currentKey: string | null): QueueItem[] {
  if (!frozen) return live;
  const byKey = new Map(live.map((i) => [i.key, i]));
  return frozen.flatMap((i) => byKey.get(i.key) ?? (i.key === currentKey ? [{ ...i, done: true }] : []));
}

/** The key next to `key` in `dir` (stays at the ends; the first when `key` is not in the list). */
export function step(items: QueueItem[], key: string | null, dir: 1 | -1) {
  if (!items.length) return null;
  const i = items.findIndex((x) => x.key === key);
  return i < 0 ? items[0].key : items[Math.min(items.length - 1, Math.max(0, i + dir))].key;
}

export type KeyAction =
  | { type: "play" } | { type: "jump"; at: number } | { type: "seek"; by: number } | { type: "family"; index: number }
  | { type: "energy"; index: number } | { type: "accept" } | { type: "next" } | { type: "prev" };

const KEYS: Record<string, KeyAction> = {
  Space: { type: "play" }, KeyQ: { type: "jump", at: 0.25 }, KeyW: { type: "jump", at: 0.5 }, KeyE: { type: "jump", at: 0.75 },
  KeyJ: { type: "seek", by: -15 }, KeyK: { type: "seek", by: 15 }, Enter: { type: "accept" }, ArrowRight: { type: "next" }, ArrowLeft: { type: "prev" },
};

/** The Tag tab's shortcut for a key press (by physical key, so Shift+1 is Digit1), or null. */
export function keyAction({ code, shiftKey }: { key: string; code: string; shiftKey: boolean }): KeyAction | null {
  const digit = /^Digit([1-7])$/.exec(code)?.[1];
  if (digit) return shiftKey ? (+digit <= 5 ? { type: "energy", index: +digit - 1 } : null) : { type: "family", index: +digit - 1 };
  return shiftKey ? null : KEYS[code] ?? null;
}

/** "Copy tags": `mine` plus `theirs`' tags of every row but the one-of tag sets (energy, mood); their family replaces mine. */
export function adoptTags(mine: string[], theirs: string[], vocab: Record<string, string[]>, sets: TagSets) {
  const copy = Object.entries(vocab).filter(([g]) => !sets[g]?.oneOf).flatMap(([, names]) => names).filter((t) => theirs.includes(t));
  const fam = vocab.family ?? [];
  const keep = copy.some((t) => fam.includes(t)) ? mine.filter((t) => !fam.includes(t)) : mine;
  return [...keep, ...copy.filter((t) => !keep.includes(t))];
}

/** `tags` added to `mine` in order; a tag of a one-of set (energy, mood) replaces the one there. */
export const addTags = (mine: string[], tags: string[], sets: TagSets) => tags.reduce((acc, t) => withTag(acc, t, rivals(sets, t)), mine);

/** A suggestion Enter accepts: at least 5 in 10 neighbours carry it, or Discogs gives it 0.30 or more. */
export const isStrong = (s: TagSuggestion) => s.score >= (s.source === "neighbours" ? 0.5 : 0.3);

/** "Accept suggestions": the strong ones added to `mine`, strongest first; a family only when `mine` has none (the
 * strongest), and one tag per one-of set (energy, mood). */
export function acceptTags(mine: string[], suggestions: TagSuggestion[], family: string[], sets: TagSets) {
  const taken = new Set(mine.some((t) => family.includes(t)) ? ["family"] : []);
  const tags: string[] = [];
  for (const s of suggestions.filter(isStrong).sort((a, b) => b.score - a.score)) {
    const group = family.includes(s.tag) ? "family" : Object.keys(sets).find((g) => sets[g].oneOf && sets[g].tags.includes(s.tag));
    if (group && taken.has(group)) continue;
    if (group) taken.add(group);
    tags.push(s.tag);
  }
  return addTags(mine, tags, sets);
}

/** Tags at least 4 in 10 of `neighbours` carry that `mine` lacks, most shared first. */
export function neighbourSuggestions(neighbours: string[][], mine: string[]): TagSuggestion[] {
  const n = neighbours.length;
  const votes = new Map<string, number>();
  for (const tags of neighbours) for (const t of new Set(tags)) votes.set(t, (votes.get(t) ?? 0) + 1);
  return [...votes]
    .filter(([t, c]) => !mine.includes(t) && c / n >= 0.4)
    .sort((a, b) => b[1] - a[1])
    .map(([tag, c]) => ({ tag, source: "neighbours", score: c / n, why: `${c}/${n} neighbours: ${tag}` }));
}

export type Today = { day: string; ids: string[] };
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Today's set of changed tracks with `id` added; a new day starts empty. */
export function bumpToday(s: Today | null, id: string, now = new Date()): Today {
  const day = localDay(now);
  const ids = s?.day === day ? s.ids : [];
  return { day, ids: ids.includes(id) ? ids : [...ids, id] };
}
export const todayCount = (s: Today | null, now = new Date()) => (s?.day === localDay(now) ? s.ids.length : 0);

export const parseVinylId = (id: string) => {
  const m = /^vinyl:(\d+):(.*)$/.exec(id); // Discogs leaves some positions empty
  return m ? { rid: m[1], pos: m[2] } : null;
};

/** The record's note with one track's tags replaced, for PUT /api/vinyl/note. */
export const withTrackTags = (note: VinylNote, pos: string, tags: string[]): VinylNote => ({
  ...note,
  tracks: { ...note.tracks, [pos]: { ...note.tracks?.[pos], tags } as TrackNote },
});

/** Left edge in % of the spectrogram image for a position 0–1: crate/scan.py draws ffmpeg showspectrumpic at
 * s=1024x384 with legend=1, which centres the 1024 px plot between equal side margins (64 px top and bottom). */
export const playheadLeft = (naturalWidth: number, at: number) => (((naturalWidth - 1024) / 2 + at * 1024) / naturalWidth) * 100;
