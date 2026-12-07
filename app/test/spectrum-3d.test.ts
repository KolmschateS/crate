import { describe, expect, it } from "vitest";
import { fitCam, pick, project, projectAll, setLine, spreadLabels, zOf, zTicks, type Cam } from "@/lib/spectrum";
import type { SetTrack } from "@/lib/sets";

const W = 400, H = 300;
const TOP: Cam = { yaw: 0, pitch: 0, k: 1 };
const pt = (id: string, x: number, y: number) => ({ id, x, y, tags: [] as string[] });

describe("3D projection", () => {
  it("seen from above, keeps the 2D layout: x to the right, y down, the centre in the middle", () => {
    const [cx, cy] = project({ x: 0.5, y: 0.5 }, 0, TOP, W, H);
    expect([cx, cy]).toEqual([W / 2, H / 2]);
    const [rx, ry] = project({ x: 0.9, y: 0.5 }, 0, TOP, W, H);
    const [dx, dy] = project({ x: 0.5, y: 0.9 }, 0, TOP, W, H);
    expect(rx).toBeGreaterThan(cx);
    expect(ry).toBeCloseTo(cy);
    expect(dy).toBeGreaterThan(cy);
    expect(dx).toBeCloseTo(cx);
  });
  it("turning a quarter turn moves the right-hand side down", () => {
    const [x, y] = project({ x: 0.9, y: 0.5 }, 0, { ...TOP, yaw: Math.PI / 2 }, W, H);
    expect(x).toBeCloseTo(W / 2);
    expect(y).toBeGreaterThan(H / 2);
  });
  it("seen from the side, height goes up the screen", () => {
    const side = { ...TOP, pitch: Math.PI / 2 };
    const [, low] = project({ x: 0.5, y: 0.5 }, 0, side, W, H);
    const [, high] = project({ x: 0.5, y: 0.5 }, 1, side, W, H);
    expect(high).toBeLessThan(low);
  });
  it("zooms with k around the centre", () => {
    const [a] = project({ x: 0.9, y: 0.5 }, 0, TOP, W, H);
    const [b] = project({ x: 0.9, y: 0.5 }, 0, { ...TOP, k: 2 }, W, H);
    expect(b - W / 2).toBeCloseTo(2 * (a - W / 2));
  });
  it("sorts far to near: from above, the higher point is drawn last", () => {
    const ps = [pt("high", 0.2, 0.2), pt("low", 0.8, 0.8)];
    const z = (p: { id: string }) => (p.id === "high" ? 1 : 0);
    expect(projectAll(ps, z, TOP, W, H).map((q) => q.p.id)).toEqual(["low", "high"]);
  });
  it("sorts far to near: from the side, the front of the floor is drawn last", () => {
    const ps = [pt("front", 0.5, 0.9), pt("back", 0.5, 0.1)];
    expect(projectAll(ps, () => 0, { ...TOP, pitch: Math.PI / 2 }, W, H).map((q) => q.p.id)).toEqual(["back", "front"]);
  });
  it("treats an unknown height as the floor", () => {
    const [q] = projectAll([pt("a", 0.5, 0.5)], () => null, { ...TOP, pitch: Math.PI / 2 }, W, H);
    const [, y] = project({ x: 0.5, y: 0.5 }, 0, { ...TOP, pitch: Math.PI / 2 }, W, H);
    expect(q.y).toBeCloseTo(y);
  });
});

describe("3D picking", () => {
  const cam: Cam = { yaw: 1.1, pitch: 0.9, k: 1.5 };
  const ps = [pt("a", 0.2, 0.3), pt("b", 0.7, 0.6), pt("c", 0.4, 0.9)];
  const z = (p: { id: string }) => ({ a: 0.1, b: 0.8, c: null })[p.id] ?? null;

  it("finds each point where the rotated camera draws it", () => {
    const pr = projectAll(ps, z, cam, W, H);
    for (const q of pr) expect(pick(pr, q.x + 2, q.y - 2)?.p.id).toBe(q.p.id);
  });
  it("finds nothing far from every point", () => {
    expect(pick(projectAll(ps, z, cam, W, H), -50, -50)).toBeNull();
  });
  it("prefers the nearer point when two overlap on screen", () => {
    const pr = projectAll([pt("under", 0.5, 0.5), pt("over", 0.5, 0.5)], (p) => (p.id === "over" ? 1 : 0), TOP, W, H);
    const [x, y] = [pr[0].x, pr[0].y];
    expect(pick(pr, x, y)?.p.id).toBe("over");
  });
});

