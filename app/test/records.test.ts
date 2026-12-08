import { describe, expect, it } from "vitest";
import { soulseekQuery } from "@/lib/soulseek";
import { haveIn, matchKey } from "@/lib/have";
import { countText, filterWants, haveText, sortWants } from "@/lib/wantlist";
import type { Have, WantItem } from "@/lib/types";
import { L7160, copyTags, parseBpm, conditionText, familyBar, footerText, labelSlots, mainFamily, recordTags, rpmText, sides, trackMarks, vinylGlyph, withoutLegacy } from "@/lib/labels";

describe("soulseekQuery", () => {
  it("joins artist and album title", () => {
    expect(soulseekQuery("Some Artist", "The EP")).toBe("Some Artist The EP");
  });
  it("drops Discogs artist suffixes like (2)", () => {
    expect(soulseekQuery("Some Artist (2) & Other (13)", "The EP")).toBe("Some Artist & Other The EP");
  });
  it("keeps the remix name words but not the brackets", () => {
    expect(soulseekQuery("A", "Tune (Bob Remix)")).toBe("A Tune Bob Remix");
    expect(soulseekQuery("A", "Tune [Bob's Dub]")).toBe("A Tune Bob's Dub");
  });
  it("drops Original Mix and Original", () => {
    expect(soulseekQuery("A", "Tune (Original Mix)")).toBe("A Tune");
    expect(soulseekQuery("A", "Tune (original)")).toBe("A Tune");
    expect(soulseekQuery("A", "Tune [Original Mix]")).toBe("A Tune");
  });
  it("drops feat., ft. and featuring with the featured name", () => {
    expect(soulseekQuery("A feat. B", "Tune")).toBe("A Tune");
    expect(soulseekQuery("A Ft. B", "Tune")).toBe("A Tune");
    expect(soulseekQuery("A", "Tune (feat. B)")).toBe("A Tune");
    expect(soulseekQuery("A", "Tune featuring B & C")).toBe("A Tune");
    expect(soulseekQuery("A", "Tune ft B [Bob Remix]")).toBe("A Tune Bob Remix");
  });
  it("leaves words that only contain ft or feat alone", () => {
    expect(soulseekQuery("Soft Feather", "Left Out")).toBe("Soft Feather Left Out");
  });
  it("turns every - into a space so Soulseek never excludes a word", () => {
    expect(soulseekQuery("Jean-Luc", "Re-Edit - Part 2 -Dub")).toBe("Jean Luc Re Edit Part 2 Dub");
  });
  it("collapses spaces and trims", () => {
    expect(soulseekQuery("  A  ", "  Tune   ( Bob  Remix ) ")).toBe("A Tune Bob Remix");
  });
  it("adds the remixer for a track unless the title already names them", () => {
    expect(soulseekQuery("A", "Tune", "Bob")).toBe("A Tune Bob");
    expect(soulseekQuery("A", "Tune (Bob Remix)", "Bob")).toBe("A Tune Bob Remix");
    expect(soulseekQuery("A", "Tune", null)).toBe("A Tune");
  });
  it("handles missing parts", () => {
    expect(soulseekQuery(undefined, "Tune")).toBe("Tune");
    expect(soulseekQuery("A", undefined)).toBe("A");
  });
});

describe("have it", () => {
  const NFD = "Beyoncé", NFC = "Beyoncé";
  it("matches NFC/NFD, case and punctuation", () => {
    expect(matchKey(NFD, "Don't Stop!")).toBe(matchKey(NFC.toUpperCase(), "dont stop"));
  });
  it("ignores Original Mix and Discogs suffixes", () => {
    expect(matchKey("Bob (2)", "Tune")).toBe(matchKey("Bob", "Tune (Original Mix)"));
  });
  it("keeps a remix distinct from the original", () => {
    expect(matchKey("Bob", "Tune (Eve Remix)")).not.toBe(matchKey("Bob", "Tune"));
  });
  it("finds a track in the library first, then the inbox", () => {
    const have = haveIn(
      { tracks: { l1: { artist: "Bob", title: "Tune" } } },
      { tracks: { t1: { artist: "bob", title: "TUNE" }, t2: { artist: "Eve", title: "Other (Original Mix)" } } },
    );
    expect(have("Bob (3)", "Tune")).toBe("library");
    expect(have("Eve", "Other")).toBe("inbox");
    expect(have("Eve", "Nope")).toBeNull();
    expect(have(undefined, "Tune")).toBeNull();
  });
  it("works without a library index", () => {
    expect(haveIn(null, { tracks: {} })("A", "B")).toBeNull();
  });
});

