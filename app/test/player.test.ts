import { describe, expect, it } from "vitest";
import { HISTORY_MAX, emptyPlayer, playError, playerReducer, plotCrop, seekFraction, type PlayerState, type PlayerTrack } from "@/lib/player";

const t = (id: string, scope: PlayerTrack["scope"] = "library"): PlayerTrack => ({ id, scope, title: id });
const ids = (xs: PlayerTrack[]) => xs.map((x) => x.id);
const run = (s: PlayerState, ...actions: Parameters<typeof playerReducer>[1][]) => actions.reduce(playerReducer, s);

describe("playerReducer", () => {
  it("plays a track, puts it first in history without duplicates and drops it from the queue", () => {
    const s = run(emptyPlayer, { type: "enqueue", track: t("b") }, { type: "play", track: t("a") }, { type: "play", track: t("b") }, { type: "play", track: t("a") });
    expect(s.current?.id).toBe("a");
    expect(ids(s.history)).toEqual(["a", "b"]);
    expect(s.queue).toEqual([]);
  });
  it("tells tracks apart by scope", () => {
    const s = run(emptyPlayer, { type: "play", track: t("a", "inbox") }, { type: "play", track: t("a") });
    expect(s.history.map((x) => x.scope)).toEqual(["library", "inbox"]);
  });
  it("keeps the last 200 played", () => {
    let s = emptyPlayer;
    for (let i = 0; i < HISTORY_MAX + 5; i++) s = playerReducer(s, { type: "play", track: t(`t${i}`) });
    expect(s.history).toHaveLength(200);
    expect(s.history[0].id).toBe(`t${HISTORY_MAX + 4}`);
  });
  it("queues at the end once, or next at the front", () => {
    const s = run(emptyPlayer, { type: "enqueue", track: t("a") }, { type: "enqueue", track: t("b") }, { type: "enqueue", track: t("a") }, { type: "playNext", track: t("c") }, { type: "playNext", track: t("b") });
    expect(ids(s.queue)).toEqual(["b", "c", "a"]);
  });
  it("removes and reorders queued tracks, staying inside the list", () => {
    const q = run(emptyPlayer, ...["a", "b", "c"].map((id) => ({ type: "enqueue" as const, track: t(id) })));
    expect(ids(run(q, { type: "move", track: t("c"), by: -1 }).queue)).toEqual(["a", "c", "b"]);
    expect(ids(run(q, { type: "move", track: t("a"), by: -1 }).queue)).toEqual(["a", "b", "c"]);
    expect(ids(run(q, { type: "move", track: t("c"), by: 1 }).queue)).toEqual(["a", "b", "c"]);
    expect(ids(run(q, { type: "remove", track: t("b") }).queue)).toEqual(["a", "c"]);
  });
  it("advances to the first queued track, or stays put on an empty queue", () => {
    const s = run(emptyPlayer, { type: "play", track: t("a") }, { type: "enqueue", track: t("b") }, { type: "enqueue", track: t("c") }, { type: "next" });
    expect(s.current?.id).toBe("b");
    expect(ids(s.queue)).toEqual(["c"]);
    expect(ids(s.history)).toEqual(["b", "a"]);
    const end = run(emptyPlayer, { type: "play", track: t("a") }, { type: "next" });
    expect(end.current?.id).toBe("a");
  });
});

describe("failed loads", () => {
  it("drop the track from history but keep it current", () => {
    const s = run(emptyPlayer, { type: "play", track: t("a") }, { type: "play", track: t("b") }, { type: "failed", track: t("b") });
    expect(s.current?.id).toBe("b");
    expect(ids(s.history)).toEqual(["a"]);
  });
  it("say File not found for a 404, else what the media error means", () => {
    expect(playError(4, 404)).toBe("File not found.");
    expect(playError(2, 404)).toBe("File not found.");
    expect(playError(4, 200)).toMatch(/format/);
    expect(playError(3)).toMatch(/damaged/);
    expect(playError(9)).toBe("This track can't be played.");
  });
});

describe("seek mapping", () => {
  it("crops ffmpeg's legend so the 1024×384 plot fills the bar", () => {
    const c = plotCrop(1306);
    expect(parseFloat(c.width)).toBeCloseTo((1306 / 1024) * 100);
    expect(parseFloat(c.left)).toBeCloseTo((-141 / 1024) * 100);
    expect(c.height).toBe(`${(512 / 384) * 100}%`);
    expect(c.top).toBe(`${(-64 / 384) * 100}%`);
  });
  it("shows a legend-free image whole", () => {
    expect(plotCrop(1024)).toEqual({ width: "100%", left: "0%", height: "100%", top: "0%" });
  });
  it("turns a pointer x into a 0–1 position, clamped to the bar", () => {
    expect(seekFraction(150, { left: 100, width: 200 })).toBe(0.25);
    expect(seekFraction(50, { left: 100, width: 200 })).toBe(0);
    expect(seekFraction(400, { left: 100, width: 200 })).toBe(1);
  });
});
