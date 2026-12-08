import { describe, expect, it } from "vitest";
import type { GigConstraints } from "@/lib/gig";
import { applyOps, trackDropOps, type PlNode } from "@/lib/playlists";
import { fitsStyle, flowData, hintParts, keysMix, nudgeOps, rankNext, setInfo, setSections, setStyle, totalTime, trackCount, transition, type SetInfo } from "@/lib/sets";
import type { LibraryTrack } from "@/lib/types";

const info = (bpm: number | null, key: string | null, energy: number | null, duration = 300): SetInfo =>
  ({ artist: "A", title: "T", bpm, key, energy, family: null, tags: [], duration, rbId: "1" });
const pl = (id: string, parentId: string, seq: number, over: Partial<PlNode> = {}): PlNode => ({
  id, name: id, parentId, kind: "list", seq, trackIds: [], locked: false, pending: false, ...over,
});

describe("set view sections", () => {
  // gig: opener [a, b], warmup (renamed) [c], a smart list and a subfolder; lone: a list on its own.
  const nodes: PlNode[] = [
    pl("gig", "root", 1, { kind: "folder" }),
    pl("opener", "gig", 1, { trackIds: ["a", "b"] }),
    pl("warmup", "gig", 2, { trackIds: ["c"] }),
    pl("smart", "gig", 3, { kind: "smart" }),
    pl("sub", "gig", 4, { kind: "folder" }),
    pl("lone", "root", 2, { trackIds: ["x", "y"] }),
  ];
  const view = { nodes, tracks: {}, pending: 0, conflicts: [], recentlyDeleted: [] };
  const lists = (ops: ReturnType<typeof trackDropOps>) => Object.fromEntries(applyOps(view, ops).nodes.filter((n) => n.kind === "list").map((n) => [n.id, n.trackIds]));
  it("are a folder's own lists in order, or a list on its own", () => {
    expect(setSections(nodes, "gig").map((n) => n.id)).toEqual(["opener", "warmup"]);
    expect(setSections(nodes, "lone").map((n) => n.id)).toEqual(["lone"]);
    expect(setSections(nodes, "nope")).toEqual([]);
  });
  it("moves a row between sections with ⌥ and copies it without, as in the workspace", () => {
    const d = { trackIds: ["b"], listId: "opener", positions: [1] };
    expect(lists(trackDropOps(nodes, "warmup", d, 0, true))).toMatchObject({ opener: ["a"], warmup: ["b", "c"] });
    expect(lists(trackDropOps(nodes, "warmup", d, 1, false))).toMatchObject({ opener: ["a", "b"], warmup: ["c", "b"] });
    expect(lists(trackDropOps(nodes, "opener", { trackIds: ["a"], listId: "opener", positions: [0] }, 2, false))).toMatchObject({ opener: ["b", "a"] });
  });
  it("nudges a row with the arrow keys, across into the next or previous section at its edge", () => {
    expect(lists(nudgeOps(setSections(nodes, "gig"), 0, 0, 1)!)).toMatchObject({ opener: ["b", "a"] });
    expect(lists(nudgeOps(setSections(nodes, "gig"), 0, 1, 1)!)).toMatchObject({ opener: ["a"], warmup: ["b", "c"] });
    expect(lists(nudgeOps(setSections(nodes, "gig"), 1, 0, -1)!)).toMatchObject({ opener: ["a", "b", "c"], warmup: [] });
    expect(nudgeOps(setSections(nodes, "gig"), 0, 0, -1)).toBeNull();
    expect(nudgeOps(setSections(nodes, "gig"), 1, 0, 1)).toBeNull();
  });
  it("describes a library track for the set rows", () => {
    const t = { id: "l1", rbId: "9", artist: "A", title: "T", bpm: 128, key: "Am", duration: 300, myTags: ["techno", "e4"] } as LibraryTrack;
    expect(setInfo(t, { techno: { color: "Blue", symbol: "●" } })).toEqual({
      artist: "A", title: "T", bpm: 128, key: "8A", energy: 4, family: "techno", tags: ["techno", "e4"], duration: 300, rbId: "9",
    });
  });
});

