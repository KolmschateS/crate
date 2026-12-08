import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeFixture, postJson, req } from "./fixture";
import * as library from "@/app/api/library/route";
import * as views from "@/app/api/views/route";

let fx: ReturnType<typeof makeFixture>;
const rb = (path: string, over: Record<string, unknown> = {}) =>
  ({ path, title: null, artist: null, bpm: null, key: null, genre: null, rating: 0, exists: true, ...over });

beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
  writeFileSync(fx.p("rekordbox.json"), JSON.stringify({
    updatedAt: "2026-12-06T09:00:00Z", source: "master.db",
    tracks: {
      r1: rb(fx.p("library/Techno/x.aiff"), { myTags: ["techno", "hypnotic", "e4"], rating: 4, added: "2026-12-01", updated: "2026-12-02T10:00:00" }),
      r2: rb(fx.p("library/l2.aiff"), { myTags: ["techno", "deep", "e4"], rating: 2, added: "2026-11-01", updated: "2026-12-05T10:00:00" }),
      r4: rb(fx.p("library/l4.aiff"), { bpm: 125, key: "9A", myTags: ["house", "hypnotic", "e2"], rating: 5, added: "2026-12-03", updated: "2026-11-01T10:00:00" }),
    },
    tags: { family: ["techno", "house"], style: ["hypnotic", "deep"], use: ["e1", "e2", "e3", "e4", "e5"] },
    families: { house: { color: "Yellow", symbol: "▲" }, techno: { color: "Blue", symbol: "●" } },
    playlists: [
      { id: "f1", name: "02 Gigs", parentId: "root", kind: "folder", seq: 3, trackIds: [] },
      { id: "f2", name: "spatkauf", parentId: "f1", kind: "folder", seq: 1, trackIds: [] },
      { id: "p1", name: "set", parentId: "f2", kind: "list", seq: 1, trackIds: ["r1"] },
      { id: "p2", name: "warmup", parentId: "f1", kind: "list", seq: 2, trackIds: ["r4", "r1"] },
      { id: "s1", name: "Unprocessed", parentId: "f1", kind: "smart", seq: 3, trackIds: [] },
      { id: "p3", name: "00 Inbox", parentId: "root", kind: "list", seq: 1, trackIds: ["r2"] },
    ],
  }));
  // l4's energy moves from e2 to e3 in the queue: filters and sorts use the queued tags.
  writeFileSync(fx.p("rekordbox-queue.json"), JSON.stringify({ r4: { myTags: { add: ["e3"], remove: ["e2"] } } }));
});
afterEach(() => { delete process.env.FAKE_CRATE_LOG; });

const get = async (qs: string) => (await library.GET(req("/api/library?" + qs))).json();
const ids = async (qs: string) => (await get(qs)).tracks.map((t: { id: string }) => t.id);

