import { DEFAULT_TAG_SETS, familyOf } from "@/lib/rekordbox";
import type { LibraryIndex, LibraryPage, LibraryTrack, QueueEntry, RekordboxIndex, RekordboxTrack } from "@/lib/types";

const SORTS: Record<string, keyof LibraryTrack> = {
  artist: "artist", title: "title", genre: "genre", label: "label", year: "year", bpm: "bpm", key: "key", format: "format", cutoff: "cutoffKhz",
};
const NUMERIC = new Set(["year", "bpm", "cutoffKhz"]);
const empty = (v: unknown) => v === null || v === undefined || v === "";

/** The index's tracks without path, with Rekordbox's id, My Tags, rating, colour, BPM/key fill and queued edits where it has the file. */
export function libraryTracks(index: LibraryIndex, rekordbox: RekordboxIndex | null, queue: Record<string, QueueEntry> | null): LibraryTrack[] {
  const rb = new Map(Object.entries(rekordbox?.tracks ?? {}).map(([rbId, r]) => [r.path.normalize("NFC"), [rbId, r] as [string, RekordboxTrack]]));
  return Object.entries(index.tracks ?? {}).map(([id, t]) => {
    const { path: p, spectrogram_png: png, ...rest } = t;
    const [rbId, r] = (p && rb.get(p.normalize("NFC"))) || [];
    const fill = r
      ? {
          bpm: empty(rest.bpm) || Number(rest.bpm) === 0 ? r.bpm : rest.bpm, key: empty(rest.key) ? r.key : rest.key,
          rbId, myTags: r.myTags ?? [], rating: r.rating, color: r.color ?? null, pending: queue?.[rbId!],
        }
      : {};
    return { ...rest, ...fill, id, hasSpectrogram: !!png, inRekordbox: rekordbox ? !!r : null } as LibraryTrack;
  });
}

// shortcut: filters the whole index on every request; fine for a few thousand tracks.
export function queryLibrary(
  index: LibraryIndex | null, sp: URLSearchParams, rekordbox: RekordboxIndex | null = null, queue: Record<string, QueueEntry> | null = null,
): LibraryPage {
  if (!index) return { total: 0, tracks: [], genres: [], formats: [], indexed: false };
  const rbTracks = Object.values(rekordbox?.tracks ?? {});
  const families = rekordbox?.families ?? {};
  // The 00 Inbox rule of rekordbox-write: no family tag or no rating.
  const untagged = (t: LibraryTrack) => !!t.rbId && (!familyOf(t.myTags ?? [], families) || !t.rating);
  const all = libraryTracks(index, rekordbox, queue);
  const distinct = (k: "genre" | "format") =>
    [...new Set(all.map((t) => t[k]).filter((v): v is string => !empty(v)))].sort((a, b) => a.localeCompare(b));
  const genres = distinct("genre"), formats = distinct("format");
  const q = (sp.get("q") ?? "").trim().toLowerCase();
  const [genre, format, verdict, inRb, id] = ["genre", "format", "verdict", "rekordbox", "id"].map((k) => sp.get(k) || "");
  let list = all.filter(
    (t) =>
      (!id || t.id === id) &&
      (!genre || t.genre === genre) &&
      (!format || t.format === format) &&
      (!verdict || t.verdict === verdict) &&
      (inRb !== "not-imported" || t.inRekordbox === false) &&
      (inRb !== "untagged" || untagged(t)) &&
      (!q || [t.artist, t.title, t.label, t.file, t.key].some((v) => String(v ?? "").toLowerCase().includes(q))),
  );
  const key = SORTS[sp.get("sort") ?? ""] ?? "artist";
  const dir = sp.get("dir") === "desc" ? -1 : 1;
  list = list.sort((a, b) => {
    const x = a[key], y = b[key];
    if (empty(x) || empty(y)) return Number(empty(x)) - Number(empty(y));
    const c = NUMERIC.has(key) ? Number(x) - Number(y) : String(x).localeCompare(String(y), undefined, { sensitivity: "base" });
    return c * dir;
  });
  const offset = Math.max(0, Number(sp.get("offset")) || 0);
  const limit = Math.max(0, Math.min(1000, Number(sp.get("limit") ?? 200) || 0));
  const inRekordbox = all.filter((t) => t.rbId).length;
  const status = rekordbox
    ? {
        syncedAt: rekordbox.updatedAt, notImported: all.filter((t) => t.inRekordbox === false).length, missing: rbTracks.filter((r) => !r.exists).length,
        tagged: inRekordbox - all.filter(untagged).length, inRekordbox, tags: rekordbox.tags ?? {}, families, tagSets: rekordbox.tagSets ?? DEFAULT_TAG_SETS,
      }
    : null;
  return { total: list.length, tracks: list.slice(offset, offset + limit), genres, formats, indexed: true, updatedAt: index.updatedAt, rekordbox: status };
}
