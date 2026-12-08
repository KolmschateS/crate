/** The genre-compass fingerprint: a track's or record's tags as one glyph. Pure maths; <Fingerprint> draws it. */

export type Kind = "family" | "style" | "other";
/** compass.json from `crate compass`: a frozen angle (degrees, 0 = top, clockwise) per tag. */
export type Compass = { angles: Record<string, number>; kind: Record<string, Kind> };
export type Mood = "dark" | "neutral" | "bright";
export type Glyph = {
  /** Tag counts (energy, mood, mix and use excluded); a track counts each of its tags once. */
  tags: Record<string, number>;
  tracks: number;
  bpm: number | null;
  energy: number | null;
  mood: Mood | null;
  intro: boolean;
  outro: boolean;
  opener: boolean;
  closer: boolean;
};

const MOODS: Mood[] = ["dark", "neutral", "bright"];
const LAYER_TAGS = new Set(["e1", "e2", "e3", "e4", "e5", ...MOODS, "tool", "track", "long intro", "long outro", "opener", "closer"]);
// A round body with a pointed lobe per family: measured on the real compass, every pair of pure families stays apart
// once centred (1 - overlap >= 0.33, techno vs house 0.40), where base 0.22 with wide lobes gave 0.12.
const BASE = 0.6;
const SAMPLES = 180;
/** Half the view box: the glyph is drawn in -VIEW..VIEW. */
export const VIEW = 1.5;
/** The shape's largest radius; the BPM tick, colour ring, bars and arrows sit in the edge around it. */
export const SHAPE = 0.85 * VIEW;

const number = (v: unknown) => {
  const n = Number(v);
  return v !== "" && v != null && Number.isFinite(n) && n > 0 ? n : null;
};

export function trackGlyph(tags: string[], bpm?: number | string | null): Glyph {
  const energy = tags.map((t) => /^e([1-5])$/.exec(t)).find(Boolean);
  return {
    tags: Object.fromEntries(tags.filter((t) => !LAYER_TAGS.has(t)).map((t) => [t, 1])),
    tracks: 1,
    bpm: number(bpm),
    energy: energy ? Number(energy[1]) : null,
    mood: MOODS.find((m) => tags.includes(m)) ?? null,
    intro: tags.includes("long intro"),
    outro: tags.includes("long outro"),
    opener: tags.includes("opener"),
    closer: tags.includes("closer"),
  };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A record: tag counts summed, energy the rounded mean, mood the majority, BPM the median of the known ones. */
export function recordGlyph(tracks: Glyph[]): Glyph {
  const tags: Record<string, number> = {};
  for (const g of tracks) for (const [t, n] of Object.entries(g.tags)) tags[t] = (tags[t] ?? 0) + n;
  const bpms = tracks.flatMap((g) => (g.bpm ? [g.bpm] : []));
  const energies = tracks.flatMap((g) => (g.energy ? [g.energy] : []));
  const votes = MOODS.map((m) => tracks.filter((g) => g.mood === m).length);
  const any = (k: "intro" | "outro" | "opener" | "closer") => tracks.some((g) => g[k]);
  return {
    tags,
    tracks: tracks.reduce((n, g) => n + g.tracks, 0),
    bpm: bpms.length ? median(bpms) : null,
    energy: energies.length ? Math.round(energies.reduce((a, b) => a + b) / energies.length) : null,
    mood: Math.max(...votes) > 0 ? MOODS[votes.indexOf(Math.max(...votes))] : null,
    intro: any("intro"), outro: any("outro"), opener: any("opener"), closer: any("closer"),
  };
}

/** r(θ) at 180 angles from the top, clockwise: base plus a pointed lobe per family and a narrower one per style, max SHAPE. */
export function radii(g: Glyph, compass: Compass): number[] {
  const lobes = Object.entries(g.tags).flatMap(([t, n]) => {
    const kind = compass.kind[t], deg = compass.angles[t];
    if (deg === undefined || (kind !== "family" && kind !== "style")) return [];
    const w = n / Math.max(1, g.tracks);
    return [kind === "family" ? { at: (deg * Math.PI) / 180, w, k: 16 } : { at: (deg * Math.PI) / 180, w: 0.55 * w, k: 30 }];
  });
  const r = Array.from({ length: SAMPLES }, (_, i) => {
    const th = (i / SAMPLES) * 2 * Math.PI;
    return BASE + lobes.reduce((s, l) => s + l.w * Math.exp(l.k * (Math.cos(th - l.at) - 1)), 0);
  });
  const max = Math.max(...r);
  return r.map((v) => (SHAPE * v) / max);
}

const f = (v: number) => String(+v.toFixed(3));

/** A closed Catmull-Rom curve through the radii (centre 0 0, y down), as SVG cubic Béziers. */
export function shapePath(r: number[]): string {
  const p = r.map((v, i) => {
    const th = (i / r.length) * 2 * Math.PI;
    return [v * Math.sin(th), -v * Math.cos(th)];
  });
  const at = (i: number) => p[(i + p.length) % p.length];
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < p.length; i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
  }
  return d + "Z";
}