describe("L7160 labels", () => {
  it("uses the Avery L7160 sheet geometry", () => {
    expect(L7160).toEqual({ cols: 3, rows: 7, width: 63.5, height: 38.1, top: 15.15, left: 7.2, pitchX: 66.04, pitchY: 38.1 });
    // margins are symmetric on A4
    expect(L7160.left * 2 + L7160.pitchX * 2 + L7160.width).toBeCloseTo(210, 1);
    expect(L7160.top * 2 + L7160.pitchY * 7).toBeCloseTo(297, 1);
  });
  it("places labels from slot 1 left to right, top to bottom", () => {
    expect(labelSlots(4, 1)).toEqual([
      { page: 0, x: 7.2, y: 15.15 },
      { page: 0, x: 73.24, y: 15.15 },
      { page: 0, x: 139.28, y: 15.15 },
      { page: 0, x: 7.2, y: 53.25 },
    ]);
  });
  it("starts at label N and continues on a new sheet", () => {
    const s = labelSlots(3, 20);
    expect(s[0]).toEqual({ page: 0, x: 73.24, y: 243.75 });
    expect(s[1]).toEqual({ page: 0, x: 139.28, y: 243.75 });
    expect(s[2]).toEqual({ page: 1, x: 7.2, y: 15.15 });
  });
  it("clamps the start to 1–21", () => {
    expect(labelSlots(1, 0)[0]).toEqual({ page: 0, x: 7.2, y: 15.15 });
    expect(labelSlots(1, 99)[0]).toEqual({ page: 0, x: 139.28, y: 243.75 });
  });
  it("groups tracks by side letter, CDs in one group", () => {
    const t = (position: string) => ({ position });
    expect(sides([t("A1"), t("A2"), t("B"), t("AA1")]).map(([s, ts]) => [s, ts.length])).toEqual([["A", 2], ["B", 1], ["AA", 1]]);
    expect(sides([t("1"), t("2")]).map(([s, ts]) => [s, ts.length])).toEqual([["", 2]]);
  });
  it("prints one RPM when the sides agree, per side when they differ", () => {
    expect(rpmText({ A: 33, B: 33 }, ["A", "B"])).toBe("33");
    expect(rpmText({ A: 45 }, ["A", "B"])).toBe("45");
    expect(rpmText({ A: 33, B: 45 }, ["A", "B"])).toBe("A33 B45");
    expect(rpmText({}, ["A"])).toBe("");
    expect(rpmText(undefined, ["A"])).toBe("");
  });
  it("marks a track with its family symbols in family order, and V when it is vocal", () => {
    const fams = [{ name: "house", symbol: "▲", color: "#eab308" }, { name: "techno", symbol: "●", color: "#3b82f6" }];
    expect(trackMarks(["techno", "deep", "house", "vocal"], fams)).toEqual({ symbols: ["▲", "●"], vocal: true });
    expect(trackMarks([], fams)).toEqual({ symbols: [], vocal: false });
  });
  it("splits the top edge into family colour segments by track count, largest first", () => {
    const fams = [{ name: "house", symbol: "▲", color: "#e" }, { name: "techno", symbol: "●", color: "#b" }];
    expect(familyBar({ house: 1, techno: 3 }, fams)).toEqual([
      { name: "techno", color: "#b", x: 0, width: 47.63 },
      { name: "house", color: "#e", x: 47.63, width: 15.88 },
    ]);
    expect(familyBar({}, fams)).toEqual([]);
  });
  it("puts the condition and the note on the bottom line", () => {
    expect(footerText({ media: "Very Good Plus (VG+)", sleeve: "Very Good (VG)" }, { note: "small skip B2" })).toBe("VG+/VG · small skip B2");
    expect(footerText(undefined, {})).toBe("");
  });
  it("aggregates the noted tracks into the record's glyph", () => {
    const g = vinylGlyph({ tracks: { A1: { tags: ["techno", "e4"], bpm: "128" }, B1: { tags: ["techno", "dark"], bpm: "" } } });
    expect(g).toMatchObject({ tags: { techno: 2 }, tracks: 2, bpm: 128, energy: 4, mood: "dark" });
  });
  it("prints the Discogs grades short, media/sleeve", () => {
    expect(conditionText({ media: "Very Good Plus (VG+)", sleeve: "Very Good (VG)" })).toBe("VG+/VG");
    expect(conditionText({ media: "Near Mint (NM or M-)", sleeve: "Generic" })).toBe("NM/Generic");
    expect(conditionText({ media: "Mint (M)", sleeve: null })).toBe("M");
    expect(conditionText({ media: null, sleeve: "No Cover" })).toBe("/No Cover");
    expect(conditionText(undefined)).toBe("");
  });
  it("picks the family most of the record's tracks carry, and lists the tracks' tags once", () => {
    expect(mainFamily({ house: 1, techno: 3 })).toBe("techno");
    expect(mainFamily({})).toBeUndefined();
    expect(recordTags({ tracks: { A1: { tags: ["house", "deep"] }, B1: { tags: ["deep", "acid"] }, B2: {} } })).toEqual(["house", "deep", "acid"]);
  });
});

