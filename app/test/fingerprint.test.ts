import { describe, expect, it } from "vitest";
import { arrowPoints, bpmAngle, describeGlyph, grainDots, outlineWidth, familyShares, grainLevel, moodLayer, radii, recordGlyph, shapePath, trackGlyph, type Compass } from "@/lib/fingerprint";

const compass: Compass = {
  angles: { techno: 0, house: 90, trance: 180, electro: 270, dub: 45, minimal: 10, deep: 100, vocal: 200 },
  kind: { techno: "family", house: "family", trance: "family", electro: "family", dub: "style", minimal: "style", deep: "style", vocal: "other" },
};
const at = (r: number[], deg: number) => r[Math.round((deg / 360) * r.length) % r.length];

describe("trackGlyph", () => {
  it("splits a track's tags into shape tags and layers", () => {
    const g = trackGlyph(["techno", "dub", "e4", "dark", "long intro", "opener", "tool"], "124");
    expect(g).toEqual({ tags: { techno: 1, dub: 1 }, tracks: 1, bpm: 124, energy: 4, mood: "dark", intro: true, outro: false, opener: true, closer: false });
  });
  it("has no BPM, energy or mood when they are unknown", () => {
    expect(trackGlyph(["house"], "")).toMatchObject({ bpm: null, energy: null, mood: null });
    expect(trackGlyph(["house"], 0).bpm).toBeNull();
    expect(trackGlyph(["house"], "abc").bpm).toBeNull();
  });
});

describe("recordGlyph", () => {
  it("sums tag counts, rounds the mean energy, takes the majority mood and the median BPM", () => {
    const g = recordGlyph([
      trackGlyph(["techno", "dub", "e4", "dark"], 122),
      trackGlyph(["techno", "e5", "dark", "long outro"], 130),
      trackGlyph(["house", "e2", "bright", "closer"], 126),
      trackGlyph(["house"], null),
    ]);
    expect(g.tags).toEqual({ techno: 2, dub: 1, house: 2 });
    expect(g.tracks).toBe(4);
    expect(g.energy).toBe(4); // (4 + 5 + 2) / 3 = 3.67
    expect(g.mood).toBe("dark");
    expect(g.bpm).toBe(126);
    expect(g).toMatchObject({ intro: false, outro: true, opener: false, closer: true });
  });
  it("takes the middle of the two middle BPMs for an even count", () => {
    expect(recordGlyph([trackGlyph([], 120), trackGlyph([], 125)]).bpm).toBe(122.5);
  });
  it("is empty for no tracks", () => {
    expect(recordGlyph([])).toMatchObject({ tags: {}, tracks: 0, bpm: null, energy: null, mood: null });
  });
});

describe("radii", () => {
  it("samples 180 points and normalises the maximum to 1", () => {
    const r = radii(trackGlyph(["techno", "dub"]), compass);
    expect(r).toHaveLength(180);
    expect(Math.max(...r)).toBeCloseTo(1, 10);
    expect(Math.min(...r)).toBeGreaterThan(0);
  });
  it("bulges towards the families and, sharper, the styles", () => {
    const r = radii(trackGlyph(["techno", "dub"]), compass);
    expect(at(r, 0)).toBeGreaterThan(at(r, 180));
    expect(at(r, 45)).toBeGreaterThan(at(r, 315)); // dub's peak against the mirror side
  });
  it("ignores tags that are not families or styles", () => {
    expect(radii(trackGlyph(["techno", "vocal"]), compass)).toEqual(radii(trackGlyph(["techno"]), compass));
  });
  it("is a circle without shape tags", () => {
    expect(new Set(radii(trackGlyph(["e3"]), compass))).toEqual(new Set([1]));
  });
  it("weighs a record's tags by their share of its tracks", () => {
    const one = radii(trackGlyph(["techno"]), compass);
    const record = radii(recordGlyph([trackGlyph(["techno"]), trackGlyph(["techno"])]), compass);
    record.forEach((v, i) => expect(v).toBeCloseTo(one[i], 10));
  });
  it("uses base 0.22: a lone family's opposite side is base over the peak", () => {
    const r = radii(trackGlyph(["techno"]), compass);
    expect(at(r, 180)).toBeCloseTo((0.22 + Math.exp(-6)) / 1.22, 6);
  });
});

