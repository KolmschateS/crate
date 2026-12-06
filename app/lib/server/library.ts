import type { LibraryIndex, LibraryPage, LibraryTrack } from "@/lib/types";

const SORTS: Record<string, keyof LibraryTrack> = {
  artist: "artist", title: "title", genre: "genre", label: "label", year: "year", bpm: "bpm", key: "key", format: "format", cutoff: "cutoffKhz",
};
const NUMERIC = new Set(["year", "bpm", "cutoffKhz"]);
const empty = (v: unknown) => v === null || v === undefined || v === "";

// shortcut: filters the whole index on every request; fine for a few thousand tracks.
export function queryLibrary(index: LibraryIndex | null, sp: URLSearchParams): LibraryPage {
  if (!index) return { total: 0, tracks: [], genres: [], formats: [], indexed: false };
  const all = Object.entries(index.tracks ?? {}).map(([id, t]) => {
    const { path: _p, spectrogram_png: png, ...rest } = t;
    void _p;
    return { ...rest, id, hasSpectrogram: !!png } as LibraryTrack;
  });
  const distinct = (k: "genre" | "format") =>
    [...new Set(all.map((t) => t[k]).filter((v): v is string => !empty(v)))].sort((a, b) => a.localeCompare(b));
  const genres = distinct("genre"), formats = distinct("format");
  const q = (sp.get("q") ?? "").trim().toLowerCase();
  const [genre, format, verdict] = ["genre", "format", "verdict"].map((k) => sp.get(k) || "");
  let list = all.filter(
    (t) =>
      (!genre || t.genre === genre) &&
      (!format || t.format === format) &&
      (!verdict || t.verdict === verdict) &&
      (!q || [t.artist, t.title, t.label, t.file].some((v) => String(v ?? "").toLowerCase().includes(q))),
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
  return { total: list.length, tracks: list.slice(offset, offset + limit), genres, formats, indexed: true, updatedAt: index.updatedAt };
}
