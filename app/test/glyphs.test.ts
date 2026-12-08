import { describe, expect, it } from "vitest";
import { keyHand, labelDisc } from "@/lib/glyphs";
import { familyColor } from "@/lib/rekordbox";
import { VOCAB } from "./fixture";

const F = VOCAB.families;

describe("labelDisc", () => {
  it("takes the first family in the families order as the main family of a mix", () => {
    expect(labelDisc(["techno", "house", "deep"], F).family).toBe("house");
  });
  it("has no family without a family tag", () => {
    expect(labelDisc(["deep", "dub"], F)).toMatchObject({ family: null, pattern: "empty" });
  });
  it("gives each default family its own pattern", () => {
    const pattern = (f: string) => labelDisc([f], F).pattern;
    expect(Object.fromEntries(["house", "techno", "ambient", "electro", "function", "break", "trance"].map((f) => [f, pattern(f)]))).toEqual({
      house: "solid", techno: "ring", ambient: "half", electro: "quarters", function: "band", break: "diagonal", trance: "dots",
    });
  });
  it("draws a family of the user's own as an empty label", () => {
    expect(labelDisc(["dub"], { ...F, dub: { color: "Green", symbol: "~" } })).toMatchObject({ family: "dub", pattern: "empty" });
  });
  it("describes family, energy and mood", () => {
    expect(labelDisc(["techno", "e4", "dark"], F).label).toBe("techno, energy 4, dark");
    expect(labelDisc(["house", "neutral"], F).label).toBe("house, neutral");
    expect(labelDisc([], F).label).toBe("no family");
  });
});

describe("keyHand", () => {
  it("points the hand at the Camelot hour, 12 at the top", () => {
    expect(keyHand("3A")).toEqual({ deg: 90, minor: true });
    expect(keyHand("12B")).toEqual({ deg: 0, minor: false });
    expect(keyHand("8A")).toEqual({ deg: 240, minor: true });
  });
  it("has no hand for a missing or unknown key", () => {
    for (const k of [null, undefined, "", "Am", "13A", "0B"]) expect(keyHand(k)).toBeNull();
  });
});

describe("familyColor", () => {
  it("uses the default family's swatch per theme", () => {
    expect(familyColor(F.house)).toBe("light-dark(#B8860B, #E0B43C)");
  });
  it("keeps a family the user recoloured in its Rekordbox colour", () => {
    expect(familyColor({ color: "Red", symbol: "▲" })).toBe("#ef4444");
    expect(familyColor(undefined)).toBeUndefined();
  });
});
