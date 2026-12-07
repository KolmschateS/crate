import { describe, expect, it } from "vitest";
import { effectiveTags, familyOf, isPendingTag, setRating, toggleTag } from "@/lib/rekordbox";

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
