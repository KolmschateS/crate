import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { makeFixture, postJson, req } from "./fixture";
import * as sets from "@/app/api/sets/route";
import * as jobs from "@/app/api/jobs/route";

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
    expect(d.tracks.l1).toEqual({ artist: "Charlotte de Witte", title: "Selected", bpm: 132, key: "8A", energy: 4, family: "techno", duration: 300, inRekordbox: true });
    expect(d.tracks.l2).toMatchObject({ title: "Higher", energy: null, inRekordbox: false });
    expect(d.families.techno.symbol).toBe("●");
  });
  it("is empty before the first set", async () => {
    expect((await (await sets.GET(req("/api/sets"))).json()).sets).toEqual({});
  });
  it("saves a set through the engine with only its known fields", async () => {
    const r = await sets.PUT(postJson("/api/sets", { id: "s1", name: "X", date: "2026-12-12", tracks: [{ id: "l1", section: "start", note: "n", extra: 1 }], junk: 1 }, {}, "PUT"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, id: "s1" });
    const c = calls().at(-1)!;
    expect(c.argv[0]).toBe("set-save");
    expect(JSON.parse(c.stdin)).toEqual({ id: "s1", name: "X", date: "2026-12-12", description: "", tracks: [{ id: "l1", section: "start", note: "n" }] });
  });
  it("rejects a malformed set", async () => {
    const r = await sets.PUT(postJson("/api/sets", { name: "X", date: "2026-12-12", tracks: [{ id: "l1", section: "warmup" }] }, {}, "PUT"));
    expect(r.status).toBe(400);
    expect(calls()).toEqual([]);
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
