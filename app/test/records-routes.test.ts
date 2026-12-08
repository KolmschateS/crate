import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx, makeFixture, postJson, req, VOCAB } from "./fixture";
import * as wantlist from "@/app/api/wantlist/route";
import * as like from "@/app/api/wantlist/like/route";
import * as release from "@/app/api/discogs/release/[id]/route";
import * as vinyl from "@/app/api/vinyl/route";
import * as note from "@/app/api/vinyl/note/route";
import * as jobs from "@/app/api/jobs/route";
import { COLOR_HEX } from "@/lib/rekordbox";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
});

const calls = (): { argv: string[]; stdin: string }[] =>
  (existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c: { argv: string[] }) => c.argv[0] !== "vocab"); // all but the read-only vocabulary
const write = (name: string, data: unknown) => writeFileSync(fx.p(name), JSON.stringify(data));

const item = (artist: string, title: string, extra = {}) => ({
  artist, title, label: "L", catno: "C1", year: 2001, formats: ["Vinyl"], styles: ["Techno"], thumb: null, uri: "https://www.discogs.com/release/1", ...extra,
});
const tracks = (artist: string, ...titles: string[]) => titles.map((title, i) => ({ position: `A${i + 1}`, title, artist, remix: null }));

describe("wantlist", () => {
  it("is empty before the first sync", async () => {
    expect(await (await wantlist.GET()).json()).toEqual({ updatedAt: null, username: null, items: [] });
  });
  it("lists releases with likes, cached tracklists and have-it marks, sorted by artist", async () => {
    write("wantlist.json", {
      updatedAt: "2026-12-06T10:00:00Z", username: "dj",
      items: { 1: item("Bicep (2)", "Glue EP"), 2: item("A", "B"), 3: item("Zed", "Nothing") },
      likes: { 3: true },
    });
    write("releases.json", { 1: { id: 1, title: "Glue EP", artist: "Bicep", styles: [], tracks: tracks("Bicep", "Glue", "Other") } });
    const d = await (await wantlist.GET()).json();
    expect(d.username).toBe("dj");
    expect(d.items.map((i: { id: string }) => i.id)).toEqual(["2", "1", "3"]);
    const [a, bicep, zed] = d.items;
    expect(a).toMatchObject({ liked: false, have: "inbox", tracks: null }); // release title matches an inbox track
    expect(bicep.have).toBeNull(); // one of two tracks owned: not "in library"
    expect(bicep.tracks.map((t: { have: string | null }) => t.have)).toEqual(["library", null]);
    expect(zed).toMatchObject({ liked: true, have: null });
  });
  it("marks a release in library only when every cached track is", async () => {
    write("wantlist.json", { updatedAt: "2026-12-06T10:00:00Z", items: { 1: item("Bicep", "Glue EP") } });
    write("releases.json", { 1: { id: 1, title: "Glue EP", artist: "Bicep", styles: [], tracks: tracks("Bicep", "Glue") } });
    expect((await (await wantlist.GET()).json()).items[0].have).toBe("library");
  });
});

describe("wantlist like", () => {
  const put = (body: unknown) => like.PUT(postJson("/api/wantlist/like", body, {}, "PUT"));
  it("pipes {id, liked} to crate wantlist-like", async () => {
    const r = await put({ id: "3", liked: true, extra: 1 });
    expect(await r.json()).toEqual({ ok: true });
    expect(calls()[0].argv[0]).toBe("wantlist-like");
    expect(JSON.parse(calls()[0].stdin)).toEqual({ id: "3", liked: true });
  });
  it("rejects a bad body without calling the engine", async () => {
    for (const b of [{ id: 3, liked: true }, { id: "3" }, { id: "x".repeat(21), liked: false }]) expect((await put(b)).status).toBe(400);
    expect(calls()).toEqual([]);
  });
});

