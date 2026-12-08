import { CAMELOT, type Sort } from "@/lib/browse";
import { effectiveTags } from "@/lib/rekordbox";
import type { LibraryTrack } from "@/lib/types";

/** What a pane shows besides the collection. `id` is a playlist, folder, saved view or track id; `trackIds` carries a result (Spectrum, gig maker). */
export type PaneSource = { type: "playlist" | "folder" | "view" | "similar" | "spectrum" | "gig"; id: string; label?: string; trackIds?: string[] };
/** `set`: the pane shows its playlist or folder in Set view (sections, flow chart, transitions, next-track suggestions). */
export type Pane = { id: string; source: PaneSource; sort: Sort | null; cols: string[]; width: number; set?: boolean };
/** `v`: 2 once saved columns include the label disc (added on load to workspaces saved before it). */
export type Workspace = { v?: 2; panes: Pane[]; focus: string; collection: { cols: string[]; width: number } };

export const MAX_PANES = 3;
export const SOURCES: PaneSource["type"][] = ["playlist", "folder", "view", "similar", "spectrum", "gig"];
/** `disc`: the label disc glyph; `label`: the record label. */
export const COLUMNS = ["cover", "disc", "artist", "title", "tags", "bpm", "key", "energy", "rating", "time", "added", "label", "year", "format", "cutoff"];
export const DEFAULT_COLS = ["cover", "disc", "artist", "title", "tags", "bpm", "key", "added"];
export const STORE = "crate.workspace";

/** Column widths in px; artist, title, tags and label share the rest (at least FLEX px each). */
export const COL_PX: Record<string, number> = { "#": 36, cover: 36, disc: 36, bpm: 64, key: 60, energy: 52, rating: 68, time: 52, added: 96, year: 52, format: 80, cutoff: 64 };
export const FLEX = 96;
const DROP_FIRST = ["label", "format", "cutoff", "year", "tags", "added", "energy", "rating", "time", "disc", "key", "bpm", "cover"];

/** The chosen columns that fit `width` px, the least important dropped first; artist and title always stay. */
export function fitCols(chosen: string[], width: number, numbered: boolean): string[] {
  let cols = COLUMNS.filter((c) => chosen.includes(c) || c === "artist" || c === "title");
  const need = (cs: string[]) => [...cs, ...(numbered ? ["#"] : [])].reduce((s, c) => s + (COL_PX[c] ?? FLEX) + 12, 8 - 12);
  for (const c of DROP_FIRST) if (need(cols) > width) cols = cols.filter((x) => x !== c);
  return cols;
}

const cols = (c: unknown, old = false) => {
  if (!Array.isArray(c)) return DEFAULT_COLS;
  const kept = c.filter((x) => COLUMNS.includes(x));
  return old && !kept.includes("disc") ? kept.flatMap((x) => (x === "cover" ? ["cover", "disc"] : [x])) : kept;
};
const width = (w: unknown) => (typeof w === "number" && w > 0 && w < 100 ? w : 1);

/** The workspace saved in localStorage, without anything it does not know. */
export function loadWorkspace(raw: string | null): Workspace {
  let d: Partial<Workspace> & { panes?: Partial<Pane>[] };
  try {
    d = JSON.parse(raw ?? "null") ?? {};
  } catch {
    d = {};
  }
  const panes = (Array.isArray(d.panes) ? d.panes : [])
    .filter((p) => typeof p?.id === "string" && SOURCES.includes(p.source?.type as PaneSource["type"]) && typeof p.source?.id === "string")
    .slice(0, MAX_PANES)
    .map((p) => ({ id: p.id!, source: p.source!, sort: p.sort ?? null, cols: cols(p.cols, d.v !== 2), width: width(p.width), ...(p.set === true ? { set: true } : {}) }));
  return {
    v: 2,
    panes,
    focus: panes.some((p) => p.id === d.focus) ? d.focus! : "collection",
    collection: { cols: cols(d.collection?.cols, d.v !== 2), width: width(d.collection?.width) },
  };
}

