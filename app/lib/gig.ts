import { childrenOf, entriesAt, ROOT, tmpId, type Op, type PlNode } from "@/lib/playlists";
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
/** A planned track (`crate gig-build` rows): library id, Rekordbox content id (null: not in Rekordbox yet) and why. */
export type GigPick = { id: string; rbId: string | null; why: string; artist?: string; title?: string };
export type GigRow = GigPick & { section: Section; alts: GigPick[]; locked?: boolean };
/** A gig folder's sidecar entry in gigs.json: `locked` Rekordbox ids stay on Regenerate, `excluded` library ids are
 * left out, `picks` the planner's why and alternatives per Rekordbox id. */
export type GigMeta = {
  constraints?: GigConstraints; description?: string; locked?: string[]; excluded?: string[]; picks?: Record<string, { why: string; alts: GigPick[] }>;
};
export const GIGS = "02 Gigs";

/** The ops that make a planned gig: `02 Gigs/<date> <name>` (02 Gigs too when missing) with a list per non-empty section;
 * `skipped`: the rows Rekordbox does not have yet. */
export function gigOps(nodes: PlNode[], gig: { name: string; date: string }, rows: GigRow[], folderId: string, tmp: () => string = tmpId) {
  const ops: Op[] = [];
  let top = childrenOf(nodes, ROOT).find((n) => n.kind === "folder" && n.name === GIGS)?.id;
  if (!top) {
    top = tmp();
    ops.push({ type: "createFolder", tempId: top, name: GIGS, parentId: ROOT, index: childrenOf(nodes, ROOT).length });
  }
  ops.push({ type: "createFolder", tempId: folderId, name: `${gig.date} ${gig.name}`.slice(0, 128), parentId: top, index: childrenOf(nodes, top).length });
  let k = 0;
  for (const section of SECTIONS) {
    const ids = rows.flatMap((r) => (r.section === section && r.rbId ? [r.rbId] : []));
    if (!ids.length) continue;
    const listId = tmp();
    ops.push({ type: "createList", tempId: listId, name: section, parentId: folderId, index: k++ }, { type: "addTracks", listId, trackIds: ids, index: 0 });
  }
  return { ops, skipped: rows.filter((r) => !r.rbId) };
}

/** Regenerate: every list of the folder gets its section's new tracks (lists named after no section get none); a locked
 * track that stays in its list keeps its place, everything else is removed and the new tracks added around it. A section
 * without a list gets one after the sections before it. */
export function regenOps(nodes: PlNode[], folderId: string, rows: GigRow[], locked: string[], tmp: () => string = tmpId): Op[] {
  const lists = childrenOf(nodes, folderId).filter((n) => n.kind === "list");
  const want = (name: string) => rows.flatMap((r) => (r.section === name && r.rbId ? [r.rbId] : []));
  const ops: Op[] = [];
  for (const list of lists) {
    const desired = want(list.name);
    const keep: number[] = [], kept = new Set<number>(); // positions in the list, matched indices in desired
    let last = -1;
    list.trackIds.forEach((t, p) => {
      const j = locked.includes(t) ? desired.indexOf(t, last + 1) : -1;
      if (j < 0) return;
      keep.push(p);
      kept.add(j);
      last = j;
    });
    const gone = list.trackIds.map((_, p) => p).filter((p) => !keep.includes(p));
    if (gone.length) ops.push({ type: "removeTracks", listId: list.id, entries: entriesAt(list.trackIds, gone) });
    let at = 0, run: string[] = [];
    const flush = () => {
      if (run.length) ops.push({ type: "addTracks", listId: list.id, trackIds: run, index: at });
      at += run.length;
      run = [];
    };
    desired.forEach((t, j) => {
      if (!kept.has(j)) return void run.push(t);
      flush();
      at++;
    });
    flush();
  }
  for (const section of SECTIONS) {
    const ids = want(section);
    if (!ids.length || lists.some((l) => l.name === section)) continue;
    const before = lists.findLastIndex((l) => SECTIONS.includes(l.name as Section) && SECTIONS.indexOf(l.name as Section) < SECTIONS.indexOf(section));
    const listId = tmp();
    ops.push({ type: "createList", tempId: listId, name: section, parentId: folderId, index: before + 1 }, { type: "addTracks", listId, trackIds: ids, index: 0 });
    lists.splice(before + 1, 0, { id: listId, name: section } as PlNode);
  }
  return ops;
}

/** Row `pos` of `list` replaced by track `rbId`, in the same place. */
export const swapOps = (list: PlNode, pos: number, rbId: string): Op[] => [
  { type: "removeTracks", listId: list.id, entries: entriesAt(list.trackIds, [pos]) },
  { type: "addTracks", listId: list.id, trackIds: [rbId], index: pos },
];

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
