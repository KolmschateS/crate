import type { GigConstraints } from "@/lib/gig";
import { camelot } from "@/lib/labels";

/** Mirrors crate/sets.py: a set is played section by section, in this order. */
export const SECTIONS = ["opener", "start", "middle", "end", "close"] as const;
export type Section = (typeof SECTIONS)[number];
/** `locked`, `why` and `alts` come from the gig planner (crate/gig.py): a locked track stays put on Regenerate. */
export type SetTrack = { id: string; section: Section; note: string; locked?: boolean; why?: string; alts?: { id: string; why: string }[] };
/** .crate/sets.json `sets.<id>`; `excluded`: tracks swapped out, which Regenerate leaves out. */
export type GigSet = { name: string; date: string; description: string; constraints?: GigConstraints; createdAt: string; updatedAt: string; tracks: SetTrack[]; excluded?: string[] };
/** What a set row shows of its library track. */
export type SetInfo = {
  artist: string | null; title: string | null; bpm: number | null; key: string | null; energy: number | null; family: string | null; tags: string[]; duration: number | null;
  inRekordbox: boolean;
};
/** `exported`: ids of the sets written to Rekordbox (02 Gigs), which every later write replaces. */
export type SetsPage = { sets: Record<string, GigSet>; tracks: Record<string, SetInfo>; families: Record<string, { color: string; symbol: string }>; exported: string[] };

/** Tracks grouped by section in SECTIONS order, set order within a section. */
const ordered = (tracks: SetTrack[]) =>
  tracks.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || i - j).map(([t]) => t);

/** Moves track `from` into `section`: before row `before` (an index into `tracks`), or to the end of the section. */
export function moveTrack(tracks: SetTrack[], from: number, section: Section, before?: number) {
  const rest = tracks.filter((_, i) => i !== from);
  const at = before === undefined ? rest.length : before > from ? before - 1 : before;
  rest.splice(at, 0, { ...tracks[from], section });
  return ordered(rest);
}

/** Adds `ids` (a track already in the set once): right after row `after` in its section, else at the end of `section`
 * (default the last track's, opener for an empty set). */
export function appendTracks(tracks: SetTrack[], ids: string[], section?: Section, after?: number) {
  const sec = after !== undefined ? tracks[after].section : (section ?? tracks.at(-1)?.section ?? "opener");
  const have = new Set(tracks.map((t) => t.id));
  const add = [...new Set(ids)].filter((id) => !have.has(id)).map((id) => ({ id, section: sec, note: "" }));
  const at = after !== undefined ? after + 1 : tracks.length;
  return ordered([...tracks.slice(0, at), ...add, ...tracks.slice(at)]);
}

/** Arrow-key move of row `i` one step (`dir` -1 up, 1 down): past its neighbour in the section, else into the next section
 * (empty ones too) at its near edge. `at`: the row's new index; null at the very top or bottom. */
export function nudge(tracks: SetTrack[], i: number, dir: -1 | 1) {
  const t = tracks[i];
  if (tracks[i + dir]?.section === t.section) {
    const out = [...tracks];
    [out[i], out[i + dir]] = [out[i + dir], out[i]];
    return { tracks: out, at: i + dir };
  }
  const to = SECTIONS[SECTIONS.indexOf(t.section) + dir];
  return to ? { tracks: tracks.map((x, j) => (j === i ? { ...x, section: to } : x)), at: i } : null;
}

/** Same key, one step on the Camelot wheel or the relative major/minor (crate/audio.py compatible); null when unknown. */
export function keysMix(a: string | null, b: string | null) {
  const [x, y] = [camelot(a ?? ""), camelot(b ?? "")];
  if (!x || !y) return null;
  const [na, nb] = [parseInt(x), parseInt(y)];
  return na === nb || (x.at(-1) === y.at(-1) && [1, 11].includes((((na - nb) % 12) + 12) % 12));
}

/** The hint between two rows: BPM jump in % (one decimal), key compatibility and energy step. */
export const transition = (a: SetInfo, b: SetInfo) => ({
  bpm: a.bpm && b.bpm ? Math.round(((b.bpm - a.bpm) / a.bpm) * 1000) / 10 : null,
  key: keysMix(a.key, b.key),
  energy: a.energy != null && b.energy != null ? b.energy - a.energy : null,
});

