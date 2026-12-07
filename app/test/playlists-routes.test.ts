import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { makeFixture, postJson } from "./fixture";
import * as view from "@/app/api/playlists/route";
import * as ops from "@/app/api/playlists/ops/route";
import * as undo from "@/app/api/playlists/undo/route";
import * as redo from "@/app/api/playlists/redo/route";
import * as changes from "@/app/api/playlists/changes/route";
import * as write from "@/app/api/playlists/write/route";
import { getJob } from "@/lib/server/jobs";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
});

const calls = (): { argv: string[]; stdin: string }[] =>
  existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

describe("playlists", () => {
  it("returns the virtual tree from crate playlists-view", async () => {
    const d = await (await view.GET()).json();
    expect(d.nodes[0]).toMatchObject({ id: "1", name: "02 Gigs", kind: "folder", locked: false, pending: false });
    expect(d.pending).toBe(0);
    expect(calls()[0].argv).toEqual(["playlists-view", "--settings", fx.p("settings.json")]);
  });
  it("queues ops through crate playlist-ops", async () => {
    const body = { ops: [{ type: "rename", id: "1", name: "Gigs" }, { type: "createList", tempId: "tmp:a", name: "x", parentId: "root", index: 0 }] };
    const r = await ops.POST(postJson("/api/playlists/ops", body));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, pending: 2, ids: ["o1", "o2"] });
    expect(calls()[0].argv[0]).toBe("playlist-ops");
    expect(JSON.parse(calls()[0].stdin)).toEqual(body);
  });
  it("dismisses an op by id", async () => {
    const r = await ops.POST(postJson("/api/playlists/ops", { dismiss: "o1" }));
    expect(await r.json()).toEqual({ ok: true, pending: 0 });
    expect(JSON.parse(calls()[0].stdin)).toEqual({ dismiss: "o1" });
  });
  it("passes the engine's refusal on as a 400", async () => {
    const r = await ops.POST(postJson("/api/playlists/ops", { ops: [{ type: "rename", id: "locked", name: "x" }] }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/managed by Crate/);
  });
  it("rejects malformed bodies before the engine", async () => {
    for (const b of [{}, { ops: [] }, { ops: "x" }, { ops: [{ type: "explode" }] }, { ops: [null] }, { ops: Array(501).fill({ type: "deleteNode", id: "1" }) }, { dismiss: 3 }]) {
      expect((await ops.POST(postJson("/api/playlists/ops", b))).status).toBe(400);
    }
    expect(calls()).toEqual([]);
  });
  it("guards the mutations against foreign origins and non-JSON", async () => {
    const evil = { origin: "http://evil.test" };
    expect((await ops.POST(postJson("/api/playlists/ops", { dismiss: "o1" }, evil))).status).toBe(403);
    expect((await undo.POST(postJson("/api/playlists/undo", {}, evil))).status).toBe(403);
    expect((await redo.POST(postJson("/api/playlists/redo", {}, evil))).status).toBe(403);
    expect((await write.POST(postJson("/api/playlists/write", {}, evil))).status).toBe(403);
    expect((await undo.POST(postJson("/api/playlists/undo", {}, { "content-type": "text/plain" }))).status).toBe(415);
    expect(calls()).toEqual([]);
  });
  it("turns the old sets into playlist ops once, before the tree", async () => {
    writeFileSync(fx.p("sets.json"), JSON.stringify({ sets: {} }));
    await view.GET();
    expect(calls().map((c) => c.argv[0])).toEqual(["gig-migrate", "playlists-view"]);
    writeFileSync(fx.p("gigs.json"), JSON.stringify({ migrated: true }));
    await view.GET();
    expect(calls().map((c) => c.argv[0])).toEqual(["gig-migrate", "playlists-view", "playlists-view"]);
  });
  it("undoes and redoes a whole gesture in one engine call", async () => {
    expect(await (await undo.POST(postJson("/api/playlists/undo", { count: 3 }))).json()).toEqual({ ok: true, undone: 'Renamed 02 Gigs to "Gigs"', pending: 0 });
    expect(calls()[0].argv.slice(-2)).toEqual(["--count", "3"]);
    expect((await undo.POST(postJson("/api/playlists/undo", { count: 0 }))).status).toBe(400);
    const r = await redo.POST(postJson("/api/playlists/redo", {}));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "Nothing to redo" });
    expect(calls().map((c) => c.argv[0])).toEqual(["playlist-undo", "playlist-redo"]);
    expect(calls()[1].argv.slice(-2)).toEqual(["--count", "1"]);
  });
  it("lists the changes in words", async () => {
    const d = await (await changes.GET()).json();
    expect(d.changes[1]).toEqual({ id: "o2", at: "2026-12-07T10:00:00+00:00", label: "Added 3 tracks to 02 Gigs › Vrijdag", conflict: "Vrijdag no longer exists" });
  });
  it("writes the playlist changes as a job", async () => {
    const r = await write.POST(postJson("/api/playlists/write", {}));
    expect(r.status).toBe(202);
    const job = await r.json();
    expect(job.type).toBe("playlistWrite");
    await new Promise((ok) => setTimeout(ok, 300));
    expect(getJob(job.id)).toMatchObject({ status: "done", result: { ok: true, applied: 3, conflicts: 0 } });
    expect(calls().at(-1)!.argv[0]).toBe("playlist-write");
  });
});
