import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx, makeFixture, postJson, req } from "./fixture";
import * as map from "@/app/api/sound/map/route";
import * as library from "@/app/api/library/route";
import * as jobs from "@/app/api/jobs/route";
import * as job from "@/app/api/jobs/[id]/route";
import { COLOR_HEX } from "@/lib/rekordbox";
import { GREY, bpmScale, colourBy, colourOf, inBox, inBpm, pointInfo, nearest, toScreen, zoomAt, type View } from "@/lib/spectrum";

const W = 400, H = 300;
const ID: View = { k: 1, x: 0, y: 0 };

describe("spectrum maths", () => {
  it("puts 0..1 points inside the padded canvas", () => {
    const [x0, y0] = toScreen({ x: 0, y: 0 }, ID, W, H);
    const [x1, y1] = toScreen({ x: 1, y: 1 }, ID, W, H);
    expect(x0).toBeGreaterThan(0);
    expect(y0).toBeGreaterThan(0);
    expect([W - x1, H - y1]).toEqual([x0, y0]);
  });
  it("zooms around the cursor: the point under it stays put", () => {
    const p = { x: 0.3, y: 0.6 };
    const [cx, cy] = toScreen(p, ID, W, H);
    const v = zoomAt(ID, cx, cy, 2.5);
    expect(v.k).toBe(2.5);
    const [sx, sy] = toScreen(p, v, W, H);
    expect(sx).toBeCloseTo(cx);
    expect(sy).toBeCloseTo(cy);
  });
  it("keeps the zoom between 1 and 40", () => {
    expect(zoomAt(ID, 10, 10, 0.5).k).toBe(1);
    expect(zoomAt({ k: 30, x: 0, y: 0 }, 10, 10, 2).k).toBe(40);
  });
  it("box-selects the points inside a screen rectangle under zoom and pan, whichever corner it starts from", () => {
    const pts = [{ id: "a", x: 0.5, y: 0.5 }, { id: "b", x: 0.52, y: 0.51 }, { id: "c", x: 0.6, y: 0.5 }, { id: "d", x: 0.1, y: 0.9 }];
    const v = { ...zoomAt(ID, 200, 150, 4), x: zoomAt(ID, 200, 150, 4).x - 30 }; // zoomed, then panned left
    const [ax, ay] = toScreen(pts[0], v, W, H);
    const [bx, by] = toScreen(pts[1], v, W, H);
    const [cx] = toScreen(pts[2], v, W, H);
    expect(cx - bx).toBeGreaterThan(20); // c is clearly outside once zoomed
    const box = (a: [number, number], b: [number, number]) => inBox(pts, a, b, v, W, H).map((p) => p.id);
    expect(box([ax - 2, ay - 2], [bx + 2, by + 2])).toEqual(["a", "b"]);
    expect(box([bx + 2, by + 2], [ax - 2, ay - 2])).toEqual(["a", "b"]);
    expect(box([0, 0], [1, 1])).toEqual([]);
  });
  it("finds the nearest point within a few pixels, or none", () => {
    const pts = [{ id: "a", x: 0.5, y: 0.5 }, { id: "b", x: 0.55, y: 0.5 }];
    const [bx, by] = toScreen(pts[1], ID, W, H);
    expect(nearest(pts, bx + 2, by - 1, ID, W, H)?.id).toBe("b");
    expect(nearest(pts, 5, 5, ID, W, H)).toBeNull();
  });
});

describe("spectrum colours", () => {
  const families = { techno: { color: "Blue", symbol: "●" }, house: { color: "Yellow", symbol: "▲" } };
  it("colours by the first family, grey without one", () => {
    expect(colourOf({ families: ["house", "techno"], tags: [] }, families, null)[0]).toBe(COLOR_HEX.Yellow);
    expect(colourOf({ families: [], tags: ["deep"] }, families, null)[0]).toBe(GREY);
  });
  it("greys out everything but the highlighted tag", () => {
    const [on, onAlpha] = colourOf({ families: ["techno"], tags: ["techno", "deep"] }, families, "deep");
    const [off, offAlpha] = colourOf({ families: ["techno"], tags: ["techno"] }, families, "deep");
    expect(on).toBe(COLOR_HEX.Blue);
    expect(off).toBe(GREY);
    expect(offAlpha).toBeLessThan(onAlpha);
  });
  it("colours by BPM on a gradient, unknown BPM faint grey", () => {
    const slow = colourBy({ tags: [], bpm: 100 }, "bpm"), mid = colourBy({ tags: [], bpm: "125" }, "bpm"), fast = colourBy({ tags: [], bpm: 150 }, "bpm");
    expect(new Set([slow[0], mid[0], fast[0]]).size).toBe(3);
    expect(colourBy({ tags: [], bpm: 90 }, "bpm")[0]).toBe(slow[0]); // clamped
    expect(colourBy({ tags: [], bpm: null }, "bpm")).toEqual([GREY, 0.15]);
  });
  it("spreads the BPM gradient over the filtered range", () => {
    expect(bpmScale("", "")).toEqual([100, 150]);
    expect(bpmScale("120", "130")).toEqual([120, 130]);
    expect(bpmScale("160", "")).toEqual([160, 210]);
    expect(bpmScale("", "90")).toEqual([40, 90]);
    const range = bpmScale("120", "130");
    expect(colourBy({ tags: [], bpm: 120 }, "bpm", range)[0]).toBe(colourBy({ tags: [], bpm: 100 }, "bpm")[0]);
    expect(colourBy({ tags: [], bpm: 130 }, "bpm", range)[0]).toBe(colourBy({ tags: [], bpm: 150 }, "bpm")[0]);
    expect(colourBy({ tags: [], bpm: 124 }, "bpm", [124, 124])[1]).toBe(0.9);
    expect(colourBy({ tags: [], bpm: 124 }, "bpm", [124, 124])[0]).not.toMatch(/NaN/);
  });
  it("colours by energy, one colour per level", () => {
    const cs = [1, 2, 3, 4, 5].map((e) => colourBy({ tags: [`e${e}`] }, "energy")[0]);
    expect(new Set(cs).size).toBe(5);
    expect(colourBy({ tags: ["house"] }, "energy")).toEqual([GREY, 0.15]);
  });
});

