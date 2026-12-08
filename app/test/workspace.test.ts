import { describe, expect, it } from "vitest";
import {
  clickSelect, DEFAULT_COLS, dropIndex, fitCols, keyAction, loadWorkspace, MAX_PANES, openIn, closePane, paneTitle, sortRows, stepSelect, type Workspace,
} from "@/lib/workspace";
import type { LibraryTrack } from "@/lib/types";

const none = { rows: [], anchor: null };
const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
  ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

describe("selection", () => {
  it("selects one row on click", () => {
    expect(clickSelect({ rows: [1, 4], anchor: 4 }, 2, {})).toEqual({ rows: [2], anchor: 2 });
  });
  it("toggles a row with ⌘ and keeps the others", () => {
    expect(clickSelect({ rows: [1, 4], anchor: 4 }, 2, { meta: true })).toEqual({ rows: [1, 2, 4], anchor: 2 });
    expect(clickSelect({ rows: [1, 2, 4], anchor: 2 }, 4, { meta: true })).toEqual({ rows: [1, 2], anchor: 4 });
  });
  it("selects the range from the anchor with ⇧, either way", () => {
    expect(clickSelect({ rows: [3], anchor: 3 }, 6, { shift: true })).toEqual({ rows: [3, 4, 5, 6], anchor: 3 });
    expect(clickSelect({ rows: [3], anchor: 3 }, 1, { shift: true })).toEqual({ rows: [1, 2, 3], anchor: 3 });
    expect(clickSelect(none, 2, { shift: true })).toEqual({ rows: [2], anchor: 2 });
  });
  it("moves a single selection with ↑/↓, clamped", () => {
    expect(stepSelect({ rows: [2, 5], anchor: 5 }, 1, 10)).toEqual({ rows: [6], anchor: 6 });
    expect(stepSelect({ rows: [9], anchor: 9 }, 1, 10)).toEqual({ rows: [9], anchor: 9 });
    expect(stepSelect({ rows: [0], anchor: 0 }, -1, 10)).toEqual({ rows: [0], anchor: 0 });
    expect(stepSelect(none, 1, 10)).toEqual({ rows: [0], anchor: 0 });
    expect(stepSelect(none, 1, 0)).toEqual(none);
  });
});

describe("drop index", () => {
  it("is the gap nearest the pointer, clamped to the list", () => {
    expect(dropIndex(0, 44, 5)).toBe(0);
    expect(dropIndex(21, 44, 5)).toBe(0);
    expect(dropIndex(23, 44, 5)).toBe(1);
    expect(dropIndex(100, 44, 5)).toBe(2);
    expect(dropIndex(1000, 44, 5)).toBe(5);
    expect(dropIndex(-10, 44, 5)).toBe(0);
  });
});

describe("keyboard", () => {
  it("maps the workspace keys", () => {
    expect(keyAction(key("a"), false)).toBe("add");
    expect(keyAction(key("A", { shiftKey: true }), false)).toBe("add");
    expect(keyAction(key(" "), false)).toBe("play");
    expect(keyAction(key("ArrowUp"), false)).toBe("up");
    expect(keyAction(key("ArrowDown"), false)).toBe("down");
    expect(keyAction(key("p"), false)).toBe("preview");
    expect(keyAction(key("Enter"), false)).toBe("open");
    expect(keyAction(key("z", { metaKey: true }), false)).toBe("undo");
    expect(keyAction(key("z", { ctrlKey: true }), false)).toBe("undo");
    expect(keyAction(key("z", { metaKey: true, shiftKey: true }), false)).toBe("redo");
    expect(keyAction(key("Z", { metaKey: true, shiftKey: true }), false)).toBe("redo");
  });
  it("removes with Delete or Backspace only in a playlist pane", () => {
    expect(keyAction(key("Delete"), true)).toBe("remove");
    expect(keyAction(key("Backspace"), true)).toBe("remove");
    expect(keyAction(key("Backspace"), false)).toBeNull();
  });
  it("leaves other keys and modified letters alone", () => {
    expect(keyAction(key("a", { metaKey: true }), false)).toBeNull();
    expect(keyAction(key("x"), false)).toBeNull();
  });
});

