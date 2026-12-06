import { describe, expect, it } from "vitest";
import { FILTERS, needsLookup, isUnmatched, releaseInfo } from "@/lib/inbox";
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