describe("library browser filters", () => {
  it("ORs tags within a group and ANDs across groups", async () => {
    expect(await ids("tag=family:techno&sort=artist")).toEqual(["l2", "l1"]);
    expect(await ids("tag=style:hypnotic&tag=style:deep&sort=artist")).toEqual(["l2", "l4", "l1"]);
    expect(await ids("tag=style:hypnotic&tag=style:deep&tag=family:techno&sort=artist")).toEqual(["l2", "l1"]);
    expect(await ids("tag=family:techno&tag=style:hypnotic&tag=energy:e4")).toEqual(["l1"]);
  });
  it("counts each group's options over the result of the other groups' filters", async () => {
    const f = (await get("tag=family:techno&tag=style:hypnotic")).facets;
    expect(f.tags.family).toEqual({ techno: 1, house: 1 });
    expect(f.tags.style).toEqual({ hypnotic: 1, deep: 1 });
    expect(f.tags.energy).toEqual({ e1: 0, e2: 0, e3: 0, e4: 1, e5: 0 });
    expect(Object.keys(f.tags)).toEqual(["family", "style", "use", "energy", "mood", "mix"]);
  });
  it("filters a BPM range, open at either end, and returns the range of the other filters' result", async () => {
    expect(await ids("bpm=128-130&sort=bpm")).toEqual(["l3", "l2"]);
    expect(await ids("bpm=131-")).toEqual(["l1"]);
    expect((await get("bpm=131-&tag=family:techno")).facets.bpm).toEqual({ min: 130, max: 132 });
  });
  it("filters a Camelot key, with its ±1 neighbours when compatible, and counts keys", async () => {
    expect(await ids("key=8A")).toEqual(["l1"]);
    expect(await ids("key=8A&compat=1&sort=key")).toEqual(["l1", "l4"]);
    expect((await get("key=8A")).facets.key).toEqual({ "8A": 1, "5A": 1, "2A": 1, "9A": 1 });
  });
  it("reads any key notation: the stored Camelot, else the engine's key table", async () => {
    const lib = JSON.parse(readFileSync(fx.p("library.json"), "utf8"));
    lib.tracks.l3.key = "1m"; // Open Key for 8A, indexed before the engine stored `camelot`
    lib.tracks.l2 = { ...lib.tracks.l2, key: "F#m", camelot: "8A" };
    writeFileSync(fx.p("library.json"), JSON.stringify(lib));
    expect(await ids("key=8A&sort=artist")).toEqual(["l2", "l3", "l1"]);
    expect((await get("key=8A")).facets.key).toEqual({ "8A": 3, "9A": 1 });
    expect((await get("id=l3")).tracks[0]).toMatchObject({ key: "1m", camelot: "8A" });
  });
  it("filters rating at least n and counts each threshold", async () => {
    expect(await ids("rating=4&sort=artist")).toEqual(["l4", "l1"]);
    expect((await get("")).facets.rating).toEqual({ 1: 3, 2: 3, 3: 2, 4: 2, 5: 1 });
  });
  it("filters formats and verdicts as OR lists with counts", async () => {
    expect((await get("format=AIFF,MP3 320")).total).toBe(4);
    expect((await get("verdict=ok")).facets.verdict).toEqual({ ok: 2, suspect: 1, broken: 1 });
    expect((await get("verdict=ok")).facets.format).toEqual({ AIFF: 2 });
  });
  it("filters in Rekordbox yes/no and counts both", async () => {
    expect(await ids("rekordbox=in&sort=artist")).toEqual(["l2", "l4", "l1"]);
    expect((await get("")).facets.rekordbox).toEqual({ in: 3, "not-imported": 1, untagged: 0 });
  });
  it("no longer filters on the file genre; q still finds it", async () => {
    expect((await get("genre=Electronica")).total).toBe(4);
    expect(await ids("q=electronica")).toEqual(["l3"]);
  });
});

describe("library browser folders", () => {
  it("filters a folder to all its descendants' tracks", async () => {
    expect(await ids("playlist=f1&sort=artist")).toEqual(["l4", "l1"]);
    expect(await ids("playlist=f2")).toEqual(["l1"]);
    expect(await ids("playlist=s1")).toEqual([]);
  });
  it("returns the tree without track ids and counts per playlist over the other filters", async () => {
    const d = await get("tag=family:techno&playlist=p3");
    expect(d.playlists[0]).toEqual({ id: "f1", name: "02 Gigs", parentId: "root", kind: "folder", seq: 3 });
    expect(d.facets.playlists).toEqual({ f1: 1, f2: 1, p1: 1, p2: 1, s1: 0, p3: 1 });
  });
});

describe("library browser sorting", () => {
  it("sorts newest added first by default, undated last", async () => {
    expect(await ids("")).toEqual(["l4", "l1", "l2", "l3"]);
    expect(await ids("sort=added&dir=asc")).toEqual(["l2", "l1", "l4", "l3"]);
  });
  it("sorts by last change, queued edits newest", async () => {
    expect(await ids("sort=updated&dir=desc")).toEqual(["l4", "l2", "l1", "l3"]);
  });
  it("sorts keys in Camelot order and energy by the tag set's order", async () => {
    expect(await ids("sort=key")).toEqual(["l3", "l2", "l1", "l4"]);
    expect(await ids("sort=energy")).toEqual(["l4", "l1", "l2", "l3"]);
    expect(await ids("sort=rating&dir=desc")).toEqual(["l4", "l1", "l2", "l3"]);
  });
});