describe("pane state", () => {
  const ws: Workspace = loadWorkspace(null);
  it("starts with the collection pane only", () => {
    expect(ws).toEqual({ v: 2, panes: [], focus: "collection", collection: { cols: DEFAULT_COLS, width: 1 } });
  });
  it("opens in a new pane from the collection, then replaces the focused pane", () => {
    const one = openIn(ws, { type: "playlist", id: "p1" }, false, () => "a");
    expect(one.panes.map((p) => p.source)).toEqual([{ type: "playlist", id: "p1" }]);
    expect(one.focus).toBe("a");
    const two = openIn(one, { type: "folder", id: "f1" }, false, () => "b");
    expect(two.panes.map((p) => [p.id, p.source.id])).toEqual([["a", "f1"]]);
    expect(two.panes[0].sort).toBeNull();
  });
  it("⌘ opens a new pane, up to three, then replaces the last", () => {
    let i = 0;
    let w = ws;
    for (const id of ["p1", "p2", "p3", "p4"]) w = openIn(w, { type: "playlist", id }, true, () => `n${++i}`);
    expect(w.panes).toHaveLength(MAX_PANES);
    expect(w.panes.map((p) => p.source.id)).toEqual(["p1", "p2", "p4"]);
    expect(w.focus).toBe("n4");
  });
  it("closes a pane and gives the focus back to the collection", () => {
    const w = openIn(ws, { type: "playlist", id: "p1" }, true, () => "a");
    expect(closePane(w, "a")).toEqual(ws);
  });
  it("survives a round trip through localStorage and drops what it does not know", () => {
    const w = openIn(ws, { type: "similar", id: "l1", label: "Glue" }, true, () => "a");
    expect(loadWorkspace(JSON.stringify(w))).toEqual(w);
    const junk = JSON.stringify({
      panes: [{ id: "a", source: { type: "nope", id: "x" } }, { id: "b", source: { type: "playlist", id: "p" }, cols: ["artist", "bogus"], width: -3 }],
      focus: "gone", collection: { cols: "x" },
    });
    expect(loadWorkspace(junk)).toEqual({
      v: 2, panes: [{ id: "b", source: { type: "playlist", id: "p" }, sort: null, cols: ["artist"], width: 1 }], focus: "collection", collection: { cols: DEFAULT_COLS, width: 1 },
    });
    expect(loadWorkspace("{not json")).toEqual(ws);
  });
  it("adds the label disc after the cover once, for workspaces saved before it", () => {
    const old = JSON.stringify({ panes: [{ id: "b", source: { type: "playlist", id: "p" }, cols: ["cover", "artist"] }], collection: { cols: ["cover", "title"] } });
    const w = loadWorkspace(old);
    expect(w.collection.cols).toEqual(["cover", "disc", "title"]);
    expect(w.panes[0].cols).toEqual(["cover", "disc", "artist"]);
    const off = { ...w, collection: { ...w.collection, cols: ["cover", "title"] } };
    expect(loadWorkspace(JSON.stringify(off)).collection.cols).toEqual(["cover", "title"]);
  });
  it("remembers a pane's set view, and opening something else in it keeps the choice", () => {
    const w = openIn(ws, { type: "folder", id: "f1" }, true, () => "a");
    const on = { ...w, panes: [{ ...w.panes[0], set: true }] };
    expect(loadWorkspace(JSON.stringify(on)).panes[0].set).toBe(true);
    expect(loadWorkspace(JSON.stringify({ ...on, panes: [{ ...on.panes[0], set: "yes" }] })).panes[0].set).toBeUndefined();
    expect(openIn(on, { type: "folder", id: "f2" }, false).panes[0].set).toBe(true);
  });
});

describe("columns that fit", () => {
  it("keeps every chosen column when the pane is wide, in column order", () => {
    expect(fitCols(["added", "artist", "title", "bpm"], 1200, false)).toEqual(["artist", "title", "bpm", "added"]);
  });
  it("shows the label disc by default, right after the cover", () => {
    expect(fitCols(DEFAULT_COLS, 1200, false).slice(0, 3)).toEqual(["cover", "disc", "artist"]);
  });
  it("drops the least important columns first in a narrow pane, never artist and title", () => {
    expect(fitCols(DEFAULT_COLS, 390, true)).toEqual(["cover", "artist", "title", "bpm"]);
    expect(fitCols(DEFAULT_COLS, 100, false)).toEqual(["artist", "title"]);
  });
});

describe("view-only sort", () => {
  const rows = [
    { id: "1", artist: "b", bpm: 130, key: "1m", camelot: "8A", duration: 300 },
    { id: "2", artist: "A", bpm: null, key: "1B", camelot: "1B", duration: 200 },
    { id: "3", artist: "c", bpm: 120, key: "Abm", camelot: "1A", duration: 400 },
  ] as LibraryTrack[];
  it("sorts by a column, empty values last", () => {
    expect(sortRows(rows, { key: "artist", dir: "asc" }, []).map((r) => r.id)).toEqual(["2", "1", "3"]);
    expect(sortRows(rows, { key: "bpm", dir: "desc" }, []).map((r) => r.id)).toEqual(["1", "3", "2"]);
    expect(sortRows(rows, { key: "key", dir: "asc" }, []).map((r) => r.id)).toEqual(["3", "2", "1"]);
    expect(sortRows(rows, { key: "time", dir: "asc" }, []).map((r) => r.id)).toEqual(["2", "1", "3"]);
  });
  it("keeps the manual order without a sort", () => {
    expect(sortRows(rows, null, [])).toBe(rows);
  });
});

describe("paneTitle", () => {
  const folder = { type: "folder" as const, id: "f1" };
  it("shows the node name", () => {
    expect(paneTitle(folder, "Friday", false)).toBe("Friday");
  });
  it("shows Loading… while playlists load", () => {
    expect(paneTitle(folder, undefined, true)).toBe("Loading…");
    expect(paneTitle({ type: "playlist", id: "p1" }, undefined, true)).toBe("Loading…");
  });
  it("shows Gone for a node missing after load", () => {
    expect(paneTitle(folder, undefined, false)).toBe("Gone");
  });
  it("names results that have no node", () => {
    expect(paneTitle({ type: "similar", id: "t", label: "Roza" }, undefined, true)).toBe("Similar to Roza");
    expect(paneTitle({ type: "spectrum", id: "s" }, undefined, false)).toBe("Spectrum selection");
    expect(paneTitle({ type: "gig", id: "g" }, undefined, false)).toBe("Gig: g");
  });
});
