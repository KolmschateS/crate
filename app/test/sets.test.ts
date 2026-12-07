import { describe, expect, it } from "vitest";
import { appendTracks, fitsStyle, flowData, hintParts, keysMix, moveTrack, nudge, rankNext, setStyle, totalTime, transition, type GigSet, type SetInfo, type SetTrack } from "@/lib/sets";

const tr = (id: string, section: SetTrack["section"]): SetTrack => ({ id, section, note: "" });
const info = (bpm: number | null, key: string | null, energy: number | null, duration = 300): SetInfo =>
  ({ artist: "A", title: "T", bpm, key, energy, family: null, tags: [], duration, inRekordbox: true });
const ids = (ts: SetTrack[]) => ts.map((t) => `${t.id}:${t.section}`);

describe("reorder and sections", () => {
  const set = [tr("a", "opener"), tr("b", "start"), tr("c", "start"), tr("d", "middle")];
  it("moves a track before another row and takes that row's section", () => {
    expect(ids(moveTrack(set, 3, "start", 1))).toEqual(["a:opener", "d:start", "b:start", "c:start"]);
    expect(ids(moveTrack(set, 0, "start", 2))).toEqual(["b:start", "a:start", "c:start", "d:middle"]);
  });
  it("appends a track dropped on a section header to the end of that section", () => {
    expect(ids(moveTrack(set, 0, "start"))).toEqual(["b:start", "c:start", "a:start", "d:middle"]);
    expect(ids(moveTrack(set, 1, "close"))).toEqual(["a:opener", "c:start", "d:middle", "b:close"]);
    expect(ids(moveTrack(set, 3, "opener"))).toEqual(["a:opener", "d:opener", "b:start", "c:start"]);
  });
  it("keeps the note of a moved track", () => {
    expect(moveTrack([{ ...tr("a", "opener"), note: "slow mix" }], 0, "end")[0]).toEqual({ id: "a", section: "end", note: "slow mix" });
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
});

describe("next track and add to set", () => {
  const results = [{ id: "x", e: 2 }, { id: "y", e: 5 }, { id: "z", e: 4 }, { id: "in", e: 4 }, { id: "q", e: null }];
  const infos = Object.fromEntries(results.map((r) => [r.id, info(125, "8A", r.e)]));
  it("ranks toward the energy trend and leaves out tracks already in the set", () => {
    const rising = rankNext(results, infos, [info(125, "8A", 2), info(125, "8A", 3)], ["in"]);
    expect(rising.map((r) => r.id)).toEqual(["z", "y", "x", "q"]);
    const falling = rankNext(results, infos, [info(125, "8A", 5), info(125, "8A", 4)], ["in"]);
    expect(falling.map((r) => r.id)).toEqual(["x", "z", "y", "q"]);
  });
  it("appends new tracks in the last track's section, once each", () => {
    expect(ids(appendTracks([], ["a", "b", "a"]))).toEqual(["a:opener", "b:opener"]);
    expect(ids(appendTracks([tr("a", "opener"), tr("b", "middle")], ["b", "c"]))).toEqual(["a:opener", "b:middle", "c:middle"]);
  });
  it("adds to the end of a chosen section, or right after a row in its section", () => {
    const set = [tr("a", "opener"), tr("b", "middle"), tr("c", "middle"), tr("d", "close")];
    expect(ids(appendTracks(set, ["x"], "middle"))).toEqual(["a:opener", "b:middle", "c:middle", "x:middle", "d:close"]);
    expect(ids(appendTracks(set, ["x"], "start"))).toEqual(["a:opener", "x:start", "b:middle", "c:middle", "d:close"]);
    expect(ids(appendTracks(set, ["x"], undefined, 1))).toEqual(["a:opener", "b:middle", "x:middle", "c:middle", "d:close"]);
  });
});

describe("arrow-key reorder", () => {
  const set = [tr("a", "opener"), tr("b", "middle"), tr("c", "middle")];
  it("swaps with the neighbour in the same section", () => {
    expect(nudge(set, 2, -1)).toEqual({ tracks: [tr("a", "opener"), tr("c", "middle"), tr("b", "middle")], at: 1 });
  });
  it("crosses into the next section (empty ones too) at its edge", () => {
    expect(ids(nudge(set, 1, -1)!.tracks)).toEqual(["a:opener", "b:start", "c:middle"]);
    expect(ids(nudge(set, 0, 1)!.tracks)).toEqual(["a:start", "b:middle", "c:middle"]);
    expect(ids(nudge(set, 2, 1)!.tracks)).toEqual(["a:opener", "b:middle", "c:end"]);
    expect(nudge(set, 0, -1)).toBeNull();
    expect(nudge([tr("z", "close")], 0, 1)).toBeNull();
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
  const gig = (tracks: SetTrack[], constraints?: Partial<NonNullable<GigSet["constraints"]>>) =>
    ({ name: "x", date: "2026-12-12", description: "", createdAt: "", updatedAt: "", tracks, ...(constraints ? { constraints } : {}) }) as GigSet;
  const fam = (family: string | null, tags: string[] = []) => ({ ...info(125, "8A", 3), family, tags });
  it("takes the families, avoided styles and vocals from the constraints", () => {
    const s = setStyle(gig([], { families: { techno: 1 }, styles: { include: [], avoid: ["peak"] }, avoidVocals: true }), {});
    expect(s).toEqual({ families: ["techno"], avoid: ["peak", "vocal"] });
    expect(fitsStyle(fam("techno"), s)).toBe(true);
    expect(fitsStyle(fam("house"), s)).toBe(false);
    expect(fitsStyle(fam("techno", ["vocal"]), s)).toBe(false);
    expect(fitsStyle(fam(null), s)).toBe(true); // untagged: the sound match decides
  });
  it("else takes the families most of the set's tracks have", () => {
    const infos = { a: fam("techno"), b: fam("techno"), c: fam("house"), d: fam(null) };
    expect(setStyle(gig(["a", "b", "c", "d"].map((i) => tr(i, "middle"))), infos)).toEqual({ families: ["techno"], avoid: [] });
    expect(setStyle(gig([]), {})).toEqual({ families: [], avoid: [] });
    expect(fitsStyle(fam("house"), { families: [], avoid: [] })).toBe(true);
  });
});