describe("withoutLegacy (vinyl note before a save)", () => {
  const note = { family: "house", styles: ["deep"], rpm: { A: 33 }, tracks: { A1: { tags: ["house", "deep"] } } };
  it("drops the old record-wide family and styles once the record has tracks", () => {
    expect(withoutLegacy(note, [{ position: "A1" }])).toEqual({ rpm: { A: 33 }, tracks: { A1: { tags: ["house", "deep"] } } });
  });
  it("keeps them while the tracklist is unknown or empty (the engine has not moved them yet)", () => {
    expect(withoutLegacy(note, null)).toEqual(note);
    expect(withoutLegacy(note, [])).toEqual(note);
  });
});

describe("vinyl BPM and key", () => {
  it("accepts a BPM of 60–200 with one decimal, as a clean string", () => {
    expect(parseBpm("124")).toBe("124");
    expect(parseBpm(" 124.5 ")).toBe("124.5");
    expect(parseBpm("60")).toBe("60");
    expect(parseBpm("200")).toBe("200");
    expect(parseBpm("124.0")).toBe("124");
    expect(parseBpm("")).toBe("");
  });
  it("rejects other BPMs", () => {
    for (const b of ["59.9", "200.1", "12x", "124.55", "abc", "1e2", "-90", "."]) expect(parseBpm(b)).toBeNull();
  });
});

describe("copy tags to all tracks", () => {
  it("gives every position the source track's tags and keeps their other fields", () => {
    const tracks = { A1: { tags: ["house", "e3"], bpm: "124" }, A2: { tags: ["techno"], star: true } };
    expect(copyTags(tracks, "A1", ["A1", "A2", "B1"])).toEqual({
      A1: { tags: ["house", "e3"], bpm: "124" },
      A2: { tags: ["house", "e3"], star: true },
      B1: { tags: ["house", "e3"] },
    });
  });
});

describe("wantlist filters", () => {
  const w = (id: string, extra: Partial<WantItem> = {}): WantItem => ({
    id, artist: "A", title: id, label: "L", catno: null, year: 2001, formats: [], styles: [], thumb: null, uri: "", liked: false, have: null, tracks: null, ...extra,
  });
  const none = { q: "", label: "", year: "", style: "", liked: false, missing: false };
  it("keeps releases with any missing track under Not yet in my library", () => {
    const items = [w("all", { have: "library" }), w("part", { have: null }), w("open", { have: "library" })];
    expect(filterWants(items, { ...none, missing: true }, new Set()).map((i) => i.id)).toEqual(["part"]);
  });
  it("never drops a release the user opened", () => {
    const items = [w("all", { have: "library" }), w("open", { have: "library" })];
    expect(filterWants(items, { ...none, missing: true }, new Set(["open"])).map((i) => i.id)).toEqual(["open"]);
  });
  it("shows owned/total for a partly owned release and in library only when all are", () => {
    const t = (have: Have) => ({ position: "A1", title: "t", artist: "A", remix: null, have });
    expect(haveText(w("x", { tracks: [t("library"), t(null), t("library"), t("library")] }))).toBe("3/4 in library");
    expect(haveText(w("x", { have: "library", tracks: [t("library")] }))).toBe("in library");
    expect(haveText(w("x", { have: "inbox", tracks: [t("inbox")] }))).toBe("in inbox");
    expect(haveText(w("x"))).toBeNull();
  });
  it("keeps releases whose styles include the chosen style", () => {
    const items = [w("deep", { styles: ["Deep House", "House"] }), w("techno", { styles: ["Techno"] })];
    expect(filterWants(items, { ...none, style: "House" }, new Set()).map((i) => i.id)).toEqual(["deep"]);
  });
  it("sorts newest added first with undated releases last", () => {
    const items = [w("none"), w("old", { added: "2023-01-01T00:00:00-08:00" }), w("new", { added: "2024-06-01T00:00:00-08:00" })];
    expect(sortWants(items, "added").map((i) => i.id)).toEqual(["new", "old", "none"]);
  });
  it("sorts by artist A–Z", () => {
    const items = [w("b", { artist: "beta" }), w("a", { artist: "Alpha" })];
    expect(sortWants(items, "artist").map((i) => i.id)).toEqual(["a", "b"]);
  });
  it("sorts by year newest first with unknown years last", () => {
    const items = [w("none", { year: null }), w("old", { year: 1995 }), w("new", { year: 2020 })];
    expect(sortWants(items, "year").map((i) => i.id)).toEqual(["new", "old", "none"]);
  });
  it("sorts by label A–Z", () => {
    const items = [w("z", { label: "Zeta" }), w("a", { label: "alpha" })];
    expect(sortWants(items, "label").map((i) => i.id)).toEqual(["a", "z"]);
  });
  it("counts the filtered releases against the total", () => {
    expect(countText(42, 688)).toBe("42 of 688 releases");
    expect(countText(688, 688)).toBe("688 releases");
    expect(countText(1, 1)).toBe("1 release");
  });
});
