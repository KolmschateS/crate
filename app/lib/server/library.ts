import { CAMELOT, compatible, parseBrowse } from "@/lib/browse";
import { effectiveTags, familyOf, vocabulary } from "@/lib/rekordbox";
import type { Facets, LibraryIndex, LibraryPage, LibraryTrack, QueueEntry, RekordboxIndex, RekordboxTrack } from "@/lib/types";
import type { Vocab } from "./vocab";

const empty = (v: unknown) => v === null || v === undefined || v === "";

/** The index's tracks without path, with Rekordbox's id, My Tags, rating, colour, dates, BPM/key fill and queued edits where it has the file. */
export function libraryTracks(index: LibraryIndex, rekordbox: RekordboxIndex | null, queue: Record<string, QueueEntry> | null): LibraryTrack[] {
  const rb = new Map(Object.entries(rekordbox?.tracks ?? {}).map(([rbId, r]) => [r.path.normalize("NFC"), [rbId, r] as [string, RekordboxTrack]]));
  return Object.entries(index.tracks ?? {}).map(([id, t]) => {
    const { path: p, spectrogram_png: png, ...rest } = t;
    const [rbId, r] = (p && rb.get(p.normalize("NFC"))) || [];
    const fill = r
      ? {
          bpm: empty(rest.bpm) || Number(rest.bpm) === 0 ? r.bpm : rest.bpm, key: empty(rest.key) ? r.key : rest.key, camelot: empty(rest.key) ? r.camelot : rest.camelot,
          rbId, myTags: r.myTags ?? [], rating: r.rating, color: r.color ?? null, pending: queue?.[rbId!], added: r.added ?? null, updated: r.updated ?? null,
        }
      : {};
    return { ...rest, ...fill, id, hasSpectrogram: !!png, inRekordbox: rekordbox ? !!r : null } as LibraryTrack;
  });
}

const count = <T,>(items: T[], keys: (t: T) => (string | null | undefined)[]) => {
  const out: Record<string, number> = {};
  for (const t of items) for (const k of new Set(keys(t))) if (k) out[k] = (out[k] ?? 0) + 1;
  return out;
};

