import type { Families, QueueEntry } from "@/lib/types";

type Synced = { myTags: string[]; rating: number };
/** What to POST for this track (null clears it from the queue) and the queue entry the page shows as pending. */
export type Change = { send: QueueEntry | null; pending: QueueEntry | undefined };

/** Same merge as the engine's rekordbox-queue: a tag moves between add and remove, a rating replaces. */
function merge(p: QueueEntry | undefined, change: QueueEntry): QueueEntry {
  const out: QueueEntry = { ...p, ...("rating" in change ? { rating: change.rating } : {}) };
  if (change.myTags) {
    const add = (p?.myTags?.add ?? []).filter((t) => !change.myTags!.remove.includes(t));
    const remove = (p?.myTags?.remove ?? []).filter((t) => !change.myTags!.add.includes(t));
    out.myTags = {
      add: [...add, ...change.myTags.add.filter((t) => !add.includes(t))],
      remove: [...remove, ...change.myTags.remove.filter((t) => !remove.includes(t))],
    };
  }
  return out;
}

export const effectiveTags = (myTags: string[], p?: QueueEntry) => [
  ...myTags.filter((t) => !p?.myTags?.remove.includes(t)),
  ...(p?.myTags?.add ?? []).filter((t) => !myTags.includes(t)),
];

export const isPendingTag = (myTags: string[], p: QueueEntry | undefined, tag: string) =>
  myTags.includes(tag) ? !!p?.myTags?.remove.includes(tag) : !!p?.myTags?.add.includes(tag);

const changes = (t: Synced, p: QueueEntry) =>
  (p.rating !== undefined && p.rating !== t.rating) || [...t.myTags, ...(p.myTags?.add ?? [])].some((tag) => isPendingTag(t.myTags, p, tag));

function apply(t: Synced, p: QueueEntry | undefined, change: QueueEntry): Change {
  const next = merge(p, change);
  return changes(t, next) ? { send: change, pending: next } : { send: null, pending: undefined };
}

/** Toggles `tag`; switching it on also removes the `rivals` (the other tags of a one-of group) the track has. */
export function toggleTag(t: Synced, p: QueueEntry | undefined, tag: string, rivals: string[] = []): Change {
  const have = effectiveTags(t.myTags, p);
  const on = have.includes(tag);
  return apply(t, p, { myTags: { add: on ? [] : [tag], remove: on ? [tag] : rivals.filter((r) => r !== tag && have.includes(r)) } });
}

/** Queues whatever turns the track's tags into `tags`. */
export function setTags(t: Synced, p: QueueEntry | undefined, tags: string[]): Change {
  const have = effectiveTags(t.myTags, p);
  return apply(t, p, { myTags: { add: tags.filter((x) => !have.includes(x)), remove: have.filter((x) => !tags.includes(x)) } });
}

/** My Tag groups the next rekordbox-write creates when missing (CRATE_GROUPS in crate/rekordbox_write.py). */
export const CRATE_GROUPS: Record<string, string[]> = {
  energy: ["e1", "e2", "e3", "e4", "e5"],
  mood: ["dark", "neutral", "bright"],
  mix: ["tool", "track", "long intro", "long outro"],
};
const ONE_OF = ["energy", "mood"];

/** The synced My Tags plus Crate's groups' missing tags, like the write adds them (a name used elsewhere is skipped). */
export function vocabulary(tags: Record<string, string[]>) {
  const used = new Set(Object.values(tags).flat());
  const out = { ...tags };
  for (const [g, names] of Object.entries(CRATE_GROUPS)) out[g] = [...(tags[g] ?? []), ...names.filter((n) => !used.has(n))];
  return out;
}

/** The tags that exclude each other in `group`: all of a one-of group, none otherwise. */
export const rivals = (vocab: Record<string, string[]>, group: string) => (ONE_OF.includes(group) ? vocab[group] ?? [] : []);

/** A plain tag list (a vinyl track's) with `tag` on, its rivals off. */
export const withTag = (tags: string[], tag: string, rivals: string[]) =>
  tags.includes(tag) ? tags : [...tags.filter((t) => !rivals.includes(t)), tag];
export const toggleIn = (tags: string[], tag: string, rivals: string[]) =>
  tags.includes(tag) ? tags.filter((t) => t !== tag) : withTag(tags, tag, rivals);

export const setRating = (t: Synced, p: QueueEntry | undefined, rating: number): Change => apply(t, p, { rating });

export const familyOf = (tags: string[], families: Families) => Object.keys(families).find((f) => tags.includes(f)) ?? null;

/** Rekordbox's track colours as dots. */
export const COLOR_HEX: Record<string, string> = {
  Pink: "#ec4899", Red: "#ef4444", Orange: "#f97316", Yellow: "#eab308", Green: "#22c55e", Aqua: "#06b6d4", Blue: "#3b82f6", Purple: "#a855f7",
};