describe("height per mode", () => {
  it("BPM over the range, clamped; none without BPM", () => {
    expect(zOf({ tags: [], bpm: "125" }, "bpm", [100, 150])).toBe(0.5);
    expect(zOf({ tags: [], bpm: 170 }, "bpm", [100, 150])).toBe(1);
    expect(zOf({ tags: [], bpm: 80 }, "bpm", [100, 150])).toBe(0);
    expect(zOf({ tags: [], bpm: null }, "bpm", [100, 150])).toBeNull();
  });
  it("energy e1–e5; none without an energy tag", () => {
    expect(zOf({ tags: ["e1"] }, "energy")).toBe(0);
    expect(zOf({ tags: ["house", "e3"] }, "energy")).toBe(0.5);
    expect(zOf({ tags: ["e5"] }, "energy")).toBe(1);
    expect(zOf({ tags: ["house"] }, "energy")).toBeNull();
  });
  it("rating ★1–★5, a queued rating first; none when unrated", () => {
    expect(zOf({ tags: [], rating: 1 }, "rating")).toBe(0);
    expect(zOf({ tags: [], rating: 5 }, "rating")).toBe(1);
    expect(zOf({ tags: [], rating: 2, pending: { rating: 4 } }, "rating")).toBe(0.75);
    expect(zOf({ tags: [], rating: 3, pending: { rating: 0 } }, "rating")).toBeNull();
    expect(zOf({ tags: [], rating: 0 }, "rating")).toBeNull();
    expect(zOf({ tags: [] }, "rating")).toBeNull();
  });
  it("labels the height axis per mode", () => {
    expect(zTicks("bpm", [100, 150])).toEqual([[0, "100"], [0.2, "110"], [0.4, "120"], [0.6, "130"], [0.8, "140"], [1, "150"]]);
    expect(zTicks("energy").map(([, l]) => l)).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(zTicks("rating").map(([t]) => t)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});

describe("set line", () => {
  const tracks: SetTrack[] = [
    { id: "m1", section: "middle", note: "" },
    { id: "o1", section: "opener", note: "" },
    { id: "gone", section: "opener", note: "" },
    { id: "m2", section: "middle", note: "" },
  ];
  const points = ["m1", "o1", "m2"].map((id, i) => pt(id, i / 3, i / 3));

  it("runs through the set's tracks section by section, numbered by place in the set", () => {
    const { stops } = setLine(tracks, points);
    expect(stops.map((s) => [s.n, s.p.id])).toEqual([[1, "o1"], [3, "m1"], [4, "m2"]]);
  });
  it("lists the tracks the map does not have, with their number", () => {
    expect(setLine(tracks, points).skipped).toEqual([{ n: 2, id: "gone" }]);
  });
});

describe("3D fit", () => {
  it("centres the cloud and zooms it to span 85% of the canvas on its tighter side", () => {
    const pts = [pt("a", 0.6, 0.6), pt("b", 0.9, 0.7)];
    const cam = fitCam(pts, () => 0, TOP, W, H);
    const [[ax, ay], [bx, by]] = pts.map((p) => project(p, 0, cam, W, H));
    expect(Math.max(Math.abs(bx - ax) / W, Math.abs(by - ay) / H)).toBeCloseTo(0.85);
    expect([(ax + bx) / 2, (ay + by) / 2]).toEqual([expect.closeTo(W / 2), expect.closeTo(H / 2)]);
    expect(cam.yaw).toBe(TOP.yaw);
  });
  it("zooms around the fitted centre", () => {
    const cam = fitCam([pt("a", 0.6, 0.6), pt("b", 0.9, 0.7)], () => 0, TOP, W, H);
    const mid = (k: number) => {
      const [[ax, ay], [bx, by]] = [pt("a", 0.6, 0.6), pt("b", 0.9, 0.7)].map((p) => project(p, 0, { ...cam, k }, W, H));
      return [(ax + bx) / 2, (ay + by) / 2];
    };
    expect(mid(cam.k * 1.5)).toEqual([expect.closeTo(W / 2), expect.closeTo(H / 2)]);
  });
  it("keeps the camera without points", () => {
    expect(fitCam([], () => 0, TOP, W, H)).toEqual(TOP);
  });
});

describe("set line labels", () => {
  it("keeps labels on their stop when they don't overlap", () => {
    const out = spreadLabels([{ x: 10, y: 10 }, { x: 100, y: 100 }], 8);
    expect(out.map((l) => [l.lx, l.ly])).toEqual([[10, 10], [100, 100]]);
  });
  it("moves a label off the others so no two overlap", () => {
    const out = spreadLabels([{ x: 50, y: 50 }, { x: 52, y: 50 }, { x: 50, y: 53 }], 8);
    expect([out[0].lx, out[0].ly]).toEqual([50, 50]);
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) expect(Math.hypot(out[i].lx - out[j].lx, out[i].ly - out[j].ly)).toBeGreaterThanOrEqual(16);
  });
});
