import { describe, expect, it } from "vitest";
import { DEFAULT_TAG_SETS, effectiveTags, familyOf, isPendingTag, rivals, setRating, toggleIn, toggleTag, vocabulary, withTag } from "@/lib/rekordbox";

const FAMILIES = { house: { color: "Yellow", symbol: "▲" }, techno: { color: "Blue", symbol: "●" } };
const t = { myTags: ["house", "deep"], rating: 3 };

describe("tag editor data flow", () => {
  it("adds a tag the track does not have and marks it pending", () => {
    const r = toggleTag(t, undefined, "acid");
    expect(r.send).toEqual({ myTags: { add: ["acid"], remove: [] } });
    expect(effectiveTags(t.myTags, r.pending)).toEqual(["house", "deep", "acid"]);
    expect(isPendingTag(t.myTags, r.pending, "acid")).toBe(true);
    expect(isPendingTag(t.myTags, r.pending, "house")).toBe(false);
  });
  it("removes a tag the track has", () => {
    const r = toggleTag(t, undefined, "deep");
    expect(r.send).toEqual({ myTags: { add: [], remove: ["deep"] } });
    expect(effectiveTags(t.myTags, r.pending)).toEqual(["house"]);
    expect(isPendingTag(t.myTags, r.pending, "deep")).toBe(true);
  });
  it("clears the queued track when a toggle undoes the only change", () => {
    const first = toggleTag(t, undefined, "acid");
    const back = toggleTag(t, first.pending, "acid");
    expect(back).toEqual({ send: null, pending: undefined });
  });
  it("keeps other pending changes when one toggle is undone", () => {
    const a = setRating(t, undefined, 5);
    const b = toggleTag(t, a.pending, "acid");
    const c = toggleTag(t, b.pending, "acid");
    expect(c.send).toEqual({ myTags: { add: [], remove: ["acid"] } });
    expect(c.pending).toEqual({ myTags: { add: [], remove: ["acid"] }, rating: 5 });
    expect(isPendingTag(t.myTags, c.pending, "acid")).toBe(false);
  });
  it("queues a rating and clears it when set back to the synced value", () => {
    const a = setRating(t, undefined, 5);
    expect(a).toEqual({ send: { rating: 5 }, pending: { rating: 5 } });
    expect(setRating(t, a.pending, 3)).toEqual({ send: null, pending: undefined });
  });
  it("takes the first family in settings order for the colour dot", () => {
    expect(familyOf(["deep", "techno", "house"], FAMILIES)).toBe("house");
    expect(familyOf(["deep"], FAMILIES)).toBeNull();
  });
});

describe("vocabulary", () => {
  // Rekordbox allows 4 categories: the tag sets live in "use" and "sound" (settings `tagSets`).
  const synced = { family: ["house"], style: ["deep"], sound: ["vocal", "dark"], use: ["opener", "e1"] };
  it("shows each tag set as its own row, before the first write adds its tags", () => {
    const v = vocabulary(synced, DEFAULT_TAG_SETS);
    expect(Object.keys(v)).toEqual(["family", "style", "sound", "use", "energy", "mood", "mix"]);
    expect(v.energy).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(v.mood).toEqual(["dark", "neutral", "bright"]);
    expect(v.mix).toEqual(["tool", "track", "long intro", "long outro"]);
  });
  it("leaves the set tags out of the category they live in", () => {
    const v = vocabulary(synced, DEFAULT_TAG_SETS);
    expect(v.sound).toEqual(["vocal"]);
    expect(v.use).toEqual(["opener"]);
  });
  it("is unchanged when applied twice", () => {
    const v = vocabulary(synced, DEFAULT_TAG_SETS);
    expect(vocabulary(v, DEFAULT_TAG_SETS)).toEqual(v);
  });
});

describe("rivals per tag set", () => {
  it("makes the tags of a one-of set rivals, other tags none", () => {
    expect(rivals(DEFAULT_TAG_SETS, "e3")).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(rivals(DEFAULT_TAG_SETS, "bright")).toEqual(["dark", "neutral", "bright"]);
    expect(rivals(DEFAULT_TAG_SETS, "tool")).toEqual([]);
    expect(rivals(DEFAULT_TAG_SETS, "house")).toEqual([]);
  });
  it("matches by set membership, not by the row or category a tag shows in", () => {
    const sets = { ...DEFAULT_TAG_SETS, mood: { ...DEFAULT_TAG_SETS.mood, oneOf: false } };
    expect(rivals(sets, "dark")).toEqual([]);
    expect(rivals(DEFAULT_TAG_SETS, "vocal")).toEqual([]); // a user's own tag in "sound" stays many-of
  });
});

describe("one-of groups", () => {
  const energy = ["e1", "e2", "e3", "e4", "e5"];
  const tr = { myTags: ["house", "e2"], rating: 0 };
  it("queues the group's other tag for removal when one is picked", () => {
    const r = toggleTag(tr, undefined, "e4", energy);
    expect(r.send).toEqual({ myTags: { add: ["e4"], remove: ["e2"] } });
    expect(effectiveTags(tr.myTags, r.pending)).toEqual(["house", "e4"]);
  });
  it("replaces a picked but unwritten tag", () => {
    const a = toggleTag(tr, undefined, "e4", energy);
    const b = toggleTag(tr, a.pending, "e1", energy);
    expect(effectiveTags(tr.myTags, b.pending)).toEqual(["house", "e1"]);
  });
  it("lets families stack", () => {
    expect(effectiveTags(tr.myTags, toggleTag(tr, undefined, "techno").pending)).toEqual(["house", "e2", "techno"]);
  });
  it("toggles a vinyl track's tag list the same way", () => {
    expect(toggleIn(["house", "e2"], "e4", energy)).toEqual(["house", "e4"]);
    expect(toggleIn(["house", "e4"], "e4", energy)).toEqual(["house"]);
    expect(toggleIn(["house"], "techno", [])).toEqual(["house", "techno"]);
    expect(withTag(["e2", "acid"], "e2", energy)).toEqual(["e2", "acid"]);
    expect(withTag(["e1", "acid"], "e3", energy)).toEqual(["acid", "e3"]);
  });
});