// shortcut: filters the whole index on every request, once per facet group; fine for a few thousand tracks.
export function queryLibrary(
  index: LibraryIndex | null, sp: URLSearchParams, vocab: Pick<Vocab, "families" | "tagSets">, rekordbox: RekordboxIndex | null = null,
  queue: Record<string, QueueEntry> | null = null,
): LibraryPage & { all?: LibraryTrack[] } {
  const { families, tagSets } = vocab;
  if (!index) return { total: 0, tracks: [], genres: [], formats: [], indexed: false, families, tagSets };
  const rbTracks = Object.values(rekordbox?.tracks ?? {});
  const groups = vocabulary(rekordbox?.tags ?? {}, tagSets);
  const lists = rekordbox?.playlists ?? [];
  // The 00 Inbox rule of rekordbox-write: no family tag or no rating.
  const untagged = (t: LibraryTrack) => !!t.rbId && (!familyOf(t.myTags ?? [], families) || !t.rating);
  const all = libraryTracks(index, rekordbox, queue);
  const distinct = (k: "genre" | "format") =>
    [...new Set(all.map((t) => t[k]).filter((v): v is string => !empty(v)))].sort((a, b) => a.localeCompare(b));
  const genres = distinct("genre"), formats = distinct("format");

  const { filters: f, sort } = parseBrowse(sp);
  const tags = new Map(all.map((t) => [t.id, effectiveTags(t.myTags ?? [], t.pending)]));
  const rating = (t: LibraryTrack) => t.pending?.rating ?? t.rating ?? 0;
  const bpm = (t: LibraryTrack) => (empty(t.bpm) || !Number(t.bpm) ? null : Number(t.bpm));
  const rbState = (t: LibraryTrack) => [t.rbId ? "in" : t.inRekordbox === false ? "not-imported" : null, untagged(t) ? "untagged" : null];
  // Content ids per playlist, a folder's being all its descendants'.
  const members = new Map<string, Set<string>>();
  const collect = (id: string): Set<string> => {
    if (members.has(id)) return members.get(id)!;
    const own = new Set(lists.find((p) => p.id === id)?.trackIds ?? []);
    members.set(id, own);
    for (const c of lists) if (c.parentId === id) for (const x of collect(c.id)) own.add(x);
    return own;
  };
  lists.forEach((p) => collect(p.id));

  const q = f.q.trim().toLowerCase();
  const [lo, hi] = f.bpm;
  const id = sp.get("id") ?? "";
  const tests: Record<string, (t: LibraryTrack) => boolean> = {};
  for (const [g, want] of Object.entries(f.tags)) if (want.length) tests[`tag:${g}`] = (t) => want.some((x) => tags.get(t.id)!.includes(x));
  if (lo != null || hi != null) tests.bpm = (t) => bpm(t) != null && (lo == null || bpm(t)! >= lo) && (hi == null || bpm(t)! <= hi);
  if (f.key) tests.key = (t) => !!t.camelot && (f.compat ? compatible(f.key, t.camelot) : t.camelot === f.key);
  if (f.rating) tests.rating = (t) => rating(t) >= f.rating;
  if (f.format.length) tests.format = (t) => f.format.includes(t.format ?? "");
  if (f.verdict.length) tests.verdict = (t) => f.verdict.includes(t.verdict ?? "");
  if (f.rekordbox && f.rekordbox !== "missing") tests.rekordbox = (t) => rbState(t).includes(f.rekordbox);
  if (f.playlist) tests.playlist = (t) => !!t.rbId && !!members.get(f.playlist)?.has(t.rbId);
  if (q) tests.q = (t) => [t.artist, t.title, t.label, t.file, t.key, t.genre].some((v) => String(v ?? "").toLowerCase().includes(q));
  if (id) tests.id = (t) => t.id === id;
  const without = (skip: string) => all.filter((t) => Object.entries(tests).every(([k, test]) => k === skip || test(t)));
  let list = without("");

  const bpms = without("bpm").map(bpm).filter((b): b is number => b != null);
  const inLists = without("playlist").map((t) => t.rbId).filter(Boolean) as string[];
  const facets: Facets = {
    tags: Object.fromEntries(Object.entries(groups).map(([g, names]) => {
      const n = count(without(`tag:${g}`), (t) => tags.get(t.id)!);
      return [g, Object.fromEntries(names.map((x) => [x, n[x] ?? 0]))];
    })),
    key: count(without("key"), (t) => [t.camelot]),
    rating: Object.fromEntries([1, 2, 3, 4, 5].map((r) => [r, without("rating").filter((t) => rating(t) >= r).length])),
    format: count(without("format"), (t) => [t.format]),
    verdict: count(without("verdict"), (t) => [t.verdict]),
    rekordbox: { in: 0, "not-imported": 0, untagged: 0, ...count(without("rekordbox"), rbState) },
    playlists: Object.fromEntries(lists.map((p) => [p.id, inLists.filter((x) => members.get(p.id)!.has(x)).length])),
    bpm: bpms.length ? { min: Math.min(...bpms), max: Math.max(...bpms) } : null,
  };

  const energy = tagSets.energy?.tags ?? [];
  const value: (t: LibraryTrack) => unknown = {
    added: (t: LibraryTrack) => t.added,
    updated: (t: LibraryTrack) => (t.pending ? "9999" : t.updated),
    rating: (t: LibraryTrack) => (t.rbId ? rating(t) : null),
    bpm,
    key: (t: LibraryTrack) => { const i = CAMELOT.indexOf(t.camelot ?? ""); return i < 0 ? null : i; },
    energy: (t: LibraryTrack) => { const i = energy.findIndex((e) => tags.get(t.id)!.includes(e)); return i < 0 ? null : i; },
    cutoff: (t: LibraryTrack) => t.cutoffKhz,
  }[sort.key] ?? ((t: LibraryTrack) => t[sort.key as keyof LibraryTrack]);
  const dir = sort.dir === "desc" ? -1 : 1;
  list = list.sort((a, b) => {
    const x = value(a), y = value(b);
    if (empty(x) || empty(y)) return Number(empty(x)) - Number(empty(y));
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: "base", numeric: true });
    return c * dir;
  });
  const offset = Math.max(0, Number(sp.get("offset")) || 0);
  const limit = Math.max(0, Math.min(1000, Number(sp.get("limit") ?? 200) || 0));
  const inRekordbox = all.filter((t) => t.rbId).length;
  const status = rekordbox
    ? {
        syncedAt: rekordbox.updatedAt, notImported: all.filter((t) => t.inRekordbox === false).length, missing: rbTracks.filter((r) => !r.exists).length,
        tagged: inRekordbox - all.filter(untagged).length, inRekordbox, tags: rekordbox.tags ?? {},
      }
    : null;
  return {
    total: list.length, tracks: list.slice(offset, offset + limit), genres, formats, indexed: true, updatedAt: index.updatedAt, rekordbox: status,
    facets, playlists: lists.map(({ id, name, parentId, kind, seq }) => ({ id, name, parentId, kind, seq })), families, tagSets, all: list,
  };
}
