import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { makeFixture, postJson, req } from "./fixture";
import * as sets from "@/app/api/sets/route";
import * as jobs from "@/app/api/jobs/route";
import * as gigRoute from "@/app/api/gig/route";
import { getJob } from "@/lib/server/jobs";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
});

const calls = (): { argv: string[]; stdin: string }[] =>
  (existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c: { argv: string[] }) => c.argv[0] !== "vocab"); // all but the read-only vocabulary

const node = (id: string, name: string, parentId: string, kind: string, trackIds: string[] = []) => ({ id, name, parentId, kind, seq: 1, trackIds, locked: false, pending: false });

describe("sets", () => {
  it("gives the info of asked-for tracks without the engine", async () => {
    writeFileSync(fx.p("rekordbox.json"), JSON.stringify({
      updatedAt: "x", source: "x", families: { techno: { color: "Blue", symbol: "●" } },
      tracks: { 9: { path: fx.p("library/Techno/x.aiff"), title: "Selected", artist: "C", bpm: 132, key: "Am", genre: null, rating: 3, exists: true, myTags: ["techno", "e4"] } },
    }));
    const d = await (await sets.GET(req("/api/sets?ids=l1,l2"))).json();
    expect(d.tracks.l1).toEqual({ artist: "Charlotte de Witte", title: "Selected", bpm: 132, key: "8A", energy: 4, family: "techno", tags: ["techno", "e4"], duration: 300, rbId: "9" });
    expect(d.tracks.l2).toMatchObject({ title: "Higher", energy: null, rbId: null });
    expect(d.families.techno.symbol).toBe("●");
    expect(d.sets).toEqual({});
    expect(calls()).toEqual([]);
  });
  it("lists the gig folders in 02 Gigs from the playlist tree, tracks as library ids in play order", async () => {
    writeFileSync(fx.p("rekordbox.json"), JSON.stringify({
      updatedAt: "x", source: "x", tracks: { 9: { path: fx.p("library/Techno/x.aiff"), title: "Selected", exists: true, myTags: [] } },
    }));
    writeFileSync(fx.p("playlists-view.json"), JSON.stringify({ nodes: [
      node("g", "02 Gigs", "root", "folder"), node("f", "2026-12-12 Paradiso", "g", "folder"), node("o", "opener", "f", "list", ["9", "77"]),
      node("x", "Other", "root", "list", ["9"]),
    ], tracks: {}, pending: 0, conflicts: [], recentlyDeleted: [] }));
    const d = await (await sets.GET(req("/api/sets"))).json();
    expect(d.sets).toEqual({ f: { name: "2026-12-12 Paradiso", tracks: [{ id: "l1", section: "opener" }] } });
    expect(d.tracks.l1.title).toBe("Selected");
  });
});

describe("the old sets", () => {
  it("are gone from the engine, the routes and the jobs", async () => {
    expect("PUT" in sets).toBe(false);
    expect((await jobs.POST(postJson("/api/jobs", { type: "setExport", key: "s1" }))).status).toBe(400);
  });
  it("redirect /sets to the library with a notice", async () => {
    const page = (await import("@/app/sets/page")).default;
    expect(() => page()).toThrow(expect.objectContaining({ digest: expect.stringContaining("/library?from=sets") }));
  });
});

describe("gig maker", () => {
  const wait = async (id: string) => {
    for (let i = 0; i < 50 && getJob(id)?.status === "running"; i++) await new Promise((ok) => setTimeout(ok, 50));
    return getJob(id)!;
  };
  it("reads a description with Claude (no tools, no MCP) and checks its constraints with the engine", async () => {
    process.env.CLAUDE_CMD = path.join(__dirname, "fake-claude.mjs");
    process.env.FAKE_CLAUDE_LOG = fx.p("claude.log");
    writeFileSync(fx.p("gig-prompt.md"), "Make constraints.");
    try {
      const r = await jobs.POST(postJson("/api/jobs", { type: "gigparse", key: "1h opening, deep" }));
      expect(r.status).toBe(202);
      const job = await wait((await r.json()).id);
      expect(job).toMatchObject({ status: "done", result: { constraints: { name: "Opening", durationMin: 60 } } });
      const c = JSON.parse(readFileSync(fx.p("claude.log"), "utf8"));
      expect(c.argv.slice(2)).toEqual(["--tools", "", "--strict-mcp-config"]);
      expect(c.argv[1]).toContain("1h opening, deep");
      expect(c.argv[1]).toContain('"gigs"');
      expect(c.cwd).not.toBe(fx.dir);
      expect(calls().map((x) => x.argv[0])).toEqual(["gig-context", "gig-check"]);
      expect(JSON.parse(calls()[1].stdin)).toEqual({ name: "Opening", durationMin: 60, bpm: { start: 122, end: 126 } });
    } finally {
      delete process.env.CLAUDE_CMD;
    }
  });
  it("needs a description of at most 1000 characters", async () => {
    for (const key of [undefined, "", "x".repeat(1001)]) expect((await jobs.POST(postJson("/api/jobs", { type: "gigparse", key }))).status).toBe(400);
  });
  it("shows the context and plans a gig for a playlist folder through the engine", async () => {
    expect((await (await gigRoute.GET(req("/api/gig"))).json()).gigs).toEqual([{ name: "spatkauf", date: "2026-10-03" }]);
    const body = { constraints: { durationMin: 60, bpm: { start: 122, end: 126 } }, id: "tmp:abc", description: "1h opening" };
    const r = await gigRoute.POST(postJson("/api/gig", { ...body, junk: 1 }));
    expect((await r.json()).rows[0]).toMatchObject({ id: "l1", rbId: "9", section: "opener" });
    expect(JSON.parse(calls().at(-1)!.stdin)).toEqual(body);
    const bad = await gigRoute.POST(postJson("/api/gig", { constraints: [], id: "tmp:abc" }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("The gig constraints are missing");
    expect((await gigRoute.POST(postJson("/api/gig", { constraints: {} }))).status).toBe(400);
    expect((await gigRoute.POST(postJson("/api/gig", { constraints: {}, id: "x".repeat(201) }))).status).toBe(400);
  });
  it("reads a gig folder's sidecar and saves its locks and swaps through the engine", async () => {
    writeFileSync(fx.p("gigs.json"), JSON.stringify({ gigs: { f1: { locked: ["9"], excluded: [] } } }));
    expect(await (await gigRoute.GET(req("/api/gig?id=f1"))).json()).toEqual({ gig: { locked: ["9"], excluded: [] } });
    expect(await (await gigRoute.GET(req("/api/gig?id=nope"))).json()).toEqual({ gig: null });
    const save = { id: "f1", locked: ["9", "10"], excluded: ["l2"], picks: { 10: { why: "w", alts: [] } } };
    expect((await gigRoute.PUT(postJson("/api/gig", { ...save, junk: 1 }, {}, "PUT"))).status).toBe(200);
    expect(calls().at(-1)!.argv[0]).toBe("gig-save");
    expect(JSON.parse(calls().at(-1)!.stdin)).toEqual(save);
    expect((await gigRoute.PUT(postJson("/api/gig", { id: "f1", locked: "9" }, {}, "PUT"))).status).toBe(400);
  });
});
