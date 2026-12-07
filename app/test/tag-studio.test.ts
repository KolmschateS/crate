import { describe, expect, it } from "vitest";
import { DEFAULT_TAG_SETS, setTags } from "@/lib/rekordbox";
import { acceptTags, addTags, adoptTags, bumpToday, isStrong, playheadLeft, keyAction, neighbourSuggestions, parseVinylId, queueView, smartLists, step, withTrackTags } from "@/lib/tag-studio";
import type { Families, LibraryTrack, Vinyl } from "@/lib/types";

const families: Families = { house: { color: "Yellow", symbol: "▲" }, techno: { color: "Blue", symbol: "●" }, electro: { color: "Purple", symbol: "■" } };
const t = (id: string, over: Partial<LibraryTrack> = {}): LibraryTrack => ({ id, rbId: id.replace(/\D/g, ""), myTags: [], rating: 0, ...over });
const vinyl = (notes: Record<string, string[]>): Vinyl => ({
  updatedAt: "2026-12-01", compass: null, tags: {}, tagSets: DEFAULT_TAG_SETS, families: [{ name: "house", symbol: "▲", color: "#eab308" }],
  items: [{
    id: "9", artist: "Moodymann", title: "Black Mahogani", label: null, catno: null, year: null, formats: [], styles: ["Deep House"], thumb: null, uri: "", families: {},
    note: { tracks: Object.fromEntries(Object.entries(notes).map(([p, tags]) => [p, { tags }])) },
    tracks: [{ position: "A1", title: "Roll On", artist: "Moodymann", remix: null }, { position: "B1", title: "Mahogani", artist: "Moodymann", remix: null }],
  }],
});

describe("smartLists", () => {
  const tracks = [
    t("l1", { rating: 5 }),
    t("l2", { rating: 5, myTags: ["house"] }),
    t("l3", { rating: 5, pending: { myTags: { add: ["techno"], remove: [] } } }),
    t("l4", { myTags: ["house"] }),
    t("l5", { myTags: ["techno"], rating: 3 }),
    { id: "x6", rating: 5 } as LibraryTrack, // not in Rekordbox
  ];
  const check = {
    outliers: [{ id: "l5", kind: "outlier" as const, tag: "techno", majority: "house", majorityCount: 9, share: 0.1 }, { id: "gone", kind: "outlier" as const, tag: "house", majority: "techno", majorityCount: 8, share: 0 }],
    missing: [{ id: "l2", kind: "missing" as const, tag: "deep", count: 7 }],
  };
  const lists = smartLists({ tracks, families, check, vinyl: vinyl({ A1: ["deep"], B1: ["house"] }) });

  it("No tag ★5: rating 5 in Rekordbox without a family, counting queued edits", () => {
    expect(lists.five.map((i) => i.id)).toEqual(["l1"]);
  });
  it("00 Inbox: no family or no rating", () => {
    expect(lists.inbox.map((i) => [i.id, i.reason])).toEqual([["l1", "no family"], ["l4", "no rating"]]);
  });
  it("Outliers and Missing style come from the tag check, only for tracks in the library", () => {
    expect(lists.outliers.map((i) => [i.id, i.reason, i.check])).toEqual([["l5", "techno? 9/10 neighbours: house", { kind: "outlier", tag: "techno" }]]);
    expect(lists.missing.map((i) => [i.key, i.reason])).toEqual([["l2:missing:deep", "deep? 7/10 neighbours"]]);
  });
  it("Vinyl: vinyl tracks without a family tag, with the Discogs styles as reason", () => {
    expect(lists.vinyl.map((i) => [i.id, i.title, i.reason])).toEqual([["vinyl:9:A1", "Roll On", "Discogs: Deep House"]]);
  });
  it("drops tag check items the queued tags resolve: an outlier whose family changed, a missing tag now on", () => {
    const resolved = smartLists({
      tracks: [t("l2", { rating: 5, myTags: ["house"], pending: { myTags: { add: ["deep"], remove: [] } } }), t("l5", { myTags: ["techno"], rating: 3, pending: { myTags: { add: ["house"], remove: ["techno"] } } })],
      families, check, vinyl: null,
    });
    expect(resolved.outliers).toEqual([]);
    expect(resolved.missing).toEqual([]);
  });
  it("Vinyl counts tags saved in this session", () => {
    const l = smartLists({ tracks: [], families, check: null, vinyl: vinyl({ A1: ["deep"], B1: ["house"] }), vinylTags: { "vinyl:9:A1": ["house"] } });
    expect(l.vinyl).toEqual([]);
  });
  it("step moves to the next or previous item and stays at the ends", () => {
    const items = lists.inbox;
    expect(step(items, "l1", 1)).toBe("l4");
    expect(step(items, "l4", 1)).toBe("l4");
    expect(step(items, "l4", -1)).toBe("l1");
    expect(step(items, "gone", 1)).toBe("l1");
    expect(step([], "l1", 1)).toBeNull();
  });
});

