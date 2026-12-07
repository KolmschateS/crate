import { recordGlyph, trackGlyph } from "@/lib/fingerprint";
import type { Condition, Family, TrackNote, VinylNote } from "@/lib/types";

/** Avery L7160 on A4, in mm: 21 labels of 63.5 × 38.1, 3 columns × 7 rows. */
export const L7160 = { cols: 3, rows: 7, width: 63.5, height: 38.1, top: 15.15, left: 7.2, pitchX: 66.04, pitchY: 38.1 };
const PER_SHEET = L7160.cols * L7160.rows;
const mm = (n: number) => Math.round(n * 100) / 100;

/** Sheet and top-left corner (mm) of `count` labels, starting at label `start` (1–21) of the first sheet. */
export function labelSlots(count: number, start: number) {
  const first = Math.min(PER_SHEET, Math.max(1, Math.floor(start) || 1)) - 1;
  return Array.from({ length: count }, (_, i) => {
    const slot = first + i, n = slot % PER_SHEET;
    return {
      page: Math.floor(slot / PER_SHEET),
      x: mm(L7160.left + (n % L7160.cols) * L7160.pitchX),
      y: mm(L7160.top + Math.floor(n / L7160.cols) * L7160.pitchY),
    };
  });
}

/** Tracks grouped by the side letters of their position ("A1" → "A"), in order; CD numbers form one "" group. */
export function sides<T extends { position: string }>(tracks: T[]): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const t of tracks) {
    const side = /^[A-Z]*/i.exec(t.position)![0].toUpperCase();
    out.set(side, [...(out.get(side) ?? []), t]);
  }
  return [...out];
}

/** "33" when all set sides agree, "A33 B45" when they differ, "" when none is set. */
export function rpmText(rpm: Record<string, number> | undefined, sideNames: string[]) {
  const set = sideNames.filter((s) => rpm?.[s]);
  if (new Set(set.map((s) => rpm![s])).size <= 1) return set.length ? String(rpm![set[0]]) : "";
  return set.map((s) => `${s}${rpm![s]}`).join(" ");
}

/** A Discogs grade's code: "Very Good Plus (VG+)" → "VG+", "Near Mint (NM or M-)" → "NM", "Generic" stays. */
const grade = (g: string | null) => (g ? (/\(([^)\s]+)/.exec(g)?.[1] ?? g) : "");

/** "VG+/VG"; just the media grade without a sleeve grade; "" without either. */
export function conditionText(c: Condition | undefined) {
  if (!c || (!c.media && !c.sleeve)) return "";
  return c.sleeve ? `${grade(c.media)}/${grade(c.sleeve)}` : grade(c.media);
}

/** The family most of a record's tracks carry. */
export const mainFamily = (counts: Record<string, number>) =>
  Object.entries(counts).reduce<[string, number] | undefined>((best, e) => (!best || e[1] > best[1] ? e : best), undefined)?.[0];

/** Every tag on any of the record's tracks, once, in track order. */
/** The note without the old record-wide `family`/`styles` once the record has tracks: the engine has moved them onto
 * every track then, so saving them again would bring them back. Kept while the tracklist is unknown or empty. */
export function withoutLegacy(note: VinylNote, tracks: unknown[] | null) {
  if (!tracks?.length) return note;
  const rest = { ...note };
  delete rest.family;
  delete rest.styles;
  return rest;
}
export const recordTags = (note: VinylNote) => [...new Set(Object.values(note.tracks ?? {}).flatMap((t) => t.tags ?? []))];

/** A track's family symbols (in family order) and whether it carries the vocal tag. */
export const trackMarks = (tags: string[], families: Family[]) => ({
  symbols: families.filter((f) => tags.includes(f.name)).map((f) => f.symbol),
  vocal: tags.includes("vocal"),
});

/** The colour bar on the label's top edge: one segment per family, as wide as its share of the family tags (mm). */
export function familyBar(counts: Record<string, number>, families: Family[]) {
  const fams = families.filter((f) => counts[f.name]).sort((a, b) => counts[b.name] - counts[a.name]);
  const total = fams.reduce((s, f) => s + counts[f.name], 0);
  let x = 0;
  return fams.map((f) => {
    const width = mm((counts[f.name] / total) * L7160.width);
    const seg = { name: f.name, color: f.color, x: mm(x), width };
    x += width;
    return seg;
  });
}

/** "VG+/VG · note". */
export const footerText = (c: Condition | undefined, note: VinylNote) => [conditionText(c), note.note?.trim()].filter(Boolean).join(" · ");

/** A vinyl BPM as a clean string ("124.5", "124" for "124.0"), "" when empty, null unless 60–200 with ≤1 decimal. */
export function parseBpm(s: string | undefined) {
  const v = (s ?? "").trim();
  if (!v) return "";
  if (!/^\d{2,3}(\.\d)?$/.test(v)) return null;
  const n = Number(v);
  return n >= 60 && n <= 200 ? String(n) : null;
}

const PITCH: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Camelot code ("8A") for a Camelot or standard key ("8a", "Am", "F#m", "Db", "A minor", "Cmaj"), "" when empty, else
 * null. Mirrors crate/audio.py camelot(). */
export function camelot(s: string | undefined) {
  const v = (s ?? "").trim();
  if (!v) return "";
  const c = /^(1[0-2]|[1-9])([AB])$/i.exec(v);
  if (c) return `${Number(c[1])}${c[2].toUpperCase()}`;
  const m = /^([A-G])([#♯b♭]?)\s*(m|min|minor|maj|major)?$/.exec(v);
  if (!m) return null;
  const pc = PITCH[m[1]] + (m[2] === "#" || m[2] === "♯" ? 1 : m[2] ? -1 : 0);
  const minor = ["m", "min", "minor"].includes(m[3]);
  // each step on the wheel is a fifth (7 semitones); A minor and C major are 8
  return `${((((pc - (minor ? 9 : 0)) * 7 + 7) % 12) + 12) % 12 + 1}${minor ? "A" : "B"}`;
}

/** Every position gets the tags of track `from`; their BPM, key and star stay. */
export const copyTags = (tracks: Record<string, TrackNote> | undefined, from: string, positions: string[]) => {
  const tags = tracks?.[from]?.tags ?? [];
  return { ...tracks, ...Object.fromEntries(positions.map((p) => [p, { ...tracks?.[p], tags: [...tags] }])) };
};

/** The record's fingerprint: its noted tracks' tags, BPMs and layers together. */
export const vinylGlyph = (note: VinylNote) => recordGlyph(Object.values(note.tracks ?? {}).map((t) => trackGlyph(t.tags ?? [], t.bpm)));