describe("discogs release", () => {
  const get = (id: string) => release.GET(req(`/api/discogs/release/${id}`), ctx({ id }));
  const post = (id: string) => release.POST(postJson(`/api/discogs/release/${id}`, {}), ctx({ id }));
  it("serves a cached tracklist without calling the engine", async () => {
    write("releases.json", { 7: { id: 7, title: "T", artist: "A", styles: [], tracks: [] } });
    expect(await (await get("7")).json()).toMatchObject({ id: 7, title: "T" });
    expect(await (await post("7")).json()).toMatchObject({ id: 7, title: "T" });
    expect(calls()).toEqual([]);
  });
  it("never fetches on a GET", async () => {
    expect((await get("8")).status).toBe(404);
    expect(calls()).toEqual([]);
  });
  it("guards the fetching POST", async () => {
    const foreign = release.POST(postJson("/api/discogs/release/8", {}, { origin: "https://evil.example" }), ctx({ id: "8" }));
    expect((await foreign).status).toBe(403);
    expect(calls()).toEqual([]);
  });
  it("fetches an uncached release through crate discogs-release", async () => {
    const r = await post("8");
    expect(r.status).toBe(200);
    expect((await r.json()).id).toBe(8);
    expect(calls()[0].argv.slice(0, 1).concat(calls()[0].argv.slice(-1))).toEqual(["discogs-release", "8"]);
  });
  it("400s a non-numeric id and 502s an engine error", async () => {
    expect((await get("1;rm")).status).toBe(400);
    process.env.FAKE_CRATE_FAIL = "1";
    try {
      expect((await post("9")).status).toBe(502);
    } finally {
      delete process.env.FAKE_CRATE_FAIL;
    }
  });
});

describe("vinyl", () => {
  it("lists records with notes, cached tracks and the default families as hex colours", async () => {
    write("vinyl.json", { updatedAt: "x", items: { 1: item("B", "Two", { folder: "Booth" }), 2: item("A", "One") }, notes: { 1: { family: "house" }, 9: { note: "sold" } } });
    write("releases.json", { 2: { id: 2, title: "One", artist: "A", styles: [], tracks: tracks("A", "Tune") } });
    const d = await (await vinyl.GET()).json();
    expect(d.families[0]).toEqual({ name: "house", symbol: "▲", color: COLOR_HEX.Yellow });
    expect(d.families.map((f: { name: string }) => f.name)).toEqual(Object.keys(VOCAB.families));
    expect(d.items.map((i: { id: string }) => i.id)).toEqual(["2", "1"]);
    expect(d.items[0]).toMatchObject({ note: {}, tracks: [{ position: "A1", title: "Tune" }] });
    expect(d.items[1]).toMatchObject({ folder: "Booth", note: { family: "house" }, tracks: null });
  });
  it("exposes the tag vocabulary, per-record family counts from its tracks and the Discogs condition", async () => {
    write("rekordbox.json", { tracks: {}, tags: { family: ["house", "techno"], style: ["deep"] } });
    const n = { tracks: { A1: { tags: ["house", "deep"] }, A2: { tags: ["house", "techno"] }, B1: { bpm: "120" } } };
    write("vinyl.json", { updatedAt: "x", items: { 1: item("A", "One", { condition: { media: "Mint (M)", sleeve: null }, discogsNotes: "hi" }) }, notes: { 1: n } });
    const d = await (await vinyl.GET()).json();
    expect(d.tags.family).toEqual(["house", "techno"]);
    expect(d.tags.energy).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(d.tagSets).toEqual(VOCAB.tagSets);
    expect(d.items[0]).toMatchObject({ families: { house: 2, techno: 1 }, condition: { media: "Mint (M)", sleeve: null }, discogsNotes: "hi" });
  });
  it("passes the frozen compass for the fingerprints, null before crate compass ran", async () => {
    expect((await (await vinyl.GET()).json()).compass).toBeNull();
    const c = { version: 1, createdAt: "x", angles: { house: 0 }, kind: { house: "family" } };
    write("compass.json", c);
    expect((await (await vinyl.GET()).json()).compass).toEqual(c);
  });
  it("reads the engine's families from settings, Rekordbox colour names as hex", async () => {
    const s = JSON.parse(readFileSync(fx.p("settings.json"), "utf8"));
    write("settings.json", { ...s, families: { dub: { color: "Green", symbol: "◇" } } });
    expect((await (await vinyl.GET()).json()).families).toEqual([{ name: "dub", symbol: "◇", color: COLOR_HEX.Green }]);
  });
});