/** Tick angle at the edge: 100 BPM = −135°, 150 BPM = +135°, clamped; 0° is the top. */
export const bpmAngle = (bpm: number) => Math.min(135, Math.max(-135, ((bpm - 125) / 50) * 270));

/** The BPM tick: a short radial line from 1.3 to 1.44 at bpmAngle, just outside the shape. */
export function bpmTick(bpm: number): [number, number][] {
  const a = (bpmAngle(bpm) * Math.PI) / 180;
  return [1.3, 1.44].map((r) => [r * Math.sin(a), -r * Math.cos(a)]);
}

/** Energy as grain density; three levels so it survives print. */
export const grainLevel = (energy: number | null) => (energy == null ? null : energy <= 2 ? "light" : energy === 3 ? "half" : "dense");

// Grain per level: grid spacing and dot size (× the base dot), far enough apart to read at 10 mm.
const GRAIN = { light: { gap: 0.46, k: 1 }, half: { gap: 0.3, k: 1.15 }, dense: { gap: 0.22, k: 1.4 } };

/** Grain as whole dots on a grid, only where they fit inside the shape (radii), so print keeps them as vector dots. */
export function grainDots(r: number[], level: "light" | "half" | "dense", base: number) {
  const dot = base * GRAIN[level].k, gap = Math.max(GRAIN[level].gap, dot * 2.5);
  const n = Math.floor(Math.max(...r) / gap), at: [number, number][] = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
    const x = i * gap, y = j * gap;
    const deg = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
    if (Math.hypot(x, y) + dot <= r[Math.round((deg / 360) * r.length) % r.length]) at.push([x, y]);
  }
  return { dot, at };
}

/** Outline width (view-box units) over the minimum line: neutral thin, bright and dark at least twice as thick. */
export const outlineWidth = (thin: boolean, min: number) => (thin ? Math.max(0.05, min) : Math.max(0.08, 2 * min));

/** Opener (bottom left, pointing in) or closer (bottom right, pointing out) arrow: tail, tip and the two head ends.
 * On screen it sits inside the round disc; in print, where there is no disc, further out. */
export function arrowPoints(kind: "opener" | "closer", print: boolean): [number, number][] {
  if (!print) {
    const x = kind === "opener" ? -0.12 : 0.32;
    return [[x - 0.3, 1.33], [x, 1.33], [x - 0.1, 1.24], [x - 0.1, 1.42]];
  }
  const y = 1.36, x = kind === "opener" ? -0.98 : 1.46;
  return [[x - 0.5, y], [x, y], [x - 0.16, y - 0.13], [x - 0.16, y + 0.13]];
}

/** Mood as inversion: dark is a black shape with white grain, neutral a thinner variant of bright. */
export const moodLayer = (mood: Mood | null) =>
  mood === "dark" ? { fill: "#000", grain: "#fff", thin: false } : { fill: "#fff", grain: "#000", thin: mood === "neutral" };

const byCount = (g: Glyph, compass: Compass, kind: Kind) =>
  Object.entries(g.tags).filter(([t]) => compass.kind[t] === kind).sort((a, b) => b[1] - a[1]);

/** Each family's share of the glyph's family tags, largest first (the colour ring). */
export function familyShares(g: Glyph, compass: Compass) {
  const fams = byCount(g, compass, "family");
  const total = fams.reduce((s, [, n]) => s + n, 0);
  return fams.map(([family, n]) => ({ family, share: n / total }));
}

/** "house × techno, groove, e4, dark, 124 BPM, opener": the glyph in words. */
export function describeGlyph(g: Glyph, compass: Compass) {
  const fams = byCount(g, compass, "family").map(([t]) => t).join(" × ");
  const styles = byCount(g, compass, "style").slice(0, 2).map(([t]) => t).join(", ");
  return [
    fams, styles, g.energy && `e${g.energy}`, g.mood, g.bpm && `${Math.round(g.bpm)} BPM`,
    g.intro && "long intro", g.outro && "long outro", g.opener && "opener", g.closer && "closer",
  ].filter(Boolean).join(", ");
}
