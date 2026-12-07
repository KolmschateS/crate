import type { GigConstraints } from "@/lib/gig";
import { camelot } from "@/lib/labels";

/** Mirrors crate/sets.py: a set is played section by section, in this order. */
export const SECTIONS = ["opener", "start", "middle", "end", "close"] as const;
export type Section = (typeof SECTIONS)[number];
/** `locked`, `why` and `alts` come from the gig planner (crate/gig.py): a locked track stays put on Regenerate. */
export type SetTrack = { id: string; section: Section; note: string; locked?: boolean; why?: string; alts?: { id: string; why: string }[] };
/** .crate/sets.json `sets.<id>`. */
export type GigSet = { name: string; date: string; description: string; constraints?: GigConstraints; createdAt: string; updatedAt: string; tracks: SetTrack[] };
/** What a set row shows of its library track. */
export type SetInfo = {
  artist: string | null; title: string | null; bpm: number | null; key: string | null; energy: number | null; family: string | null; duration: number | null;
  inRekordbox: boolean;
};
export type SetsPage = { sets: Record<string, GigSet>; tracks: Record<string, SetInfo>; families: Record<string, { color: string; symbol: string }> };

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

/** `ids` after the set's tracks, in the last track's section (opener for an empty set); a track already in it once. */
export function appendTracks(tracks: SetTrack[], ids: string[]) {
  const section = tracks.at(-1)?.section ?? "opener";
  const have = new Set(tracks.map((t) => t.id));
  return [...tracks, ...[...new Set(ids)].filter((id) => !have.has(id)).map((id) => ({ id, section, note: "" }))];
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