describe("saved views", () => {
  const calls = (): { argv: string[]; stdin: string }[] =>
    (existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c: { argv: string[] }) => c.argv[0] !== "vocab"); // all but the read-only vocabulary
  const body = { name: "Peak techno", filters: { tags: { family: ["techno"] } }, sort: { key: "bpm", dir: "desc" }, exportToRekordbox: false };

  it("lists views.json, empty before the first save", async () => {
    expect(await (await views.GET()).json()).toEqual({ views: {} });
    writeFileSync(fx.p("views.json"), JSON.stringify({ views: { a: { name: "A" } } }));
    expect(await (await views.GET()).json()).toEqual({ views: { a: { name: "A" } } });
  });
  it("stores a view through crate view with normalised filters and no track ids", async () => {
    const r = await views.POST(postJson("/api/views", { ...body, id: "peak" }));
    expect(r.status).toBe(200);
    const [call] = calls();
    expect(call.argv).toEqual(["view", "--settings", fx.p("settings.json")]);
    const sent = JSON.parse(call.stdin);
    expect(sent.id).toBe("peak");
    expect(sent.view).toMatchObject({ name: "Peak techno", sort: { key: "bpm", dir: "desc" }, exportToRekordbox: false, trackIds: [] });
    expect(sent.view.filters).toMatchObject({ tags: { family: ["techno"] }, bpm: [null, null], rating: 0 });
    expect(typeof sent.view.updatedAt).toBe("string");
  });
  it("snapshots the library ids of its Rekordbox tracks in the view's order when it is exported", async () => {
    await views.POST(postJson("/api/views", { ...body, id: "peak", exportToRekordbox: true }));
    expect(JSON.parse(calls()[0].stdin).view.trackIds).toEqual(["l1", "l2"]);
  });
  it("gives a new view an id", async () => {
    const d = await (await views.POST(postJson("/api/views", body))).json();
    expect(d.id).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(JSON.parse(calls()[0].stdin).id).toBe(d.id);
  });
  it("deletes a view", async () => {
    expect((await views.DELETE(postJson("/api/views", { id: "peak" }, {}, "DELETE"))).status).toBe(200);
    expect(JSON.parse(calls()[0].stdin)).toEqual({ id: "peak", view: null });
  });
  it("rejects bad views without calling the engine", async () => {
    for (const b of [{ ...body, name: "" }, { ...body, name: 5 }, { ...body, filters: [] }, { ...body, id: "../x" }, { ...body, sort: { key: "nope", dir: "asc" } }]) {
      expect((await views.POST(postJson("/api/views", b))).status).toBe(400);
    }
    expect(calls()).toEqual([]);
  });
});

describe("library tracks by id", () => {
  const post = (body: unknown) => library.POST(postJson("/api/library", body));
  it("returns the tracks in the order asked, a repeated id twice, unknown ids left out", async () => {
    const d = await (await post({ ids: ["l4", "nope", "l1", "l4"] })).json();
    expect(d.tracks.map((t: { id: string }) => t.id)).toEqual(["l4", "l1", "l4"]);
    expect(d.tracks[0].rbId).toBe("r4");
    expect(d.tracks[0].pending).toEqual({ myTags: { add: ["e3"], remove: ["e2"] } });
  });
  it("finds tracks by Rekordbox content id, in that order", async () => {
    const d = await (await post({ rbIds: ["r4", "r9", "r1"] })).json();
    expect(d.tracks.map((t: { id: string }) => t.id)).toEqual(["l4", "l1"]);
  });
  it("rejects a body without a list of ids", async () => {
    for (const b of [{}, { ids: "l1" }, { ids: [1] }, { ids: Array(20001).fill("l1") }, { rbIds: [2] }]) expect((await post(b)).status).toBe(400);
  });
});
