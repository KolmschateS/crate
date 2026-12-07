import { describe, expect, it } from "vitest";
import { appendTracks, flowData, keysMix, moveTrack, rankNext, totalTime, transition, type SetInfo, type SetTrack } from "@/lib/sets";

const tr = (id: string, section: SetTrack["section"]): SetTrack => ({ id, section, note: "" });
const info = (bpm: number | null, key: string | null, energy: number | null, duration = 300): SetInfo =>
  ({ artist: "A", title: "T", bpm, key, energy, family: null, duration, inRekordbox: true });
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
});
