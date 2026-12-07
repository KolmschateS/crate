import { describe, expect, it } from "vitest";
import { FILTERS, applyPrompt, approvedPairs, deletedLine, downloadedDay, isWaiting, needsLookup, isUnmatched, nextId, releaseInfo } from "@/lib/inbox";
import type { InboxTrack } from "@/lib/types";

const t = (over: Partial<InboxTrack>): InboxTrack => ({ id: "x", status: "proposed", ...over });

describe("inbox filters", () => {
  it("Review holds open proposed tracks that are not in the DJ folder yet", () => {
    expect(FILTERS.review.test(t({}))).toBe(true);
    expect(FILTERS.review.test(t({ inLibrary: true }))).toBe(false);
    expect(FILTERS.review.test(t({ status: "in_library" }))).toBe(false);
    expect(FILTERS.review.test(t({ answer: "skip" }))).toBe(false);
  });
  it("In library holds tracks already in the DJ folder", () => {
    expect(FILTERS.library.test(t({ inLibrary: true, status: "in_library" }))).toBe(true);
    expect(FILTERS.library.test(t({}))).toBe(false);
  });
  it("needsLookup is true only for open tracks without a Discogs result", () => {
    expect(needsLookup(t({}))).toBe(true);
    expect(needsLookup(t({ discogs: { match: false } }))).toBe(false);
    expect(needsLookup(t({ inLibrary: true }))).toBe(false);
    expect(needsLookup(t({ status: "applied" }))).toBe(false);
  });
  it("isUnmatched is true for open tracks Discogs did not find", () => {
    expect(isUnmatched(t({ discogs: { match: false } }))).toBe(true);
    expect(isUnmatched(t({ discogs: { match: "possible" } }))).toBe(true);
    expect(isUnmatched(t({ discogs: { match: true, releaseId: 1 } }))).toBe(false);
    expect(isUnmatched(t({}))).toBe(false);
  });
});

describe("releaseInfo", () => {
  it("uses the Discogs match when there is one", () => {
    const d = { match: true as const, label: "KNTXT", year: 2021 };
    expect(releaseInfo(t({ discogs: d, proposal: { label: "X" } }))).toEqual({ kind: "discogs", discogs: d });
  });
  it("falls back to research label, year, https sources and confidence without a match", () => {
    const r = releaseInfo(t({ discogs: { match: false }, proposal: { label: "Ostgut Ton", year: 2009 }, confidence: "medium",
      sources: [{ label: "Juno", url: "https://juno.co.uk/x" }, { label: "bad", url: "javascript:alert(1)" }] }));
    expect(r).toEqual({ kind: "research", label: "Ostgut Ton", year: 2009, confidence: "medium", sources: [{ label: "Juno", url: "https://juno.co.uk/x" }] });
  });
  it("prefers research data over a possible match", () => {
    const r = releaseInfo(t({ discogs: { match: "possible", title: "X – Y", label: "L" }, proposal: { label: "Research Label" } }));
    expect(r).toMatchObject({ kind: "research", label: "Research Label" });
  });
  it("shows a possible match when there is no research data", () => {
    const d = { match: "possible" as const, title: "X – Y", label: "L", year: 2001 };
    expect(releaseInfo(t({ discogs: d }))).toEqual({ kind: "possible", discogs: d });
  });
  it("reports nothing when neither Discogs nor research has release info", () => {
    expect(releaseInfo(t({ proposal: { genre: "Techno" } }))).toEqual({ kind: "none" });
  });
});