describe("transition hints", () => {
  it("gives the BPM jump in percent", () => {
    expect(transition(info(125, "8A", 3), info(130, "8A", 3)).bpm).toBe(4);
    expect(transition(info(130, "8A", 3), info(124, "8A", 3)).bpm).toBe(-4.6);
    expect(transition(info(null, "8A", 3), info(124, "8A", 3)).bpm).toBeNull();
  });
  it("checks Camelot compatibility: same, ±1 on the wheel, relative major/minor", () => {
    expect(keysMix("8A", "8A")).toBe(true);
    expect(keysMix("8A", "9A")).toBe(true);
    expect(keysMix("12A", "1A")).toBe(true);
    expect(keysMix("8A", "8B")).toBe(true);
    expect(keysMix("Am", "C")).toBe(true); // 8A → 8B
    expect(keysMix("8A", "10A")).toBe(false);
    expect(keysMix("8A", "9B")).toBe(false);
    expect(keysMix("8A", null)).toBeNull();
  });
  it("gives the energy step", () => {
    expect(transition(info(125, "8A", 2), info(125, "8A", 4)).energy).toBe(2);
    expect(transition(info(125, "8A", null), info(125, "8A", 4)).energy).toBeNull();
  });
});

describe("flow chart and length", () => {
  it("puts BPM and energy on 0–1 and marks key clashes per transition", () => {
    const f = flowData([info(120, "8A", 1), info(130, "10A", 5), info(null, "10A", null)]);
    expect(f.bpm).toEqual([120, 130]);
    expect(f.points).toEqual([
      { bpm: 0, energy: 0, keyOk: null },
      { bpm: 1, energy: 1, keyOk: false },
      { bpm: null, energy: null, keyOk: true },
    ]);
  });
  it("adds up the durations", () => {
    expect(totalTime([info(1, null, null, 300), info(1, null, null, 3610.4), undefined])).toBe("1:05:10");
    expect(totalTime([info(1, null, null, 61)])).toBe("1:01");
  });
  it("counts unique tracks, with repeats only when there are any", () => {
    expect(trackCount(["a", "b", "a", "c", "b"])).toBe("3 tracks · 2 repeated");
    expect(trackCount(["a", "b"])).toBe("2 tracks");
    expect(trackCount(["a"])).toBe("1 track");
  });
});

describe("next track", () => {
  const results = [{ id: "x", e: 2 }, { id: "y", e: 5 }, { id: "z", e: 4 }, { id: "in", e: 4 }, { id: "q", e: null }];
  const infos = Object.fromEntries(results.map((r) => [r.id, info(125, "8A", r.e)]));
  it("ranks toward the energy trend and leaves out tracks already in the set", () => {
    const rising = rankNext(results, infos, [info(125, "8A", 2), info(125, "8A", 3)], ["in"]);
    expect(rising.map((r) => r.id)).toEqual(["z", "y", "x", "q"]);
    const falling = rankNext(results, infos, [info(125, "8A", 5), info(125, "8A", 4)], ["in"]);
    expect(falling.map((r) => r.id)).toEqual(["x", "z", "y", "q"]);
  });
});

describe("transition labels", () => {
  it("names the BPM change, the key fit and the energy step", () => {
    expect(hintParts(info(120, "8A", 2), info(127.56, "9A", 3)).map((p) => p.label)).toEqual(["BPM +6.3%", "key ✓ compatible", "energy +1"]);
    expect(hintParts(info(120, "8A", 2), info(120, "3B", 2)).map((p) => [p.label, p.warn])).toEqual([["BPM 0%", false], ["key ✗ clash", true]]);
    expect(hintParts(info(null, null, null), info(120, null, null))).toEqual([]);
  });
});

describe("the set's style for suggestions", () => {
  const fam = (family: string | null, tags: string[] = []) => ({ ...info(125, "8A", 3), family, tags });
  it("takes the families, avoided styles and vocals from the constraints", () => {
    const s = setStyle({ families: { techno: 1 }, styles: { include: [], avoid: ["peak"] }, avoidVocals: true } as unknown as GigConstraints, [], {});
    expect(s).toEqual({ families: ["techno"], avoid: ["peak", "vocal"] });
    expect(fitsStyle(fam("techno"), s)).toBe(true);
    expect(fitsStyle(fam("house"), s)).toBe(false);
    expect(fitsStyle(fam("techno", ["vocal"]), s)).toBe(false);
    expect(fitsStyle(fam(null), s)).toBe(true); // untagged: the sound match decides
  });
  it("else takes the families most of the set's tracks have", () => {
    const infos = { a: fam("techno"), b: fam("techno"), c: fam("house"), d: fam(null) };
    expect(setStyle(undefined, ["a", "b", "c", "d"], infos)).toEqual({ families: ["techno"], avoid: [] });
    expect(setStyle(undefined, [], {})).toEqual({ families: [], avoid: [] });
    expect(fitsStyle(fam("house"), { families: [], avoid: [] })).toBe(true);
  });
});
