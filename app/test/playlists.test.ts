import { describe, expect, it } from "vitest";
import {
  addOps, addTargets, alreadyIn, blockedBy, childrenOf, copyToCratesOps, createOp, createPlace, crossMoveOps, dropZone, duplicateOp, entriesAt,
  folderTrackIds, moveTrackOps, nodeDrop, removeOps, renameOp, trackDropOps, type PlNode,
} from "@/lib/playlists";

const n = (id: string, parentId: string, seq: number, over: Partial<PlNode> = {}): PlNode => ({
  id, name: id, parentId, kind: "list", seq, trackIds: [], locked: false, pending: false, ...over,
});
// root: 00 Inbox (list), 02 Gigs (folder: spatkauf (folder: set), warmup), 04 Crates (locked folder: built), smart
const nodes: PlNode[] = [
  n("inbox", "root", 1, { trackIds: ["a", "b"] }),
  n("gigs", "root", 2, { kind: "folder" }),
  n("spatkauf", "gigs", 1, { kind: "folder" }),
  n("set", "spatkauf", 1, { trackIds: ["a", "c", "a", "d"] }),
  n("warmup", "gigs", 2, { trackIds: ["d", "e"] }),
  n("crates", "root", 3, { kind: "folder", name: "04 Crates" }),
  n("built", "crates", 1, { locked: true, trackIds: ["x"] }),
  n("smart", "root", 4, { kind: "smart" }),
];

describe("tree", () => {
  it("lists a node's children in seq order", () => {
    expect(childrenOf(nodes, "root").map((x) => x.id)).toEqual(["inbox", "gigs", "crates", "smart"]);
  });
  it("collects a folder's tracks from its lists in tree order, once each", () => {
    expect(folderTrackIds(nodes, "gigs")).toEqual(["a", "c", "d", "e"]);
  });
});

describe("track ops", () => {
  it("counts each row's occurrence of its track id", () => {
    expect(entriesAt(["a", "c", "a", "d"], [2, 1])).toEqual([{ trackId: "c", occurrence: 0 }, { trackId: "a", occurrence: 1 }]);
  });
  it("adds tracks at an index (the engine needs one, also for the end)", () => {
    expect(addOps("set", ["e"], 1)).toEqual([{ type: "addTracks", listId: "set", trackIds: ["e"], index: 1 }]);
    expect(addOps("set", ["e"], 4)).toEqual([{ type: "addTracks", listId: "set", trackIds: ["e"], index: 4 }]);
  });
  it("reorders to the index the first moved row ends up at", () => {
    // rows 0 and 1 (a, c) dropped in the gap before row 4 (end): they end at 2.
    expect(moveTrackOps("set", ["a", "c", "a", "d"], [0, 1], 4)).toEqual([
      { type: "moveTracks", listId: "set", entries: [{ trackId: "a", occurrence: 0 }, { trackId: "c", occurrence: 0 }], toIndex: 2 },
    ]);
    expect(moveTrackOps("set", ["a", "c", "a", "d"], [3], 0)).toEqual([
      { type: "moveTracks", listId: "set", entries: [{ trackId: "d", occurrence: 0 }], toIndex: 0 },
    ]);
  });
  it("skips a reorder that changes nothing", () => {
    expect(moveTrackOps("set", ["a", "c", "a", "d"], [1], 1)).toEqual([]);
    expect(moveTrackOps("set", ["a", "c", "a", "d"], [1], 2)).toEqual([]);
    expect(moveTrackOps("set", ["a", "c", "a", "d"], [1, 2], 3)).toEqual([]);
  });
  it("moves between lists as add then remove in one batch (⌥)", () => {
    expect(crossMoveOps("set", ["a", "c", "a", "d"], [2], "warmup", 0)).toEqual([
      { type: "addTracks", listId: "warmup", trackIds: ["a"], index: 0 },
      { type: "removeTracks", listId: "set", entries: [{ trackId: "a", occurrence: 1 }] },
    ]);
  });
  it("removes the selected rows", () => {
    expect(removeOps("set", ["a", "c", "a", "d"], [0, 2])).toEqual([
      { type: "removeTracks", listId: "set", entries: [{ trackId: "a", occurrence: 0 }, { trackId: "a", occurrence: 1 }] },
    ]);
  });
  it("finds tracks already in the list with their # position", () => {
    expect(alreadyIn(["a", "c", "a", "d"], ["d", "z", "a"])).toEqual([{ trackId: "d", position: 4 }, { trackId: "a", position: 1 }]);
  });
});

describe("dropping tracks", () => {
  const fromSet = { listId: "set", positions: [1, 2], trackIds: ["c", "a"] };
  const fromCollection = { trackIds: ["e", "b"] };
  it("adds (copies) from the collection or another list", () => {
    expect(trackDropOps(nodes, "warmup", fromCollection, 1, false)).toEqual(addOps("warmup", ["e", "b"], 1));
    expect(trackDropOps(nodes, "warmup", fromSet, undefined, false)).toEqual(addOps("warmup", ["c", "a"], 2));
  });
  it("moves with ⌥ from another list", () => {
    expect(trackDropOps(nodes, "warmup", fromSet, 0, true)).toEqual(crossMoveOps("set", ["a", "c", "a", "d"], [1, 2], "warmup", 0));
  });
  it("copies with ⌥ when the tracks do not come from a list", () => {
    expect(trackDropOps(nodes, "warmup", fromCollection, 0, true)).toEqual(addOps("warmup", ["e", "b"], 0));
  });
  it("reorders inside the same list, and does nothing there without an index", () => {
    expect(trackDropOps(nodes, "set", fromSet, 0, false)).toEqual(moveTrackOps("set", ["a", "c", "a", "d"], [1, 2], 0));
    expect(trackDropOps(nodes, "set", fromSet, undefined, true)).toEqual([]);
  });
});

