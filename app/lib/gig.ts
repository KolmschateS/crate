import { SECTIONS, type Section } from "@/lib/sets";

/** crate/gig.py's constraints for the planner. */
export type Curve = [number, number][];
export type GigConstraints = {
  name: string; date?: string; durationMin: number;
  bpm: { start: number; end: number; curve?: Curve };
  energy: { curve: Curve };
  families: Record<string, number>;
  styles: { include: string[]; avoid: string[] };
  mood?: string; avoidVocals: boolean;
  sections: Record<Section, number>;
  reference?: string;
};
/** `crate gig-context`: what Claude sees of the library. */
export type GigContext = { tags: Record<string, string[]>; bpm: number[]; gigs: { name: string; date: string }[] };

const SPLIT = [0.1, 0.2, 0.4, 0.2, 0.1];

/** Minutes per section summing to `minutes` (crate/gig.py split): `given` scaled, else 10/20/40/20/10; rounding goes to the largest. */
export function sectionsFor(minutes: number, given?: Record<Section, number>) {
  const raw = SECTIONS.map((s) => Math.max(0, given?.[s] ?? 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  const shares = sum ? raw.map((r) => r / sum) : SPLIT;
  const out = Object.fromEntries(SECTIONS.map((s, i) => [s, Math.round(minutes * shares[i])])) as Record<Section, number>;
  const largest = SECTIONS.reduce((a, s) => (out[s] > out[a] ? s : a));
  out[largest] += minutes - Object.values(out).reduce((a, b) => a + b, 0);
  return out;
}

/** "0:122, 0.5:124" -> [[0, 122], [0.5, 124]] sorted by position; null when a point is malformed or outside 0–1. */
export function parseCurve(text: string): Curve | null {
  const points = text.split(/[\s,]+/).filter(Boolean).map((p) => p.split(":").map(Number));
  if (points.some((p) => p.length !== 2 || !p.every(Number.isFinite) || p[0] < 0 || p[0] > 1)) return null;
  return (points as Curve).sort((a, b) => a[0] - b[0]);
}

export const formatCurve = (c: Curve = []) => c.map(([x, y]) => `${x}:${y}`).join(", ");
