import type { RekordboxTrack } from "@/lib/types";

/** The Library workspace's Rekordbox playlist tree (GET /api/playlists) and the edits it sends (POST /api/playlists/ops). */
export type PlNode = {
  id: string; name: string; parentId: string; kind: "folder" | "list" | "smart"; seq: number | null;
  /** Rekordbox content ids in the list's order (a track can be in it more than once). */
  trackIds: string[];
  /** Built by Crate: edit a copy instead. */
  locked: boolean;
  /** Changed here, not written to Rekordbox yet. */
  pending: boolean;
  conflict?: string;
  /** A smart list's rules, when the engine provides them. */
  rules?: string;
};
/** A queued change that no longer applies (its playlist or track is gone): kept until dismissed. */
export type PlConflict = { id: string; label: string; reason: string };
export type PlDeleted = { opId: string; id: string; name: string; kind: PlNode["kind"]; path: string; lists: number };
export type PlView = {
  nodes: PlNode[]; tracks: Record<string, RekordboxTrack>; pending: number; conflicts: PlConflict[]; recentlyDeleted: PlDeleted[];
};
/** A queued change, oldest first. */
export type PlChange = { id: string; at: string; label: string; conflict?: string };
/** One row of a list: the track and which of its occurrences in that list (0-based). */
export type Entry = { trackId: string; occurrence: number };
export type Place = { parentId: string; index: number };
export type Op =
  | ({ type: "createFolder" | "createList"; tempId: string; name: string } & Place)
  | { type: "rename"; id: string; name: string }
  | ({ type: "moveNode"; id: string } & Place)
  | { type: "deleteNode"; id: string }
  | ({ type: "duplicate"; id: string; tempId: string } & Place)
  | { type: "addTracks"; listId: string; trackIds: string[]; index?: number }
  | { type: "moveTracks"; listId: string; entries: Entry[]; toIndex: number }
  | { type: "removeTracks"; listId: string; entries: Entry[] }
  | { type: "setOrder"; listId: string; trackIds: string[] };

export const ROOT = "root";
export const CRATES = "04 Crates";
export const tmpId = () => `tmp:${crypto.randomUUID()}`;

export const childrenOf = (nodes: PlNode[], parentId: string) =>
  nodes.filter((x) => x.parentId === parentId).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

/** The node and everything under it, in tree order. */
export function subtree(nodes: PlNode[], id: string): PlNode[] {
  const self = nodes.find((x) => x.id === id);
  return self ? [self, ...childrenOf(nodes, id).flatMap((c) => subtree(nodes, c.id))] : [];
}

/** All tracks of a folder's lists, in tree order, each once. */
export const folderTrackIds = (nodes: PlNode[], id: string) => [...new Set(subtree(nodes, id).flatMap((x) => x.trackIds))];

/** The entries of the rows at `positions` (sorted). */
export function entriesAt(trackIds: string[], positions: number[]): Entry[] {
  return [...positions].sort((a, b) => a - b).map((p) => ({ trackId: trackIds[p], occurrence: trackIds.slice(0, p).filter((t) => t === trackIds[p]).length }));
}

export const addOps = (listId: string, trackIds: string[], index: number): Op[] => [{ type: "addTracks", listId, trackIds, index }];

/** Rows at `positions` dropped in the gap before row `drop` of the same list; `toIndex` is where the first of them ends up. */
export function moveTrackOps(listId: string, trackIds: string[], positions: number[], drop: number): Op[] {
  const sorted = [...positions].sort((a, b) => a - b);
  const toIndex = drop - sorted.filter((p) => p < drop).length;
  const contiguous = sorted.every((p, i) => p === sorted[0] + i);
  if (contiguous && toIndex === sorted[0]) return [];
  return [{ type: "moveTracks", listId, entries: entriesAt(trackIds, sorted), toIndex }];
}

export const removeOps = (listId: string, trackIds: string[], positions: number[]): Op[] => [{ type: "removeTracks", listId, entries: entriesAt(trackIds, positions) }];

/** ⌥-drag from one list to another: one batch, so one undo. */
export const crossMoveOps = (fromId: string, fromTrackIds: string[], positions: number[], toId: string, index: number): Op[] => [
  ...addOps(toId, [...positions].sort((a, b) => a - b).map((p) => fromTrackIds[p]), index),
  ...removeOps(fromId, fromTrackIds, positions),
];

/** What is dragged: content ids in row order (`skipped`: rows not in Rekordbox); from a list also the list and the rows' positions. */
export type Dragged = { trackIds: string[]; skipped?: number; listId?: string; positions?: number[] };

/** Tracks dropped on list `targetId` before position `index` (undefined: the end, no reorder): add, ⌥-move or reorder. */
export function trackDropOps(nodes: PlNode[], targetId: string, d: Dragged, index: number | undefined, alt: boolean): Op[] {
  const from = nodes.find((x) => x.id === d.listId);
  const at = index ?? nodes.find((x) => x.id === targetId)?.trackIds.length ?? 0;
  if (from && d.positions) {
    if (d.listId === targetId) return index == null ? [] : moveTrackOps(targetId, from.trackIds, d.positions, index);
    if (alt) return crossMoveOps(from.id, from.trackIds, d.positions, targetId, at);
  }
  return addOps(targetId, d.trackIds, at);
}

