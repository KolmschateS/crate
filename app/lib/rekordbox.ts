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

export function toggleTag(t: Synced, p: QueueEntry | undefined, tag: string): Change {
  const on = effectiveTags(t.myTags, p).includes(tag);
  return apply(t, p, { myTags: { add: on ? [] : [tag], remove: on ? [tag] : [] } });
}

export const setRating = (t: Synced, p: QueueEntry | undefined, rating: number): Change => apply(t, p, { rating });

export const familyOf = (tags: string[], families: Families) => Object.keys(families).find((f) => tags.includes(f)) ?? null;

/** Rekordbox's track colours as dots. */
export const COLOR_HEX: Record<string, string> = {
  Pink: "#ec4899", Red: "#ef4444", Orange: "#f97316", Yellow: "#eab308", Green: "#22c55e", Aqua: "#06b6d4", Blue: "#3b82f6", Purple: "#a855f7",
};