describe("shapePath", () => {
  it("is one closed, smoothed path through every sample", () => {
    const d = shapePath(radii(trackGlyph(["techno"]), compass));
    expect(d.startsWith("M0 -1")).toBe(true); // the techno peak at the top
    expect(d.match(/C/g)).toHaveLength(180);
    expect(d.endsWith("Z")).toBe(true);
  });
});

describe("bpmAngle", () => {
  it("maps 100 BPM to -135°, 125 to 0° (top) and 150 to +135°", () => {
    expect(bpmAngle(100)).toBe(-135);
    expect(bpmAngle(125)).toBe(0);
    expect(bpmAngle(150)).toBe(135);
  });
  it("clamps outside 100–150", () => {
    expect(bpmAngle(80)).toBe(-135);
    expect(bpmAngle(175)).toBe(135);
  });
});

describe("layers", () => {
  it("has three print-safe grain levels for energy", () => {
    expect([1, 2, 3, 4, 5].map(grainLevel)).toEqual(["light", "light", "half", "dense", "dense"]);
    expect(grainLevel(null)).toBeNull();
  });
  it("inverts dark, keeps bright white and thins neutral", () => {
    expect(moodLayer("dark")).toEqual({ fill: "#000", grain: "#fff", thin: false });
    expect(moodLayer("bright")).toEqual({ fill: "#fff", grain: "#000", thin: false });
    expect(moodLayer("neutral")).toEqual({ fill: "#fff", grain: "#000", thin: true });
    expect(moodLayer(null)).toEqual(moodLayer("bright"));
  });
});

describe("familyShares", () => {
  it("gives each family its share of the family tags, largest first", () => {
    const g = recordGlyph([trackGlyph(["techno", "dub"]), trackGlyph(["techno"]), trackGlyph(["house"]), trackGlyph(["techno", "house"])]);
    expect(familyShares(g, compass)).toEqual([{ family: "techno", share: 0.6 }, { family: "house", share: 0.4 }]);
  });
});

describe("describeGlyph", () => {
  it("names families, styles, energy, mood, BPM and use", () => {
    const g = trackGlyph(["house", "techno", "minimal", "e4", "dark", "opener", "long intro"], 124);
    expect(describeGlyph(g, compass)).toBe("house × techno, minimal, e4, dark, 124 BPM, long intro, opener");
  });
  it("leaves out what is unknown", () => {
    expect(describeGlyph(trackGlyph(["techno"]), compass)).toBe("techno");
  });
});

describe("arrows", () => {
  it("sit inside the round screen disc (radius 1.5) with room for the stroke", () => {
    for (const k of ["opener", "closer"] as const) for (const [x, y] of arrowPoints(k, false)) expect(Math.hypot(x, y)).toBeLessThan(1.44);
  });
  it("point in (opener, left) and out (closer, right)", () => {
    const [tailO, tipO] = arrowPoints("opener", false), [tailC, tipC] = arrowPoints("closer", false);
    expect(tipO[0]).toBeGreaterThan(tailO[0]);
    expect(tipO[0]).toBeLessThan(0);
    expect(tipC[0]).toBeGreaterThan(tailC[0]);
    expect(tailC[0]).toBeGreaterThan(0);
  });
});

describe("grain", () => {
  const r = radii(trackGlyph(["techno", "house"]), compass);
  const base = 0.2 / (10 / 3); // the print minimum dot radius at 10 mm
  const coverage = (level: "light" | "half" | "dense") => {
    const g = grainDots(r, level, base);
    return g.at.length * Math.PI * g.dot ** 2;
  };
  it("draws whole dots inside the shape", () => {
    const g = grainDots(r, "dense", base);
    expect(g.at.length).toBeGreaterThan(10);
    for (const [x, y] of g.at) {
      const deg = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
      expect(Math.hypot(x, y) + g.dot).toBeLessThanOrEqual(at(r, deg) + 1e-9);
    }
  });
  it("keeps e1, e3 and e5 clearly apart at 10 mm", () => {
    expect(coverage("half")).toBeGreaterThan(2 * coverage("light"));
    expect(coverage("dense")).toBeGreaterThan(2 * coverage("half"));
  });
  it("gives bright at least twice neutral's outline at 10 mm", () => {
    const min = 0.4 / (10 / 3);
    expect(outlineWidth(false, min)).toBeGreaterThanOrEqual(2 * outlineWidth(true, min));
  });
});
