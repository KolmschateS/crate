import { describe, expect, it } from "vitest";
import { activeFilters, browseParams, camelot, CAMELOT, compatible, DEFAULT_SORT, parseBrowse } from "@/lib/browse";

describe("camelot", () => {
  it("reads Camelot, Open Key and musical key names", () => {
    expect(["8A", "12b", "1m", "12m", "1d", "Am", "Amin", "A", "Emaj", "Gbmin", "F#m", "Bbm", "Db"].map(camelot)).toEqual(
      ["8A", "12B", "8A", "7A", "8B", "8A", "8A", "11B", "12B", "11A", "11A", "3A", "3B"],
    );
  });
  it("returns null for empty or unknown keys", () => {
    expect([null, undefined, "", "H", "13A", "x"].map(camelot)).toEqual([null, null, null, null, null, null]);
  });
  it("orders the wheel 1A, 1B, 2A … 12B", () => {
    expect(CAMELOT.slice(0, 4)).toEqual(["1A", "1B", "2A", "2B"]);
    expect(CAMELOT).toHaveLength(24);
    expect(CAMELOT.at(-1)).toBe("12B");
  });
  it("lists the key and its ±1 neighbours, wrapping 12 to 1", () => {
    expect(compatible("8A")).toEqual(["8A", "7A", "9A", "8B"]);
    expect(compatible("12B")).toEqual(["12B", "11B", "1B", "12A"]);
    expect(compatible("1A")).toEqual(["1A", "12A", "2A", "1B"]);
  });
});

describe("URL state", () => {
  it("parses an empty query to no filters and the default sort, newest added first", () => {
    const { filters, sort } = parseBrowse(new URLSearchParams(""));
    expect(sort).toEqual(DEFAULT_SORT);
    expect(DEFAULT_SORT).toEqual({ key: "added", dir: "desc" });
    expect(filters).toEqual({ q: "", tags: {}, bpm: [null, null], key: "", compat: false, rating: 0, format: [], verdict: [], rekordbox: "", playlist: "" });
  });
  it("round-trips filters and sort through the query string", () => {
    const qs = "q=lens&tag=family%3Atechno&tag=style%3Ahypnotic&tag=style%3Adeep&tag=energy%3Ae4&bpm=128-132&key=8A&compat=1&rating=3&format=AIFF%2CMP3+320&verdict=ok&rekordbox=in&playlist=123&sort=bpm&dir=asc";
    const parsed = parseBrowse(new URLSearchParams(qs));
    expect(parsed.filters).toEqual({
      q: "lens", tags: { family: ["techno"], style: ["hypnotic", "deep"], energy: ["e4"] }, bpm: [128, 132], key: "8A", compat: true,
      rating: 3, format: ["AIFF", "MP3 320"], verdict: ["ok"], rekordbox: "in", playlist: "123",
    });
    expect(parsed.sort).toEqual({ key: "bpm", dir: "asc" });
    expect(browseParams(parsed.filters, parsed.sort).toString()).toBe(qs);
  });
  it("leaves defaults out of the query string", () => {
    expect(browseParams(parseBrowse(new URLSearchParams("")).filters, DEFAULT_SORT).toString()).toBe("");
  });
  it("keeps open BPM ranges and drops junk", () => {
    expect(parseBrowse(new URLSearchParams("bpm=128-")).filters.bpm).toEqual([128, null]);
    expect(parseBrowse(new URLSearchParams("bpm=-120")).filters.bpm).toEqual([null, 120]);
    expect(parseBrowse(new URLSearchParams("bpm=x-y&rating=9&key=Q&sort=nope&dir=up&tag=nocolon")).filters).toMatchObject({
      bpm: [null, null], rating: 0, key: "", tags: {},
    });
    expect(parseBrowse(new URLSearchParams("sort=nope&dir=up")).sort).toEqual(DEFAULT_SORT);
    expect(browseParams(parseBrowse(new URLSearchParams("bpm=128-")).filters, DEFAULT_SORT).toString()).toBe("bpm=128-");
  });
  it("normalises the key to Camelot", () => {
    expect(parseBrowse(new URLSearchParams("key=Am")).filters.key).toBe("8A");
  });
});

describe("activeFilters", () => {
  it("labels each active filter (not the folder) with the filters without it", () => {
    const { filters } = parseBrowse(new URLSearchParams("q=acid&tag=family:techno&tag=style:dub&bpm=120-&key=8A&compat=1&rating=3&rekordbox=in&format=MP3&playlist=7"));
    const active = activeFilters(filters);
    expect(active.map((a) => a.label)).toEqual(["“acid”", "techno", "dub", "≥ 120 BPM", "8A ±1", "★ ≥3", "In Rekordbox", "MP3"]);
    expect(active[2].without.tags).toEqual({ family: ["techno"], style: [] });
    expect(active[4].without).toEqual({ ...filters, key: "", compat: false });
    expect(active.every((a) => a.without.playlist === "7")).toBe(true);
  });
  it("is empty without filters", () => {
    expect(activeFilters(parseBrowse(new URLSearchParams("playlist=7")).filters)).toEqual([]);
  });
});