describe("vinyl note", () => {
  const put = (body: unknown) => note.PUT(postJson("/api/vinyl/note", body, {}, "PUT"));
  const good = { family: "house", styles: ["Deep House"], rpm: { A: 33, B: 45 }, tracks: { A1: { bpm: "124", key: "8A", star: true, tags: ["house", "e3"] } }, note: "warm" };
  it("pipes only the known note fields to crate vinyl-note", async () => {
    const r = await put({ id: "1", note: { ...good, junk: 1 } });
    expect(await r.json()).toEqual({ ok: true });
    expect(calls()[0].argv[0]).toBe("vinyl-note");
    expect(JSON.parse(calls()[0].stdin)).toEqual({ id: "1", note: good });
  });
  it("accepts empty BPM/key, one decimal and standard key notation", async () => {
    expect((await put({ id: "1", note: { tracks: { A1: { bpm: "", key: "" }, A2: { bpm: "124.5", key: "F#m" } } } })).status).toBe(200);
  });
  it("accepts an empty note", async () => {
    expect((await put({ id: "1", note: {} })).status).toBe(200);
  });
  it("accepts a track without a Discogs position (Tag tab id vinyl:<rid>:)", async () => {
    expect((await put({ id: "1", note: { tracks: { "": { tags: ["house"] } } } })).status).toBe(200);
  });
  it("keeps a note whose untouched old values are invalid: drops them and says so", async () => {
    write("vinyl.json", { updatedAt: "x", items: {}, notes: { 1: { tracks: { A1: { bpm: 124, key: "xx", tags: ["house"] }, A2: { key: "H" } } } } });
    const r = await put({ id: "1", note: { tracks: { A1: { bpm: 124, key: "xx", tags: ["house", "e3"] }, A2: { key: "H", star: true } } } });
    expect(r.status).toBe(200);
    expect((await r.json()).dropped).toEqual(["A1 key xx", "A2 key H"]);
    expect(JSON.parse(calls()[0].stdin).note).toEqual({ tracks: { A1: { bpm: "124", tags: ["house", "e3"] }, A2: { star: true } } });
  });
  it("still rejects an invalid value the DJ changed", async () => {
    write("vinyl.json", { updatedAt: "x", items: {}, notes: { 1: { tracks: { A1: { key: "xx" } } } } });
    expect((await put({ id: "1", note: { tracks: { A1: { key: "yy" } } } })).status).toBe(400);
    expect(calls()).toEqual([]);
  });
  it("rejects bad fields without calling the engine", async () => {
    for (const n of [
      { rpm: { A: 40 } }, { rpm: { side: 33 } }, { styles: "Techno" }, { styles: ["x".repeat(41)] },
      { tracks: { A1: { bpm: 124 } } }, { tracks: { A1: { star: "yes" } } }, { note: "x".repeat(301) }, { family: 3 },
      { tracks: { A1: { tags: "house" } } }, { tracks: { A1: { bpm: "59" } } }, { tracks: { A1: { bpm: "201" } } }, { tracks: { A1: { bpm: "12x" } } },
      { tracks: { A1: { bpm: "124.55" } } }, { tracks: { A1: { key: "13A" } } }, { tracks: { A1: { key: "H" } } }, { tracks: { A1: { tags: ["x".repeat(41)] } } }, { tracks: { A1: { tags: Array(31).fill("a") } } },
    ]) expect((await put({ id: "1", note: n })).status).toBe(400);
    expect((await put({ id: 1, note: {} })).status).toBe(400);
    expect(calls()).toEqual([]);
  });
});

describe("sync jobs", () => {
  it("runs crate discogs-wants and discogs-collection as jobs", async () => {
    for (const type of ["wantlist", "vinyl"]) {
      const r = await jobs.POST(postJson("/api/jobs", { type }));
      expect(r.status).toBe(202);
      await new Promise((ok) => setTimeout(ok, 400));
    }
    expect(calls().map((c) => c.argv[0])).toEqual(["discogs-wants", "discogs-collection"]);
  });
});