describe("queueView", () => {
  const q = (key: string, reason = "old") => ({ key, id: key, reason });
  it("keeps the frozen order with live reasons, drops resolved items and marks the current one done", () => {
    const frozen = [q("a"), q("b"), q("c")];
    expect(queueView(frozen, [q("c", "new c"), q("a", "new a")], "b")).toEqual([q("a", "new a"), { ...q("b"), done: true }, q("c", "new c")]);
    expect(queueView(frozen, [q("a")], "a")).toEqual([q("a")]);
  });
  it("is the live list when nothing is frozen", () => {
    expect(queueView(null, [q("a")], null)).toEqual([q("a")]);
  });
});

describe("keyAction", () => {
  const k = (key: string, code = "", shiftKey = false) => keyAction({ key, code, shiftKey });
  it("maps the player keys", () => {
    expect(k(" ", "Space")).toEqual({ type: "play" });
    expect(k("q", "KeyQ")).toEqual({ type: "jump", at: 0.25 });
    expect(k("w", "KeyW")).toEqual({ type: "jump", at: 0.5 });
    expect(k("e", "KeyE")).toEqual({ type: "jump", at: 0.75 });
    expect(k("j", "KeyJ")).toEqual({ type: "seek", by: -15 });
    expect(k("k", "KeyK")).toEqual({ type: "seek", by: 15 });
  });
  it("maps 1–7 to families and Shift+1–5 to energy", () => {
    expect(k("1", "Digit1")).toEqual({ type: "family", index: 0 });
    expect(k("7", "Digit7")).toEqual({ type: "family", index: 6 });
    expect(k("8", "Digit8")).toBeNull();
    expect(k("!", "Digit1", true)).toEqual({ type: "energy", index: 0 });
    expect(k("%", "Digit5", true)).toEqual({ type: "energy", index: 4 });
    expect(k("^", "Digit6", true)).toBeNull();
  });
  it("maps Enter and the arrows", () => {
    expect(k("Enter", "Enter")).toEqual({ type: "accept" });
    expect(k("ArrowRight", "ArrowRight")).toEqual({ type: "next" });
    expect(k("ArrowLeft", "ArrowLeft")).toEqual({ type: "prev" });
    expect(k("x", "KeyX")).toBeNull();
  });
});

describe("copy tags", () => {
  const vocab = { family: ["house", "techno"], style: ["deep", "acid"], energy: ["e1", "e2"], mood: ["dark", "bright"], mix: ["tool"] };
  it("copies family, style and mix tags, replacing the family and keeping the one-of sets (energy, mood)", () => {
    expect(adoptTags(["techno", "acid", "e2", "dark"], ["house", "deep", "tool", "e1", "bright"], vocab, DEFAULT_TAG_SETS)).toEqual(["acid", "e2", "dark", "house", "deep", "tool"]);
  });
  it("keeps the family when the other track has none", () => {
    expect(adoptTags(["techno"], ["deep"], vocab, DEFAULT_TAG_SETS)).toEqual(["techno", "deep"]);
  });
  it("setTags queues the difference against the synced tags", () => {
    const synced = { myTags: ["techno", "acid"], rating: 0 };
    expect(setTags(synced, undefined, ["acid", "house"])).toEqual({
      send: { myTags: { add: ["house"], remove: ["techno"] } },
      pending: { myTags: { add: ["house"], remove: ["techno"] } },
    });
    expect(setTags(synced, undefined, ["techno", "acid"])).toEqual({ send: null, pending: undefined });
  });
});

describe("addTags (accept suggestions)", () => {
  it("adds each tag once, one energy and one mood", () => {
    expect(addTags(["e1", "dark", "deep"], ["house", "e2", "deep", "bright"], DEFAULT_TAG_SETS)).toEqual(["deep", "house", "e2", "bright"]);
  });
  it("queues a suggested energy chip as a swap, never a second energy (Lijkt op)", () => {
    const tr = { myTags: ["house", "e2"], rating: 0 };
    expect(setTags(tr, undefined, addTags(tr.myTags, ["e4"], DEFAULT_TAG_SETS)).send).toEqual({ myTags: { add: ["e4"], remove: ["e2"] } });
  });
  it("lets mix tags stack", () => {
    expect(addTags(["tool"], ["long intro"], DEFAULT_TAG_SETS)).toEqual(["tool", "long intro"]);
  });
});

