import { describe, expect, it } from "vitest";
import { formatCurve, gigOps, parseCurve, regenOps, sectionsFor, swapOps, type GigRow } from "@/lib/gig";
import { applyOps, childrenOf, type PlNode, type PlView } from "@/lib/playlists";

describe("sections", () => {
  it("splits a duration 10/20/40/20/10 like the engine, rounding into the middle", () => {
    expect(sectionsFor(60)).toEqual({ opener: 6, start: 12, middle: 24, end: 12, close: 6 });
    expect(Object.values(sectionsFor(75)).reduce((a, b) => a + b)).toBe(75);
  });
  it("never goes negative: the rounding goes to the largest section", () => {
    const s = sectionsFor(11, { opener: 1, start: 1, middle: 0, end: 1, close: 0 });
    expect(Object.values(s).reduce((a, b) => a + b)).toBe(11);
    expect(Math.min(...Object.values(s))).toBe(0);
  });
  it("rescales the DJ's split to a new duration", () => {
    expect(sectionsFor(480, { opener: 10, start: 10, middle: 20, end: 10, close: 0 })).toEqual({ opener: 96, start: 96, middle: 192, end: 96, close: 0 });
    expect(sectionsFor(60, { opener: 0, start: 0, middle: 0, end: 0, close: 0 })).toEqual(sectionsFor(60));
  });
});

describe("curves", () => {
  it("parses x:y points, sorted, and formats them back", () => {
    expect(parseCurve("1:128, 0:122 0.5:124")).toEqual([[0, 122], [0.5, 124], [1, 128]]);
    expect(formatCurve([[0, 122], [0.5, 124], [1, 128]])).toBe("0:122, 0.5:124, 1:128");
    expect(parseCurve("")).toEqual([]);
  });
  it("rejects malformed points and positions outside 0–1", () => {
    expect(parseCurve("0:122, x")).toBeNull();
    expect(parseCurve("1.5:128")).toBeNull();
  });
});

describe("gig → playlist ops", () => {
  const node = (id: string, parentId: string, seq: number, over: Partial<PlNode> = {}): PlNode => ({
    id, name: id, parentId, kind: "list", seq, trackIds: [], locked: false, pending: false, ...over,
  });
  const row = (id: string, section: GigRow["section"], rbId: string | null = `r${id}`): GigRow => ({ id, rbId, section, why: "", alts: [] });
  const tmp = () => { let i = 0; return () => `tmp:${++i}`; };
  const at = (v: PlView, parent: string) => childrenOf(v.nodes, parent).map((n) => [n.name, n.trackIds]);
  const empty: PlView = { nodes: [node("inbox", "root", 1)], tracks: {}, pending: 0, conflicts: [], recentlyDeleted: [] };

  it("makes 02 Gigs/<date> <name> with a list per non-empty section, skipping tracks not in Rekordbox", () => {
    const rows = [row("a", "opener"), row("x", "opener", null), row("b", "middle"), row("c", "middle"), row("d", "close")];
    const { ops, skipped } = gigOps(empty.nodes, { name: "Paradiso", date: "2026-12-12" }, rows, "tmp:gig", tmp());
    expect(skipped.map((r) => r.id)).toEqual(["x"]);
    const v = applyOps(empty, ops);
    const gigs = childrenOf(v.nodes, "root").find((n) => n.name === "02 Gigs")!;
    expect(at(v, gigs.id)).toEqual([["2026-12-12 Paradiso", []]]);
    expect(at(v, "tmp:gig")).toEqual([["opener", ["ra"]], ["middle", ["rb", "rc"]], ["close", ["rd"]]]);
  });
  it("uses an existing 02 Gigs, after the gigs in it", () => {
    const nodes = [node("g", "root", 1, { kind: "folder", name: "02 Gigs" }), node("old", "g", 1, { kind: "folder" })];
    const { ops } = gigOps(nodes, { name: "X", date: "2026-12-12" }, [row("a", "start")], "tmp:gig", tmp());
    expect(ops[0]).toEqual({ type: "createFolder", tempId: "tmp:gig", name: "2026-12-12 X", parentId: "g", index: 1 });
  });

  it("regenerates by replacing the unlocked tracks and keeping the locked ones in place", () => {
    const view: PlView = { ...empty, nodes: [
      node("F", "root", 1, { kind: "folder" }),
      node("o", "F", 1, { name: "opener", trackIds: ["ra", "rb"] }),
      node("m", "F", 2, { name: "middle", trackIds: ["rc", "rd"] }),
      node("w", "F", 3, { name: "warmup", trackIds: ["re"] }),
      node("c", "F", 4, { name: "close", trackIds: ["rf"] }),
    ] };
    const rows = [row("x", "opener"), row("y", "middle"), row("c", "middle", "rc"), row("z", "middle"), row("v", "end"), row("n", "close", null)];
    const ops = regenOps(view.nodes, "F", rows, ["rc"], tmp());
    expect(ops.some((o) => o.type === "removeTracks" && o.entries.some((e) => e.trackId === "rc"))).toBe(false);
    expect(at(applyOps(view, ops), "F")).toEqual([
      ["opener", ["rx"]], ["middle", ["ry", "rc", "rz"]], ["end", ["rv"]], ["warmup", []], ["close", []],
    ]);
  });

  it("swaps a row for an alternative in the same place", () => {
    const list = node("m", "F", 1, { trackIds: ["ra", "rb", "rc"] });
    const v = applyOps({ ...empty, nodes: [list] }, swapOps(list, 1, "rz"));
    expect(v.nodes[0].trackIds).toEqual(["ra", "rz", "rc"]);
  });
});
