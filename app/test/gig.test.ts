import { describe, expect, it } from "vitest";
import { formatCurve, parseCurve, sectionsFor } from "@/lib/gig";

describe("sections", () => {
  it("splits a duration 10/20/40/20/10 like the engine, rounding into the middle", () => {
    expect(sectionsFor(60)).toEqual({ opener: 6, start: 12, middle: 24, end: 12, close: 6 });
    expect(Object.values(sectionsFor(75)).reduce((a, b) => a + b)).toBe(75);
  });
  it("never goes negative: the rounding goes to the largest section", () => {
    const s = sectionsFor(11, { opener: 1, start: 1, middle: 0, end: 1, close: 0 });
    expect(Object.values(s).reduce((a, b) => a + b)).toBe(11);
    expect(Math.min(...Object.values(s))).toBe(0);
  });
  it("rescales the DJ's split to a new duration", () => {
    expect(sectionsFor(480, { opener: 10, start: 10, middle: 20, end: 10, close: 0 })).toEqual({ opener: 96, start: 96, middle: 192, end: 96, close: 0 });
    expect(sectionsFor(60, { opener: 0, start: 0, middle: 0, end: 0, close: 0 })).toEqual(sectionsFor(60));
  });
});

describe("curves", () => {
  it("parses x:y points, sorted, and formats them back", () => {
    expect(parseCurve("1:128, 0:122 0.5:124")).toEqual([[0, 122], [0.5, 124], [1, 128]]);
    expect(formatCurve([[0, 122], [0.5, 124], [1, 128]])).toBe("0:122, 0.5:124, 1:128");
    expect(parseCurve("")).toEqual([]);
  });
  it("rejects malformed points and positions outside 0–1", () => {
    expect(parseCurve("0:122, x")).toBeNull();
    expect(parseCurve("1.5:128")).toBeNull();
  });
});
