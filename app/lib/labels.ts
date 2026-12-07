import type { Condition, VinylNote } from "@/lib/types";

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
export const recordTags = (note: VinylNote) => [...new Set(Object.values(note.tracks ?? {}).flatMap((t) => t.tags ?? []))];

/** "Deep House" → "DH", "Techno" → "Tech". */
export function styleAbbr(style: string) {
  const words = style.split(/[\s-]+/).filter(Boolean);
  return words.length > 1 ? words.map((w) => w[0].toUpperCase()).join("") : style.slice(0, 4);
}