describe("duplicates", () => {
  it("the Duplicates tab holds only open duplicates, like the Skip-all button", () => {
    expect(FILTERS.duplicates.test(t({ duplicate_of: "/x.mp3" }))).toBe(true);
    expect(FILTERS.duplicates.test(t({ duplicate_of: "/x.mp3", answer: "skip" }))).toBe(false);
    expect(FILTERS.duplicates.test(t({ duplicate_of: "/lib/x.aiff", inLibrary: true, status: "in_library" }))).toBe(false);
  });
  it("a duplicate whose twin was skipped or quarantined (keep this one) is resolved", () => {
    const dupe = t({ id: "d", duplicate_of: "/x.mp3", duplicateId: "x" });
    expect(FILTERS.duplicates.test(dupe, 0, [dupe, t({ id: "x", answer: "skip" })])).toBe(false);
    expect(FILTERS.duplicates.test(dupe, 0, [dupe, t({ id: "x", answer: "quarantine" })])).toBe(false);
    expect(FILTERS.duplicates.test(dupe, 0, [dupe, t({ id: "x", answer: "approve" })])).toBe(true);
  });
  it("both copies approved: the pair is counted once and stays in the Duplicates tab", () => {
    const all = [
      t({ id: "x", answer: "approve" }), t({ id: "d", duplicate_of: "/x.mp3", duplicateId: "x", answer: "edit" }),
      t({ id: "e", duplicate_of: "/x.mp3", duplicateId: "x" }), t({ id: "y", answer: "approve" }),
      t({ id: "f", duplicate_of: "/y.mp3", duplicateId: "y", answer: "approve", status: "applied" }),
    ];
    expect(approvedPairs(all).map(([a, b]) => [a.id, b.id])).toEqual([["d", "x"]]);
    expect(all.filter(FILTERS.duplicates.test).map((x) => x.id)).toEqual(["d", "e"]);
  });
  it("the Apply prompt asks to keep one copy of a pair approved twice", () => {
    expect(applyPrompt(4, 0, "/dj", 2)).toBe("Move 4 approved tracks into /dj as AIFF? 2 duplicate pairs both approved — keep one?");
    expect(applyPrompt(4, 0, "/dj", 1)).toMatch(/1 duplicate pair both approved — keep one\?$/);
  });
});

describe("nextId", () => {
  const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("moves to the next track, or the previous one at the end", () => {
    expect(nextId(list, "a")).toBe("b");
    expect(nextId(list, "c")).toBe("b");
    expect(nextId([{ id: "a" }], "a")).toBeNull();
    expect(nextId(list, "gone")).toBeNull();
  });
});

describe("applyPrompt", () => {
  it("says how many tracks move where", () => {
    expect(applyPrompt(22, 3, "~/Music/DJ")).toBe("Move 22 approved tracks into ~/Music/DJ as AIFF and 3 to quarantine?");
    expect(applyPrompt(1, 0, "~/Music/DJ")).toBe("Move 1 approved track into ~/Music/DJ as AIFF?");
  });
  it("adds the originals it deletes", () => {
    expect(applyPrompt(22, 0, "~/Music/DJ", 0, 1.26e9)).toBe("Move 22 approved tracks into ~/Music/DJ as AIFF and permanently delete 22 originals (1.3 GB)?");
    expect(applyPrompt(1, 3, "/dj", 0, 4e7)).toBe("Move 1 approved track into /dj as AIFF and 3 to quarantine, and permanently delete 1 original (0.04 GB)?");
  });
});

describe("deletedLine", () => {
  it("says how many originals went and the space freed", () => {
    expect(deletedLine(3, 2.5e9)).toBe("Deleted 3 originals · 2.5 GB freed");
    expect(deletedLine(1, 3e7)).toBe("Deleted 1 original · 0.03 GB freed");
    expect(deletedLine(0, 0)).toBe("");
  });
});

describe("inbox tagging", () => {
  it("Applied holds the applied tracks", () => {
    expect(FILTERS.applied.test(t({ status: "applied" }))).toBe(true);
    expect(FILTERS.applied.test(t({ status: "quarantined" }))).toBe(false);
  });
  it("isWaiting is true for applied tracks with tags or a rating not carried to Rekordbox yet", () => {
    expect(isWaiting(t({ status: "applied", intake: { myTags: ["house"], rating: 0 } }))).toBe(true);
    expect(isWaiting(t({ status: "applied", intake: { myTags: [], rating: 3 } }))).toBe(true);
    expect(isWaiting(t({ status: "applied", intake: { myTags: ["house"], rating: 0, carried: true } }))).toBe(false);
    expect(isWaiting(t({ status: "applied", intake: { myTags: [], rating: 0 } }))).toBe(false);
    expect(isWaiting(t({ intake: { myTags: ["house"], rating: 0 } }))).toBe(false);
  });
  it("downloadedDay shows the day a track was downloaded, nothing without one", () => {
    expect(downloadedDay(t({ downloadedAt: "2026-12-04T10:00:00+00:00" }))).toMatch(/2026/);
    expect(downloadedDay(t({}))).toBe("");
  });
});
