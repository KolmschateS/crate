import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx, makeFixture, postJson, req } from "./fixture";
import * as similar from "@/app/api/sound/similar/route";
import * as suggest from "@/app/api/sound/suggest/route";
import * as tagcheck from "@/app/api/sound/tagcheck/route";
import * as dupes from "@/app/api/sound/dupes/route";
import * as status from "@/app/api/sound/status/route";
import * as jobs from "@/app/api/jobs/route";
import * as job from "@/app/api/jobs/[id]/route";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
});
afterEach(() => { delete process.env.FAKE_CRATE_LOG; });

const calls = (): { argv: string[]; stdin: string }[] =>
  existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
const tail = (argv: string[]) => argv.filter((_, i) => i !== argv.indexOf("--settings") && i !== argv.indexOf("--settings") + 1);

describe("similar", () => {
  it("asks the engine for a track's neighbours by mode and k", async () => {
    const r = await similar.GET(req("/api/sound/similar?id=l1&mode=mix&k=5"));
    expect(r.status).toBe(200);
    expect((await r.json()).results[0]).toMatchObject({ id: "l2", reason: "90% gelijk" });
    expect(tail(calls()[0].argv)).toEqual(["similar", "--id", "l1", "--mode", "mix", "--k", "5"]);
  });
  it("defaults to sound and 10", async () => {
    await similar.GET(req("/api/sound/similar?id=l1"));
    expect(tail(calls()[0].argv)).toEqual(["similar", "--id", "l1", "--mode", "sound", "--k", "10"]);
  });
  it("rejects a bad id, mode or k without running the engine", async () => {
    for (const q of ["", "id=-x", "id=l1&mode=loud", "id=l1&k=0", "id=l1&k=51", "id=l1&k=2.5", "id=a%20b"]) {
      expect((await similar.GET(req(`/api/sound/similar?${q}`))).status).toBe(400);
    }
    expect(calls()).toEqual([]);
  });
  it("passes the engine's error on", async () => {
    const r = await similar.GET(req("/api/sound/similar?id=nope"));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/not analysed/);
  });
});

describe("suggest", () => {
  it("returns tag suggestions with their why", async () => {
    const r = await suggest.GET(req("/api/sound/suggest?id=l1"));
    expect((await r.json()).suggestions).toEqual([{ tag: "deep", source: "neighbours", score: 0.7, why: "7/10 buren: deep" }]);
    expect(tail(calls()[0].argv)).toEqual(["suggest", "--id", "l1"]);
  });
  it("rejects a bad id", async () => {
    expect((await suggest.GET(req("/api/sound/suggest?id=--k"))).status).toBe(400);
  });
});

describe("tagcheck ignore", () => {
  it("hands {id, kind, tag} to tagcheck-ignore", async () => {
    const r = await tagcheck.POST(postJson("/api/sound/tagcheck", { id: "l1", kind: "outlier", tag: "house", extra: 1 }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(tail(calls()[0].argv)).toEqual(["tagcheck-ignore"]);
    expect(JSON.parse(calls()[0].stdin)).toEqual({ id: "l1", kind: "outlier", tag: "house" });
  });
  it("rejects a bad body without running the engine", async () => {
    for (const b of [{}, { id: "-x", kind: "outlier", tag: "house" }, { id: "l1", kind: "odd", tag: "house" }, { id: "l1", kind: "missing", tag: "" }]) {
      expect((await tagcheck.POST(postJson("/api/sound/tagcheck", b))).status).toBe(400);
    }
    expect(calls()).toEqual([]);
  });
  it("403s a foreign Origin", async () => {
    const r = await tagcheck.POST(postJson("/api/sound/tagcheck", { id: "l1", kind: "outlier", tag: "house" }, { origin: "http://evil.example" }));
    expect(r.status).toBe(403);
  });
});

describe("tagcheck, dupes and status", () => {
  it("returns the tag check", async () => {
    expect(await (await tagcheck.GET()).json()).toEqual({ outliers: [], missing: [] });
  });
  it("reads the last dupes report, or null groups before the first run", async () => {
    expect(await (await dupes.GET()).json()).toEqual({ groups: null });
    writeFileSync(fx.p("dupes.json"), JSON.stringify({ groups: [[{ id: "l1" }, { id: "t1" }]], tracks: 4, failed: [] }));
    expect((await (await dupes.GET()).json()).groups).toEqual([[{ id: "l1" }, { id: "t1" }]]);
    expect(calls()).toEqual([]);
  });
  it("returns the audio status", async () => {
    expect(await (await status.GET()).json()).toMatchObject({ installed: true, analysed: 3, total: 4 });
  });
});

describe("audio jobs", () => {
  const poll = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const j = await (await job.GET(req(`/api/jobs/${id}`), ctx({ id }))).json();
      if (j.status !== "running") return j;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error("job did not finish");
  };
  it("runs analyze and dupes as engine jobs, one at a time", async () => {
    const a = await (await jobs.POST(postJson("/api/jobs", { type: "analyze" }))).json();
    expect((await jobs.POST(postJson("/api/jobs", { type: "dupes" }))).status).toBe(409);
    expect((await poll(a.id)).result).toMatchObject({ analysed: 2 });
    const d = await (await jobs.POST(postJson("/api/jobs", { type: "dupes" }))).json();
    expect((await poll(d.id)).result).toMatchObject({ groups: [] });
    expect(calls().map((c) => c.argv[0])).toEqual(["analyze", "dupes"]);
  });
});
