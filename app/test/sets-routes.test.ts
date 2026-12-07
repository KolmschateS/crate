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
  existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

const gig = { name: "Paradiso", date: "2026-12-12", description: "", createdAt: "x", updatedAt: "x", tracks: [{ id: "l1", section: "opener", note: "" }] };

describe("sets", () => {
  it("lists the sets with the rows' track info, plus asked-for tracks", async () => {
    writeFileSync(fx.p("sets.json"), JSON.stringify({ sets: { s1: gig } }));
    writeFileSync(fx.p("rekordbox.json"), JSON.stringify({
      updatedAt: "x", source: "x", families: { techno: { color: "Blue", symbol: "●" } },
      tracks: { 9: { path: fx.p("library/Techno/x.aiff"), title: "Selected", artist: "C", bpm: 132, key: "Am", genre: null, rating: 3, exists: true, myTags: ["techno", "e4"] } },
    }));
    const d = await (await sets.GET(req("/api/sets?ids=l2"))).json();
    expect(d.sets).toEqual({ s1: gig });
    expect(d.tracks.l1).toEqual({ artist: "Charlotte de Witte", title: "Selected", bpm: 132, key: "8A", energy: 4, family: "techno", tags: ["techno", "e4"], duration: 300, inRekordbox: true });
    expect(d.tracks.l2).toMatchObject({ title: "Higher", energy: null, inRekordbox: false });
    expect(d.families.techno.symbol).toBe("●");
  });
  it("is empty before the first set", async () => {
    const d = await (await sets.GET(req("/api/sets"))).json();
    expect(d.sets).toEqual({});
    expect(d.exported).toEqual([]);
  });
  it("says which sets were exported to Rekordbox", async () => {
    writeFileSync(fx.p("rekordbox-owned.json"), JSON.stringify({ ids: ["1"], sets: ["s1"] }));
    expect((await (await sets.GET(req("/api/sets"))).json()).exported).toEqual(["s1"]);
  });
  it("saves a set through the engine with only its known fields", async () => {
    const r = await sets.PUT(postJson("/api/sets", { id: "s1", name: "X", date: "2026-12-12", tracks: [{ id: "l1", section: "start", note: "n", extra: 1 }], junk: 1 }, {}, "PUT"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, id: "s1" });
    const c = calls().at(-1)!;
    expect(c.argv[0]).toBe("set-save");
    expect(JSON.parse(c.stdin)).toEqual({ id: "s1", name: "X", date: "2026-12-12", description: "", tracks: [{ id: "l1", section: "start", note: "n" }] });
  });
  it("passes the planner's lock, why and alternatives through, and loads the alternatives' info", async () => {
    const t = { id: "l1", section: "start", note: "", locked: true, why: "132 BPM", alts: [{ id: "l3", why: "128 BPM" }] };
    await sets.PUT(postJson("/api/sets", { id: "s1", name: "X", date: "2026-12-12", tracks: [t] }, {}, "PUT"));
    expect(JSON.parse(calls().at(-1)!.stdin).tracks).toEqual([t]);
    writeFileSync(fx.p("sets.json"), JSON.stringify({ sets: { s1: { ...gig, tracks: [t] } } }));
    expect((await (await sets.GET(req("/api/sets"))).json()).tracks.l3).toMatchObject({ title: "Glue" });
  });
  it("rejects a malformed set with a readable message", async () => {
    const put = async (b: object) => sets.PUT(postJson("/api/sets", { name: "X", date: "2026-12-12", tracks: [], ...b }, {}, "PUT"));
    const r = await put({ tracks: [{ id: "l1", section: "warmup" }] });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("Track 1 has an unknown section: warmup");
    expect((await (await put({ name: " " })).json()).error).toBe("Give the set a name (at most 100 characters)");
    expect((await (await put({ date: "12-12-2026" })).json()).error).toBe("Pick a date for the set");
    expect(calls()).toEqual([]);
  });
  it("keeps the tracks swapped out of the set", async () => {
    await sets.PUT(postJson("/api/sets", { id: "s1", name: "X", date: "2026-12-12", tracks: [], excluded: ["l2"] }, {}, "PUT"));
    expect(JSON.parse(calls().at(-1)!.stdin).excluded).toEqual(["l2"]);
  });
  it("deletes a set", async () => {
    const r = await sets.DELETE(postJson("/api/sets", { id: "s1" }, {}, "DELETE"));
    expect(await r.json()).toEqual({ ok: true });
    expect(calls().at(-1)!.argv.slice(0, 1).concat(calls().at(-1)!.argv.slice(-2))).toEqual(["set-delete", "--id", "s1"]);
  });
  it("starts a set export job with the set id", async () => {
    const r = await jobs.POST(postJson("/api/jobs", { type: "setExport", key: "s1" }));
    expect(r.status).toBe(202);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(calls().at(-1)!.argv).toEqual(["set-export", "--settings", fx.p("settings.json"), "--id", "s1"]);
    const bad = await jobs.POST(postJson("/api/jobs", { type: "setExport", key: "../x" }));
    expect(bad.status).toBe(400);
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
  it("shows the context and builds a set through the engine", async () => {
    expect((await (await gigRoute.GET()).json()).gigs).toEqual([{ name: "spatkauf", date: "2026-10-03" }]);
    const body = { constraints: { durationMin: 60, bpm: { start: 122, end: 126 } }, id: "s1", description: "1h opening" };
    const r = await gigRoute.POST(postJson("/api/gig", { ...body, junk: 1 }));
    expect(await r.json()).toEqual({ ok: true, id: "s1", tracks: 12, audio: false, note: "" });
    expect(JSON.parse(calls().at(-1)!.stdin)).toEqual(body);
    const bad = await gigRoute.POST(postJson("/api/gig", { constraints: [] }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("The gig constraints are missing");
    expect((await gigRoute.POST(postJson("/api/gig", { constraints: {}, id: "../x" }))).status).toBe(400);
  });
});