describe("spectrum hover and BPM filter", () => {
  it("names BPM, Camelot key and energy", () => {
    expect(pointInfo({ tags: ["house", "e4"], bpm: "124.5", key: "Am" })).toBe("124.5 BPM · 8A · e4");
    expect(pointInfo({ tags: [], bpm: null, key: null })).toBe("");
  });
  it("keeps points inside the BPM range; an open end is no limit", () => {
    expect(inBpm({ bpm: 124 }, "120", "130")).toBe(true);
    expect(inBpm({ bpm: "119" }, "120", "")).toBe(false);
    expect(inBpm({ bpm: 140 }, "", "130")).toBe(false);
    expect(inBpm({ bpm: null }, "120", "")).toBe(false);
    expect(inBpm({ bpm: null }, "", "")).toBe(true);
  });
});

describe("map route", () => {
  let fx: ReturnType<typeof makeFixture>;
  const write = (name: string, data: unknown) => writeFileSync(fx.p(name), JSON.stringify(data));
  beforeEach(() => {
    fx = makeFixture();
    write("rekordbox.json", {
      updatedAt: "2026-12-06T09:00:00Z", source: "master.db",
      tracks: { r1: { path: fx.p("library/Techno/x.aiff"), title: null, artist: null, bpm: 131.9, key: "1A", genre: null, rating: 4, exists: true, myTags: ["techno", "deep"] } },
      tags: { family: ["techno", "house"], style: ["deep"] },
      families: { techno: { color: "Blue", symbol: "●" }, house: { color: "Yellow", symbol: "▲" } },
    });
    write("rekordbox-queue.json", { r1: { myTags: { add: ["house"], remove: [] } } });
    write("vinyl.json", { updatedAt: "2026-12-06T10:00:00Z", items: { 7: { artist: "V", title: "Rec" } }, notes: { 7: { tracks: { A1: { tags: ["house"], bpm: "124", key: "8A" } } } } });
    write("releases.json", { 7: { id: 7, title: "Rec", artist: "V", styles: [], tracks: [{ position: "A1", title: "Side Track", artist: "V2", remix: null }] } });
  });
  const get = async (qs: string) => map.GET(req(`/api/sound/map?${qs}`));

  it("joins the cached points with display info and drops ids it no longer knows", async () => {
    write("map-tags.json", { key: "k", method: "umap", points: [
      { id: "l1", x: 0.1, y: 0.2 }, { id: "t1", x: 0.3, y: 0.4 }, { id: "vinyl:7:A1", x: 0.5, y: 0.6 }, { id: "gone", x: 1, y: 1 },
    ] });
    const d = await (await get("mode=tags")).json();
    expect(d.families).toMatchObject({ techno: { color: "Blue" } });
    expect(d.tags.family).toEqual(["techno", "house"]);
    expect(d.points).toEqual([
      { id: "l1", x: 0.1, y: 0.2, kind: "digital", scope: "library", artist: "Charlotte de Witte", title: "Selected", bpm: 132, key: "8A",
        tags: ["techno", "deep", "house"], families: ["techno", "house"], rbId: "r1", myTags: ["techno", "deep"], rating: 4,
        pending: { myTags: { add: ["house"], remove: [] } } },
      { id: "t1", x: 0.3, y: 0.4, kind: "digital", scope: "inbox", artist: "A", title: "B", tags: [], families: [] },
      { id: "vinyl:7:A1", x: 0.5, y: 0.6, kind: "vinyl", scope: "vinyl", artist: "V2", title: "Side Track", bpm: "124", key: "8A",
        tags: ["house"], families: ["house"], release: "7", position: "A1" },
    ]);
  });
  it("is empty before the first map", async () => {
    expect((await (await get("mode=sound")).json()).points).toEqual([]);
  });
  it("rejects an unknown mode", async () => {
    expect((await get("mode=loud")).status).toBe(400);
  });
});

describe("map job and one library track", () => {
  let fx: ReturnType<typeof makeFixture>;
  beforeEach(() => {
    fx = makeFixture();
    process.env.FAKE_CRATE_LOG = fx.p("calls.log");
  });
  const calls = (): { argv: string[] }[] =>
    existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

  it("runs crate map with the mode as an engine job", async () => {
    const r = await jobs.POST(postJson("/api/jobs", { type: "map", key: "tags" }));
    expect(r.status).toBe(202);
    const { id } = await r.json();
    for (let i = 0; i < 100; i++) {
      const j = await (await job.GET(req(`/api/jobs/${id}`), ctx({ id }))).json();
      if (j.status !== "running") break;
      await new Promise((res) => setTimeout(res, 30));
    }
    const argv = calls()[0].argv;
    expect([argv[0], ...argv.slice(-2)]).toEqual(["map", "--mode", "tags"]);
  });
  it("rejects a map job without a known mode", async () => {
    for (const key of [undefined, "loud"]) expect((await jobs.POST(postJson("/api/jobs", { type: "map", key }))).status).toBe(400);
  });
  it("returns one library track by id", async () => {
    const d = await (await library.GET(req("/api/library?id=l3"))).json();
    expect(d.tracks.map((t: { id: string }) => t.id)).toEqual(["l3"]);
  });
});
