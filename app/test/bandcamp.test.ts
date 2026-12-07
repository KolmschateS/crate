import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx, makeFixture, postJson, req } from "./fixture";
import * as bandcamp from "@/app/api/bandcamp/route";
import * as cookie from "@/app/api/bandcamp-cookie/route";
import * as jobs from "@/app/api/jobs/route";
import * as job from "@/app/api/jobs/[id]/route";
import * as settings from "@/app/api/settings/route";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
});
afterEach(() => { delete process.env.FAKE_CRATE_LOG; });

const calls = (): { argv: string[]; stdin: string }[] =>
  existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

const item = (artist: string, title: string, status: string, purchased: string) => ({
  artist, title, type: "album", url: "https://x.bandcamp.com/album/y", purchased, art: "https://f4.bcbits.com/img/a1_3.jpg",
  status, tracks: [[artist, title]], redownload: "https://bandcamp.com/download?sig=secret",
});

describe("bandcamp list", () => {
  it("returns no items before the first sync", async () => {
    expect(await (await bandcamp.GET()).json()).toEqual({ syncedAt: null, fan: null, items: [] });
  });
  it("lists purchases newest first with a status, In inbox for downloads still in the inbox", async () => {
    const state = JSON.parse(readFileSync(fx.p("state.json"), "utf8"));
    state.tracks.bc1 = { path: fx.p("inbox/Bc - One/01.aiff"), status: "proposed" };
    state.tracks.bc2 = { path: fx.p("inbox/Bc - Two/01.aiff"), status: "applied" };
    writeFileSync(fx.p("state.json"), JSON.stringify(state));
    writeFileSync(fx.p("bandcamp.json"), JSON.stringify({
      updatedAt: "2026-12-07T10:00:00+00:00", fan: "somefan",
      items: {
        a1: item("Bc", "One", "downloaded", "2026-12-01T00:00:00+00:00"),
        a2: item("Bc", "Two", "downloaded", "2026-12-03T00:00:00+00:00"),
        t3: item("Lib", "Three", "in_library", "2026-12-02T00:00:00+00:00"),
        t4: item("Miss", "Four", "missing", "2026-11-01T00:00:00+00:00"),
      },
      downloads: { a1: { at: "x", folder: fx.p("inbox/Bc - One") }, a2: { at: "x", folder: fx.p("inbox/Bc - Two") } },
    }));
    const d = await (await bandcamp.GET()).json();
    expect(d.syncedAt).toBe("2026-12-07T10:00:00+00:00");
    expect(d.items.map((i: { key: string; status: string }) => [i.key, i.status])).toEqual([
      ["a2", "downloaded"], ["t3", "in_library"], ["a1", "in_inbox"], ["t4", "missing"],
    ]);
    expect(d.items[0]).toMatchObject({ artist: "Bc", title: "Two", art: "https://f4.bcbits.com/img/a1_3.jpg" });
    expect(JSON.stringify(d)).not.toContain("secret");
  });
});

describe("bandcamp cookie", () => {
  const SECRET = "7%09AbCsecret%09%7B%22id%22%3A42%7D";
  const put = (body: unknown, headers: Record<string, string> = {}) => cookie.PUT(postJson("/api/bandcamp-cookie", body, headers, "PUT"));
  it("pipes the cookie to crate bandcamp-cookie --set on stdin and never returns or logs it", async () => {
    const log = vi.spyOn(console, "log");
    const r = await put({ cookie: SECRET });
    const text = await r.text();
    expect(JSON.parse(text)).toEqual({ set: true });
    expect(text).not.toContain(SECRET);
    const set = calls()[0];
    expect(set.argv[0]).toBe("bandcamp-cookie");
    expect(set.argv).toContain("--set");
    expect(set.argv.join(" ")).not.toContain(SECRET);
    expect(set.stdin).toBe(SECRET);
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
    log.mockRestore();
  });
  it("clears the cookie and reports the status", async () => {
    await put({ cookie: SECRET });
    expect(await (await cookie.DELETE(postJson("/api/bandcamp-cookie", {}, {}, "DELETE"))).json()).toEqual({ set: false });
    expect(await (await cookie.GET()).json()).toEqual({ set: false });
  });
  it("rejects an empty, spaced or non-string cookie and foreign origins without calling the engine", async () => {
    for (const c of ["", "a b", 42, undefined]) expect((await put({ cookie: c })).status).toBe(400);
    expect((await put({ cookie: SECRET }, { origin: "http://evil.example" })).status).toBe(403);
    expect(calls()).toEqual([]);
  });
});

describe("bandcamp jobs", () => {
  const poll = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const j = await (await job.GET(req(`/api/jobs/${id}`), ctx({ id }))).json();
      if (j.status !== "running") return j;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error("job did not finish");
  };
  it("runs bandcamp-sync as an engine job, exclusive with scan", async () => {
    const sync = await (await jobs.POST(postJson("/api/jobs", { type: "bandcamp" }))).json();
    expect((await jobs.POST(postJson("/api/jobs", { type: "scan" }))).status).toBe(409);
    expect((await poll(sync.id)).result).toMatchObject({ ok: true, missing: 2 });
    expect(calls()[0].argv[0]).toBe("bandcamp-sync");
  });
  it("downloads one purchase with --key or all missing ones with --missing", async () => {
    const one = await (await jobs.POST(postJson("/api/jobs", { type: "bandcampDownload", key: "a123" }))).json();
    expect((await poll(one.id)).result).toEqual({ downloaded: 1, failed: [] });
    const all = await (await jobs.POST(postJson("/api/jobs", { type: "bandcampDownload" }))).json();
    await poll(all.id);
    expect(calls().map((c) => c.argv.filter((a) => a === "--key" || a === "a123" || a === "--missing"))).toEqual([["--key", "a123"], ["--missing"]]);
  });
  it("rejects a malformed key", async () => {
    for (const key of ["../x", "a", 5, "--missing"]) {
      expect((await jobs.POST(postJson("/api/jobs", { type: "bandcampDownload", key }))).status).toBe(400);
    }
    expect(calls()).toEqual([]);
  });
});

describe("bandcamp username setting", () => {
  const put = (b: Record<string, unknown>) =>
    settings.PUT(postJson("/api/settings", { sources: [], library: "/a", quarantine: "/b", ...b }, {}, "PUT"));
  it("saves the username and keeps it when the form leaves it out", async () => {
    expect((await put({ bandcampFan: "some-fan" })).status).toBe(200);
    await put({});
    expect(JSON.parse(readFileSync(fx.p("settings.json"), "utf8")).bandcampFan).toBe("some-fan");
  });
  it("rejects a username with spaces or slashes", async () => {
    for (const bandcampFan of ["a b", "a/b", 3]) expect((await put({ bandcampFan })).status).toBe(400);
  });
});