/** Tracks of `ids` the list already has, with their first # (1-based). */
export const alreadyIn = (list: string[], ids: string[]) =>
  ids.filter((t) => list.includes(t)).map((trackId) => ({ trackId, position: list.indexOf(trackId) + 1 }));

export const renameOp = (id: string, name: string): Op => ({ type: "rename", id, name: name.trim() });

/** Where "+" creates: inside the selected folder, after the selected list, else at the end of the root. */
export function createPlace(nodes: PlNode[], selected: string | null): Place {
  const sel = nodes.find((x) => x.id === selected);
  if (sel?.kind === "folder") return { parentId: sel.id, index: childrenOf(nodes, sel.id).length };
  if (sel) return { parentId: sel.parentId, index: childrenOf(nodes, sel.parentId).indexOf(sel) + 1 };
  return { parentId: ROOT, index: childrenOf(nodes, ROOT).length };
}

export const createOp = (kind: "folder" | "list", tempId: string, name: string, place: Place): Op => ({
  type: kind === "folder" ? "createFolder" : "createList", tempId, name, ...place,
});

export function duplicateOp(nodes: PlNode[], id: string, tempId: string): Op {
  const node = nodes.find((x) => x.id === id)!;
  return { type: "duplicate", id, tempId, parentId: node.parentId, index: childrenOf(nodes, node.parentId).indexOf(node) + 1 };
}

/** "Make an editable copy": duplicate into 04 Crates (made at the end of the root if missing). */
export function copyToCratesOps(nodes: PlNode[], id: string, tmp: () => string = tmpId): Op[] {
  const crates = nodes.find((x) => x.kind === "folder" && x.parentId === ROOT && x.name === CRATES);
  if (crates) return [{ type: "duplicate", id, tempId: tmp(), parentId: crates.id, index: childrenOf(nodes, crates.id).length }];
  const folder = tmp();
  return [
    { type: "createFolder", tempId: folder, name: CRATES, parentId: ROOT, index: childrenOf(nodes, ROOT).length },
    { type: "duplicate", id, tempId: tmp(), parentId: folder, index: 0 },
  ];
}

export type Zone = "before" | "inside" | "after";
/** Which part of a tree row the pointer is over: folders take drops inside their middle half. */
export function dropZone(y: number, height: number, folder: boolean): Zone {
  if (!folder) return y < height / 2 ? "before" : "after";
  return y < height / 4 ? "before" : y > (height * 3) / 4 ? "after" : "inside";
}

/** The moveNode for dropping `dragId` on `targetId`; null if it would land in itself. Index among the siblings without itself. */
export function nodeDrop(nodes: PlNode[], dragId: string, targetId: string, zone: Zone): Op | null {
  if (subtree(nodes, dragId).some((x) => x.id === targetId)) return null;
  const target = nodes.find((x) => x.id === targetId)!;
  const parentId = zone === "inside" ? targetId : target.parentId;
  const siblings = childrenOf(nodes, parentId).filter((x) => x.id !== dragId);
  const index = zone === "inside" ? siblings.length : siblings.indexOf(target) + (zone === "after" ? 1 : 0);
  return { type: "moveNode", id: dragId, parentId, index };
}

/** The first locked or smart node the ops would change (a locked node can still be duplicated elsewhere). */
export function blockedBy(nodes: PlNode[], ops: Op[]): { node: PlNode; reason: "locked" | "smart" } | null {
  for (const op of ops) {
    const ids = "listId" in op ? [op.listId] : op.type === "moveNode" ? [op.id, op.parentId] : "parentId" in op ? [op.parentId] : [op.id];
    for (const id of ids) {
      const node = nodes.find((x) => x.id === id);
      if (node?.locked) return { node, reason: "locked" };
      if (node?.kind === "smart") return { node, reason: "smart" };
    }
  }
  return null;
}

/** "Add to…": the editable lists (path "a › b"), recently used first, then in tree order; `q` searches the path. */
export function addTargets(nodes: PlNode[], recent: string[], q: string) {
  const path = (n: PlNode): string => {
    const parent = nodes.find((x) => x.id === n.parentId);
    return parent ? `${path(parent)} › ${n.name}` : n.name;
  };
  const lists = subtree([{ id: ROOT } as PlNode, ...nodes], ROOT).filter((x) => x.kind === "list" && !x.locked);
  const rank = (n: PlNode) => (recent.includes(n.id) ? recent.indexOf(n.id) : recent.length);
  return lists
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i)
    .map(({ n }) => ({ id: n.id, path: path(n) }))
    .filter((t) => t.path.toLowerCase().includes(q.trim().toLowerCase()));
}