describe("accept suggestions (Enter)", () => {
  const fams = ["house", "techno", "electro"];
  const s = (tag: string, source: "neighbours" | "discogs", score: number) => ({ tag, source, score, why: "" });
  it("counts as strong: neighbour votes from 5/10, Discogs from 0.30", () => {
    expect([s("a", "neighbours", 0.5), s("a", "neighbours", 0.4), s("a", "discogs", 0.3), s("a", "discogs", 0.29)].map(isStrong)).toEqual([true, false, true, false]);
  });
  it("takes only strong suggestions", () => {
    expect(acceptTags(["house"], [s("deep", "neighbours", 0.6), s("acid", "neighbours", 0.4), s("dub", "discogs", 0.12)], fams, DEFAULT_TAG_SETS)).toEqual(["house", "deep"]);
  });
  it("never adds a family to a track that has one", () => {
    expect(acceptTags(["house"], [s("techno", "neighbours", 0.9)], fams, DEFAULT_TAG_SETS)).toEqual(["house"]);
  });
  it("adds only the strongest family to a track without one", () => {
    expect(acceptTags(["deep"], [s("house", "neighbours", 0.6), s("techno", "neighbours", 0.8), s("electro", "discogs", 0.5)], fams, DEFAULT_TAG_SETS)).toEqual(["deep", "techno"]);
  });
  it("adds one energy and one mood, the strongest", () => {
    expect(acceptTags([], [s("e2", "neighbours", 0.6), s("e4", "neighbours", 0.7), s("dark", "neighbours", 0.5), s("bright", "neighbours", 0.6)], fams, DEFAULT_TAG_SETS)).toEqual(["e4", "bright"]);
  });
});

describe("neighbourSuggestions", () => {
  it("suggests tags at least 4 in 10 neighbours carry and the track lacks", () => {
    const nb = [["house", "deep"], ["house", "deep"], ["house"], ["techno"], ["deep"]];
    expect(neighbourSuggestions(nb, ["house"])).toEqual([{ tag: "deep", source: "neighbours", score: 0.6, why: "3/5 neighbours: deep" }]);
  });
});

describe("today counter", () => {
  const day = new Date(2026, 11, 7, 10);
  it("counts each track once per day", () => {
    let s = bumpToday(null, "l1", day);
    s = bumpToday(s, "l1", day);
    s = bumpToday(s, "l2", day);
    expect(s).toEqual({ day: "2026-12-07", ids: ["l1", "l2"] });
  });
  it("starts again on a new day", () => {
    expect(bumpToday({ day: "2026-12-06", ids: ["l1"] }, "l2", day)).toEqual({ day: "2026-12-07", ids: ["l2"] });
  });
});

describe("vinyl save path", () => {
  it("parses a vinyl track id", () => {
    expect(parseVinylId("vinyl:9:A1")).toEqual({ rid: "9", pos: "A1" });
    expect(parseVinylId("l1")).toBeNull();
    expect(parseVinylId("vinyl:9:")).toEqual({ rid: "9", pos: "" }); // a Discogs track without a position
  });
  it("sets one track's tags in the record note, keeping the rest", () => {
    const note = { rpm: { A: 33 }, tracks: { A1: { bpm: "120", tags: ["deep"] }, B1: { tags: ["house"] } } };
    expect(withTrackTags(note, "A1", ["house", "deep"])).toEqual({ rpm: { A: 33 }, tracks: { A1: { bpm: "120", tags: ["house", "deep"] }, B1: { tags: ["house"] } } });
    expect(withTrackTags({}, "B2", ["e3"])).toEqual({ tracks: { B2: { tags: ["e3"] } } });
    expect(withTrackTags({}, parseVinylId("vinyl:9:")!.pos, ["e3"])).toEqual({ tracks: { "": { tags: ["e3"] } } });
  });
});

describe("playheadLeft", () => {
  it("maps a position onto the 1024 px plot inside ffmpeg's legend margins", () => {
    expect(playheadLeft(1306, 0)).toBeCloseTo((141 / 1306) * 100);
    expect(playheadLeft(1306, 1)).toBeCloseTo((1165 / 1306) * 100);
    expect(playheadLeft(1306, 0.5)).toBe(50);
  });
});