/** Opens `source` in the focused pane, or a new one (⌘, or from the collection); with three panes the last is replaced. */
export function openIn(ws: Workspace, source: PaneSource, newPane: boolean, id: () => string = () => crypto.randomUUID()): Workspace {
  const focused = ws.panes.find((p) => p.id === ws.focus);
  if (focused && !newPane) return { ...ws, panes: ws.panes.map((p) => (p === focused ? { ...p, source, sort: null } : p)) };
  const pane: Pane = { id: id(), source, sort: null, cols: focused?.cols ?? DEFAULT_COLS, width: 1 };
  const panes = ws.panes.length < MAX_PANES ? [...ws.panes, pane] : [...ws.panes.slice(0, -1), pane];
  return { ...ws, panes, focus: pane.id };
}

/** A pane's title: its node or view `name`, a result's label, else "Loading…" while playlists load and "Gone" after. */
export function paneTitle(source: PaneSource, name: string | undefined, loading: boolean): string {
  if (name) return name;
  if (source.type === "similar") return `Similar to ${source.label ?? "track"}`;
  if (source.type === "spectrum") return "Spectrum selection";
  if (source.type === "gig") return `Gig: ${source.label ?? source.id}`;
  return loading ? "Loading…" : "Gone";
}

export const closePane = (ws: Workspace, id: string): Workspace => ({
  ...ws, panes: ws.panes.filter((p) => p.id !== id), focus: ws.focus === id ? "collection" : ws.focus,
});

/** Row selection by position (a playlist can hold a track twice); `anchor` is where ⇧-ranges start. */
export type Selection = { rows: number[]; anchor: number | null };
export const noSelection: Selection = { rows: [], anchor: null };

export function clickSelect(sel: Selection, i: number, mods: { shift?: boolean; meta?: boolean }): Selection {
  if (mods.shift && sel.anchor != null) {
    const [a, b] = [Math.min(sel.anchor, i), Math.max(sel.anchor, i)];
    return { rows: Array.from({ length: b - a + 1 }, (_, k) => a + k), anchor: sel.anchor };
  }
  if (mods.meta) {
    const rows = sel.rows.includes(i) ? sel.rows.filter((r) => r !== i) : [...sel.rows, i].sort((a, b) => a - b);
    return { rows, anchor: i };
  }
  return { rows: [i], anchor: i };
}

/** ↑/↓: one row from the anchor, within the list. */
export function stepSelect(sel: Selection, by: 1 | -1, count: number): Selection {
  if (!count) return noSelection;
  const i = sel.anchor == null ? 0 : Math.min(count - 1, Math.max(0, sel.anchor + by));
  return { rows: [i], anchor: i };
}

/** The gap (0…count) nearest to `y` pixels from the top of the rows. */
export const dropIndex = (y: number, row: number, count: number) => Math.min(count, Math.max(0, Math.round(y / row)));

export type KeyAction = "add" | "remove" | "play" | "up" | "down" | "preview" | "open" | "undo" | "redo";
type Keys = { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean };
export function keyAction(e: Keys, playlist: boolean): KeyAction | null {
  const k = e.key.toLowerCase();
  if (e.metaKey || e.ctrlKey) return k === "z" ? (e.shiftKey ? "redo" : "undo") : null;
  if (e.altKey) return null;
  if (k === "delete" || k === "backspace") return playlist ? "remove" : null;
  return ({ a: "add", " ": "play", arrowup: "up", arrowdown: "down", p: "preview", enter: "open" } as Record<string, KeyAction>)[k] ?? null;
}

const blank = (v: unknown) => v === null || v === undefined || v === "";

/** A pane's view-only sort (null keeps the list's own order); empty values last, like the collection. */
export function sortRows<T extends LibraryTrack>(rows: T[], sort: Sort | null, energy: string[]): T[] {
  if (!sort) return rows;
  const value: (t: T) => unknown = {
    key: (t: T) => { const i = CAMELOT.indexOf(t.camelot ?? ""); return i < 0 ? null : i; },
    time: (t: T) => t.duration,
    rating: (t: T) => t.pending?.rating ?? t.rating,
    energy: (t: T) => { const i = energy.findIndex((e) => effectiveTags(t.myTags ?? [], t.pending).includes(e)); return i < 0 ? null : i; },
    cutoff: (t: T) => t.cutoffKhz,
  }[sort.key] ?? ((t: T) => t[sort.key as keyof T]);
  const dir = sort.dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (blank(x) || blank(y)) return Number(blank(x)) - Number(blank(y));
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: "base", numeric: true });
    return c * dir;
  });
}
