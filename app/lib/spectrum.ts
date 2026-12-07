import { COLOR_HEX } from "@/lib/rekordbox";
import { trackGlyph } from "@/lib/fingerprint";
import { camelot } from "@/lib/labels";
import type { Families } from "@/lib/types";

/** Zoom `k` and pan (`x`, `y`, CSS pixels): screen = canvas position × k + pan. */
export type View = { k: number; x: number; y: number };
type XY = { x: number; y: number };

const PAD = 16;
export const GREY = "#a1a1aa";

/** A 0..1 point's position in a w×h canvas (CSS pixels) under the view. */
export const toScreen = (p: XY, v: View, w: number, h: number): [number, number] => [
  (PAD + p.x * (w - 2 * PAD)) * v.k + v.x,
  (PAD + p.y * (h - 2 * PAD)) * v.k + v.y,
];

/** Zooms by `f` (k stays 1–40) around the cursor (cx, cy), so the point under it stays put. */
export function zoomAt(v: View, cx: number, cy: number, f: number): View {
  const k = Math.min(40, Math.max(1, v.k * f));
  const r = k / v.k;
  return { k, x: cx - (cx - v.x) * r, y: cy - (cy - v.y) * r };
}

/** The points inside the screen rectangle between corners a and b. */
export function inBox<T extends XY>(points: T[], a: [number, number], b: [number, number], v: View, w: number, h: number) {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return points.filter((p) => {
    const [sx, sy] = toScreen(p, v, w, h);
    return sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1;
  });
}

/** The point closest to (cx, cy) within `r` pixels, or null. */
export function nearest<T extends XY>(points: T[], cx: number, cy: number, v: View, w: number, h: number, r = 6): T | null {
  let best: T | null = null, bestD = r * r;
  for (const p of points) {
    const [sx, sy] = toScreen(p, v, w, h);
    const d = (sx - cx) ** 2 + (sy - cy) ** 2;
    if (d <= bestD) [best, bestD] = [p, d];
  }
  return best;
}

/** [colour, alpha]: the first family's Rekordbox colour (grey without one); with a highlighted tag, the rest faint grey. */
export function colourOf(p: { families: string[]; tags: string[] }, families: Families, highlight: string | null): [string, number] {
  if (highlight && !p.tags.includes(highlight)) return [GREY, 0.15];
  const c = COLOR_HEX[families[p.families[0]]?.color];
  return c ? [c, 0.9] : [GREY, highlight ? 0.9 : 0.5];
}

const energyOf = (tags: string[]) => trackGlyph(tags).energy;
const bpmOf = (bpm: number | string | null | undefined) => Number(bpm) || null;
/** Blue (0) to red (1). */
const ramp = (t: number) => `hsl(${Math.round(220 - 220 * Math.min(1, Math.max(0, t)))} 80% 55%)`;

/** The BPM gradient's ends: the BPM filter's range (inputs as typed; an open end lies 50 BPM off), else 100–150. */
export function bpmScale(min: string, max: string): [number, number] {
  const lo = Number(min) || (Number(max) ? Number(max) - 50 : 100);
  return [lo, Number(max) || lo + 50];
}

/** [colour, alpha] on a gradient: BPM over `range` (clamped) or energy e1–e5; faint grey when unknown. */
export function colourBy(p: { tags: string[]; bpm?: number | string | null }, by: "bpm" | "energy", [lo, hi] = [100, 150]): [string, number] {
  const v = by === "bpm" ? bpmOf(p.bpm) : energyOf(p.tags);
  if (v == null) return [GREY, 0.15];
  return [ramp(by === "bpm" ? (v - lo) / Math.max(1, hi - lo) : (v - 1) / 4), 0.9];
}

/** "124 BPM · 8A · e4" for the hover. */
export const pointInfo = (p: { tags: string[]; bpm?: number | string | null; key?: string | null }) => {
  const e = energyOf(p.tags), bpm = bpmOf(p.bpm);
  return [bpm && `${+bpm.toFixed(1)} BPM`, camelot(p.key ?? "") || p.key, e && `e${e}`].filter(Boolean).join(" · ");
};

/** Whether the point's BPM lies within min–max (inputs as typed; an empty end is open). */
export function inBpm(p: { bpm?: number | string | null }, min: string, max: string) {
  if (!min && !max) return true;
  const b = bpmOf(p.bpm);
  return b != null && (!min || b >= Number(min)) && (!max || b <= Number(max));
}