/** The hint under a row, as labelled parts: "BPM +6.3%", "key ✓ compatible", "energy +1"; `warn` past 6 % or on a clash. */
export function hintParts(a: SetInfo, b: SetInfo) {
  const h = transition(a, b);
  const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
  return [
    ...(h.bpm != null ? [{ label: `BPM ${signed(h.bpm)}%`, warn: Math.abs(h.bpm) > 6, title: "BPM change to the next track; past 6 % is hard to beatmatch" }] : []),
    ...(h.key != null ? [{ label: h.key ? "key ✓ compatible" : "key ✗ clash", warn: !h.key, title: "Camelot: same key, one step on the wheel or relative major/minor mixes" }] : []),
    ...(h.energy ? [{ label: `energy ${signed(h.energy)}`, warn: false, title: "Energy step (e1–e5 tags)" }] : []),
  ];
}

/** The set's style for next-track suggestions: the constraints' families, avoided styles and vocals; without families
 * there, the families that cover most of its tracks. */
export function setStyle(set: GigSet, infos: Record<string, SetInfo | undefined>) {
  const c = set.constraints;
  const avoid = [...(c?.styles.avoid ?? []), ...(c?.avoidVocals ? ["vocal"] : [])];
  if (c && Object.keys(c.families).length) return { families: Object.keys(c.families), avoid };
  const counts = new Map<string, number>();
  for (const t of set.tracks) {
    const f = infos[t.id]?.family;
    if (f) counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const families: string[] = [];
  let covered = 0;
  for (const [f, n] of [...counts].sort((a, b) => b[1] - a[1])) {
    if (covered * 2 > total) break;
    families.push(f);
    covered += n;
  }
  return { families, avoid };
}

/** A suggestion fits when its family is one of the set's (untagged tracks pass: the sound match decides) and it has no
 * avoided tag. */
export const fitsStyle = (t: SetInfo | undefined, s: { families: string[]; avoid: string[] }) =>
  !!t && (!s.families.length || !t.family || s.families.includes(t.family)) && !s.avoid.some((x) => t.tags.includes(x));

/** The flow chart: BPM (over the set's range) and energy (e1–e5) on 0–1 per track, and whether its key mixes with the
 * previous one. */
export function flowData(infos: (SetInfo | undefined)[]) {
  const bpms = infos.flatMap((t) => (t?.bpm ? [t.bpm] : []));
  const bpm: [number, number] = bpms.length ? [Math.min(...bpms), Math.max(...bpms)] : [0, 0];
  const points = infos.map((t, i) => ({
    bpm: t?.bpm ? (t.bpm - bpm[0]) / Math.max(1, bpm[1] - bpm[0]) : null,
    energy: t?.energy != null ? (t.energy - 1) / 4 : null,
    keyOk: i && t && infos[i - 1] ? keysMix(infos[i - 1]!.key, t.key) : null,
  }));
  return { bpm, points };
}

/** "1:05:10" or "4:59" for the set's tracks together. */
export function totalTime(infos: (SetInfo | undefined)[]) {
  const s = Math.round(infos.reduce((n, t) => n + (t?.duration ?? 0), 0));
  const mm = `${Math.floor((s % 3600) / 60)}`, ss = `${s % 60}`.padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

/** Suggestions for the next track, nearest first to the energy the set heads for: the last track's energy plus the
 * direction of the last step (clamped to e1–e5). Unknown energy goes last; ties keep the engine's order. */
export function rankNext<T extends { id: string }>(results: T[], infos: Record<string, SetInfo | undefined>, set: (SetInfo | undefined)[], inSet: string[]) {
  const [prev, last] = [set.at(-2)?.energy, set.at(-1)?.energy];
  const target = last == null ? null : Math.min(5, Math.max(1, last + Math.sign(prev == null ? 0 : last - prev)));
  const off = (id: string) => {
    const e = infos[id]?.energy;
    return e == null || target == null ? 9 : Math.abs(e - target);
  };
  return results.filter((r) => !inSet.includes(r.id)).map((r, i) => [r, i] as const).sort(([a, i], [b, j]) => off(a.id) - off(b.id) || i - j).map(([r]) => r);
}