describe("node ops", () => {
  it("renames", () => {
    expect(renameOp("set", " Peak ")).toEqual({ type: "rename", id: "set", name: "Peak" });
  });
  it("creates inside a selected folder, after a selected list, else at the end of the root", () => {
    expect(createPlace(nodes, "gigs")).toEqual({ parentId: "gigs", index: 2 });
    expect(createPlace(nodes, "set")).toEqual({ parentId: "spatkauf", index: 1 });
    expect(createPlace(nodes, null)).toEqual({ parentId: "root", index: 4 });
    expect(createOp("folder", "tmp:1", "New folder", { parentId: "root", index: 4 })).toEqual(
      { type: "createFolder", tempId: "tmp:1", name: "New folder", parentId: "root", index: 4 },
    );
    expect(createOp("list", "tmp:2", "New playlist", { parentId: "gigs", index: 2 }).type).toBe("createList");
  });
  it("duplicates right after the original", () => {
    expect(duplicateOp(nodes, "set", "tmp:3")).toEqual({ type: "duplicate", id: "set", tempId: "tmp:3", parentId: "spatkauf", index: 1 });
  });
  it("splits a row into before / inside / after for folders, before / after for lists", () => {
    expect([2, 15, 28].map((y) => dropZone(y, 30, true))).toEqual(["before", "inside", "after"]);
    expect([2, 14, 28].map((y) => dropZone(y, 30, false))).toEqual(["before", "before", "after"]);
  });
  it("moves a node before, after or into another, indexed without itself", () => {
    expect(nodeDrop(nodes, "inbox", "warmup", "before")).toEqual({ type: "moveNode", id: "inbox", parentId: "gigs", index: 1 });
    expect(nodeDrop(nodes, "inbox", "crates", "after")).toEqual({ type: "moveNode", id: "inbox", parentId: "root", index: 2 });
    expect(nodeDrop(nodes, "warmup", "spatkauf", "inside")).toEqual({ type: "moveNode", id: "warmup", parentId: "spatkauf", index: 1 });
  });
  it("refuses to move a folder into itself or its descendants", () => {
    expect(nodeDrop(nodes, "gigs", "spatkauf", "inside")).toBeNull();
    expect(nodeDrop(nodes, "gigs", "set", "before")).toBeNull();
    expect(nodeDrop(nodes, "gigs", "gigs", "inside")).toBeNull();
  });
  it("makes an editable copy in 04 Crates", () => {
    expect(copyToCratesOps(nodes, "built", () => "tmp:c")).toEqual([
      { type: "duplicate", id: "built", tempId: "tmp:c", parentId: "crates", index: 1 },
    ]);
  });
  it("creates 04 Crates first when it is missing", () => {
    let i = 0;
    const without = nodes.filter((x) => x.id !== "crates");
    expect(copyToCratesOps(without, "set", () => `tmp:${++i}`)).toEqual([
      { type: "createFolder", tempId: "tmp:1", name: "04 Crates", parentId: "root", index: 3 },
      { type: "duplicate", id: "set", tempId: "tmp:2", parentId: "tmp:1", index: 0 },
    ]);
  });
});

describe("guards", () => {
  it("blocks edits of locked and smart nodes", () => {
    expect(blockedBy(nodes, [renameOp("built", "x")])).toEqual({ node: nodes[6], reason: "locked" });
    expect(blockedBy(nodes, addOps("smart", ["a"], 0))).toEqual({ node: nodes[7], reason: "smart" });
    expect(blockedBy(nodes, removeOps("built", ["x"], [0]))?.reason).toBe("locked");
  });
  it("blocks creating or moving into a locked folder, and moving a locked node", () => {
    const locked = nodes.map((x) => (x.id === "crates" ? { ...x, locked: true } : x));
    expect(blockedBy(locked, [createOp("list", "tmp:1", "x", { parentId: "crates", index: 0 })])?.reason).toBe("locked");
    expect(blockedBy(locked, [nodeDrop(locked, "inbox", "crates", "inside")!])?.reason).toBe("locked");
    expect(blockedBy(nodes, [nodeDrop(nodes, "built", "gigs", "inside")!])?.reason).toBe("locked");
  });
  it("lets a locked node be duplicated, and plain edits through", () => {
    expect(blockedBy(nodes, copyToCratesOps(nodes, "built", () => "tmp:c"))).toBeNull();
    expect(blockedBy(nodes, [...addOps("set", ["a"], 0), duplicateOp(nodes, "set", "tmp:d")])).toBeNull();
  });
});

describe("add to… targets", () => {
  it("lists editable playlists with their path, recent ones first", () => {
    expect(addTargets(nodes, ["warmup", "gone"], "")).toEqual([
      { id: "warmup", path: "gigs › warmup" }, { id: "inbox", path: "inbox" }, { id: "set", path: "gigs › spatkauf › set" },
    ]);
  });
  it("searches the path", () => {
    expect(addTargets(nodes, [], "SPAT").map((t) => t.id)).toEqual(["set"]);
  });
});
