import { COLOR_HEX } from "@/lib/rekordbox";
import { trackGlyph } from "@/lib/fingerprint";
import { camelot } from "@/lib/labels";
import { SECTIONS, type SetTrack } from "@/lib/sets";
import type { Families, QueueEntry } from "@/lib/types";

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

/** The 3D camera: turn around the vertical axis, tilt (0 looks straight down, π/2 from the side) and zoom; `ox`/`oy`
 * shift the picture (pixels at k = 1, growing with k) so a fitted cloud stays centred. */
export type Cam = { yaw: number; pitch: number; k: number; ox?: number; oy?: number };
export type ZBy = "bpm" | "energy" | "rating";
const HEIGHT = 0.6, DIST = 3;

/** [x, y, depth] of a 0..1 point at height z (0..1) in a w×h canvas; a larger depth is nearer the viewer. */
export function project(p: XY, z: number, c: Cam, w: number, h: number): [number, number, number] {
  const [wx, wy, wz] = [p.x - 0.5, p.y - 0.5, z * HEIGHT];
  const rx = wx * Math.cos(c.yaw) - wy * Math.sin(c.yaw);
  const ry = wx * Math.sin(c.yaw) + wy * Math.cos(c.yaw);
  const d = ry * Math.sin(c.pitch) + wz * Math.cos(c.pitch);
  const s = (Math.min(w, h) * 0.6 * c.k * DIST) / (DIST - d);
  return [w / 2 + rx * s + (c.ox ?? 0) * c.k, h / 2 + (ry * Math.cos(c.pitch) - wz * Math.sin(c.pitch)) * s + (c.oy ?? 0) * c.k, d];
}

/** The points on screen, far to near (draw in this order); an unknown height sits on the floor. `f` grows with nearness. */
export function projectAll<T extends XY>(points: T[], z: (p: T) => number | null, c: Cam, w: number, h: number) {
  return points
    .map((p) => {
      const [x, y, d] = project(p, z(p) ?? 0, c, w, h);
      return { p, x, y, d, f: DIST / (DIST - d) };
    })
    .sort((a, b) => a.d - b.d);
}

/** `c` centred on the points and zoomed so they span `fill` of the canvas on its tighter side. */
export function fitCam<T extends XY>(points: T[], z: (p: T) => number | null, c: Cam, w: number, h: number, fill = 0.85): Cam {
  if (!points.length) return c;
  const one = { ...c, k: 1, ox: 0, oy: 0 };
  const xy = points.map((p) => project(p, z(p) ?? 0, one, w, h));
  const [x0, x1] = [Math.min(...xy.map((q) => q[0])), Math.max(...xy.map((q) => q[0]))];
  const [y0, y1] = [Math.min(...xy.map((q) => q[1])), Math.max(...xy.map((q) => q[1]))];
  const k = Math.min(8, Math.max(0.5, fill / Math.max((x1 - x0) / w, (y1 - y0) / h, 1e-6)));
  return { ...c, k, ox: w / 2 - (x0 + x1) / 2, oy: h / 2 - (y0 + y1) / 2 };
}

/** Label spots (lx, ly) for circles of radius `r` at (x, y): on the spot when free, else the nearest free place around
 * it, so no two labels overlap. */
export function spreadLabels<T extends { x: number; y: number }>(stops: T[], r: number) {
  const placed: (T & { lx: number; ly: number })[] = [];
  const free = (x: number, y: number) => placed.every((q) => Math.hypot(q.lx - x, q.ly - y) >= 2 * r);
  for (const s of stops) {
    let spot: [number, number] = [s.x, s.y];
    // shortcut: rings of 12 candidates, O(n²) per set; fine for a set's few dozen stops.
    search: for (let ring = 1; !free(...spot) && ring <= 20; ring++)
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * 2 * Math.PI, d = ring * r;
        if (free(s.x + d * Math.cos(a), s.y + d * Math.sin(a))) {
          spot = [s.x + d * Math.cos(a), s.y + d * Math.sin(a)];
          break search;
        }
      }
    placed.push({ ...s, lx: spot[0], ly: spot[1] });
  }
  return placed;
}

/** The projected point closest to (cx, cy) within `r` pixels, the nearer one on a tie; or null. */
export function pick<T extends { x: number; y: number }>(projected: T[], cx: number, cy: number, r = 6): T | null {
  let best: T | null = null, bestD = r * r;
  for (const q of projected) {
    const d = (q.x - cx) ** 2 + (q.y - cy) ** 2;
    if (d <= bestD) [best, bestD] = [q, d];
  }
  return best;
}

/** Height 0..1: BPM over `range` (clamped), energy e1–e5 or rating ★1–★5 (a queued one first); null when unknown. */
export function zOf(p: { tags: string[]; bpm?: number | string | null; rating?: number; pending?: QueueEntry }, by: ZBy, [lo, hi] = [100, 150]) {
  if (by === "bpm") {
    const b = bpmOf(p.bpm);
    return b == null ? null : Math.min(1, Math.max(0, (b - lo) / Math.max(1, hi - lo)));
  }
  const v = by === "energy" ? energyOf(p.tags) : p.pending?.rating ?? p.rating;
  return v ? (v - 1) / 4 : null;
}

/** [height, label] ticks for the height axis. */
export function zTicks(by: ZBy, [lo, hi] = [100, 150]): [number, string][] {
  if (by !== "bpm") return [0, 1, 2, 3, 4].map((i) => [i / 4, by === "energy" ? `e${i + 1}` : `★${i + 1}`]);
  const step = hi - lo > 80 ? 20 : 10;
  const out: [number, string][] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push([(v - lo) / Math.max(1, hi - lo), String(v)]);
  return out;
}

/** A set's tracks on the map in play order (section by section), numbered by place in the set; those not on it skipped. */
export function setLine<T extends { id: string }>(tracks: SetTrack[], points: T[]) {
  const byId = new Map(points.map((p) => [p.id, p]));
  const ordered = tracks.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || i - j);
  const stops: { n: number; p: T }[] = [], skipped: { n: number; id: string }[] = [];
  ordered.forEach(([t], i) => {
    const p = byId.get(t.id);
    if (p) stops.push({ n: i + 1, p });
    else skipped.push({ n: i + 1, id: t.id });
  });
  return { stops, skipped };
}
