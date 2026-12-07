import { camelot as keyCode } from "@/lib/labels";

/** The Library browser's filters and sort, as stored in the URL and in saved views. */
export type Filters = {
  q: string;
  /** Tag group (family, style, energy…) -> selected tags: OR within a group, AND across groups. */
  tags: Record<string, string[]>;
  bpm: [number | null, number | null];
  /** A Camelot value (8A); `compat` also matches its ±1 neighbours. */
  key: string;
  compat: boolean;
  /** At least this rating; 0 = any. */
  rating: number;
  format: string[];
  verdict: string[];
  /** in | not-imported | untagged | missing; "" = any. */
  rekordbox: string;
  /** A Rekordbox playlist or folder id; a folder includes all its descendants' tracks. */
  playlist: string;
};
export type Sort = { key: string; dir: "asc" | "desc" };

export const SORTS = ["added", "rating", "bpm", "key", "energy", "updated", "artist", "title", "genre", "label", "year", "format", "cutoff"];
export const DEFAULT_SORT: Sort = { key: "added", dir: "desc" };

export const CAMELOT = Array.from({ length: 24 }, (_, i) => `${(i >> 1) + 1}${i % 2 ? "B" : "A"}`);
/** Camelot value of a Camelot (8A), Open Key (1m = 8A, 1d = 8B) or musical (Am, F#min, Emaj, Db) key; null if unknown. */
export function camelot(key: string | null | undefined): string | null {
  const open = /^(1[0-2]|[1-9])([dm])$/.exec((key ?? "").trim());
  if (open) return `${((+open[1] + 6) % 12) + 1}${open[2] === "m" ? "A" : "B"}`;
  return keyCode(key ?? undefined) || null;
}

/** The key, its neighbours on the wheel (±1, same letter) and its relative (other letter). */
export function compatible(c: string): string[] {
  const n = parseInt(c), l = c.slice(-1);
  return [c, `${((n + 10) % 12) + 1}${l}`, `${(n % 12) + 1}${l}`, `${n}${l === "A" ? "B" : "A"}`];
}

const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : []);
const num = (v: string | undefined) => (v && /^\d+(\.\d+)?$/.test(v) ? Number(v) : null);

export function parseBrowse(sp: URLSearchParams): { filters: Filters; sort: Sort } {
  const tags: Record<string, string[]> = {};
  for (const t of sp.getAll("tag")) {
    const i = t.indexOf(":");
    if (i > 0 && i < t.length - 1) (tags[t.slice(0, i)] ??= []).push(t.slice(i + 1));
  }
  const [lo, hi] = (sp.get("bpm") ?? "").split("-");
  const rating = Number(sp.get("rating"));
  const key = SORTS.includes(sp.get("sort") ?? "") ? sp.get("sort")! : DEFAULT_SORT.key;
  const d = sp.get("dir");
  return {
    filters: {
      q: sp.get("q") ?? "", tags, bpm: [num(lo), num(hi)], key: camelot(sp.get("key")) ?? "", compat: sp.get("compat") === "1",
      rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : 0,
      format: list(sp.get("format")), verdict: list(sp.get("verdict")), rekordbox: sp.get("rekordbox") ?? "", playlist: sp.get("playlist") ?? "",
    },
    sort: { key, dir: d === "asc" || d === "desc" ? d : key === DEFAULT_SORT.key ? DEFAULT_SORT.dir : "asc" },
  };
}

/** The query string for filters and sort, without defaults. */
export function browseParams(f: Filters, sort: Sort): URLSearchParams {
  const sp = new URLSearchParams();
  if (f.q) sp.set("q", f.q);
  for (const [g, tags] of Object.entries(f.tags)) for (const t of tags) sp.append("tag", `${g}:${t}`);
  if (f.bpm[0] != null || f.bpm[1] != null) sp.set("bpm", `${f.bpm[0] ?? ""}-${f.bpm[1] ?? ""}`);
  if (f.key) sp.set("key", f.key);
  if (f.key && f.compat) sp.set("compat", "1");
  if (f.rating) sp.set("rating", String(f.rating));
  if (f.format.length) sp.set("format", f.format.join(","));
  if (f.verdict.length) sp.set("verdict", f.verdict.join(","));
  if (f.rekordbox) sp.set("rekordbox", f.rekordbox);
  if (f.playlist) sp.set("playlist", f.playlist);
  if (sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir) {
    sp.set("sort", sort.key);
    sp.set("dir", sort.dir);
  }
  return sp;
}

export const RB_LABEL: Record<string, string> = { in: "In Rekordbox", "not-imported": "Not in Rekordbox", untagged: "Untagged", missing: "Missing files" };
export const bpmText = ([lo, hi]: Filters["bpm"]) => (lo != null && hi != null ? `${lo}–${hi}` : lo != null ? `≥ ${lo}` : `≤ ${hi}`) + " BPM";

/** The active filters (the folder aside), each with its label and the filters without it. */
export function activeFilters(f: Filters): { label: string; without: Filters }[] {
  const chips: [string, Partial<Filters>][] = [
    ...(f.q ? [[`“${f.q}”`, { q: "" }] as [string, Partial<Filters>]] : []),
    ...Object.entries(f.tags).flatMap(([g, ts]) => ts.map((t) => [t, { tags: { ...f.tags, [g]: ts.filter((x) => x !== t) } }] as [string, Partial<Filters>])),
    ...(f.bpm[0] != null || f.bpm[1] != null ? [[bpmText(f.bpm), { bpm: [null, null] }] as [string, Partial<Filters>]] : []),
    ...(f.key ? [[f.compat ? `${f.key} ±1` : f.key, { key: "", compat: false }] as [string, Partial<Filters>]] : []),
    ...(f.rating ? [[`★ ≥${f.rating}`, { rating: 0 }] as [string, Partial<Filters>]] : []),
    ...(f.rekordbox ? [[RB_LABEL[f.rekordbox] ?? f.rekordbox, { rekordbox: "" }] as [string, Partial<Filters>]] : []),
    ...f.format.map((x) => [x, { format: f.format.filter((y) => y !== x) }] as [string, Partial<Filters>]),
    ...f.verdict.map((x) => [x, { verdict: f.verdict.filter((y) => y !== x) }] as [string, Partial<Filters>]),
  ];
  return chips.map(([label, patch]) => ({ label, without: { ...f, ...patch } }));
}
