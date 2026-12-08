import { existsSync, mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx, makeFixture, postJson, req, VOCAB } from "./fixture";
import * as audio from "@/app/api/audio/[scope]/[id]/route";
import * as spectrogram from "@/app/api/spectrogram/[scope]/[id]/route";
import * as stateRoute from "@/app/api/state/route";
import * as library from "@/app/api/library/route";
import * as jobs from "@/app/api/jobs/route";
import * as job from "@/app/api/jobs/[id]/route";
import * as answer from "@/app/api/answer/route";
import * as settings from "@/app/api/settings/route";
import * as research from "@/app/api/research/route";
import * as token from "@/app/api/discogs-token/route";
import * as rekordbox from "@/app/api/rekordbox/route";
import * as rbQueue from "@/app/api/rekordbox/queue/route";
import * as rbStatus from "@/app/api/rekordbox/status/route";
import * as rbRestore from "@/app/api/rekordbox/restore/route";
import { readJsonCached } from "@/lib/server/config";
import { sendFile } from "@/lib/server/http";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
});
afterEach(() => { delete process.env.FAKE_CRATE_LOG; });

/** Calls the fake engine received: argv and stdin per call. */
const calls = (): { argv: string[]; stdin: string }[] =>
  existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

describe("audio", () => {
  it("streams the whole file with 200", async () => {
    const r = await audio.GET(req("/api/audio/inbox/t1"), ctx({ scope: "inbox", id: "t1" }));
    expect(r.status).toBe(200);
    expect(r.headers.get("accept-ranges")).toBe("bytes");
    expect((await r.arrayBuffer()).byteLength).toBe(1000);
  });
  it("answers a Range request with 206 and the slice", async () => {
    const r = await audio.GET(req("/api/audio/inbox/t1", { headers: { range: "bytes=10-19" } }), ctx({ scope: "inbox", id: "t1" }));
    expect(r.status).toBe(206);
    expect(r.headers.get("content-range")).toBe("bytes 10-19/1000");
    expect(r.headers.get("content-length")).toBe("10");
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });
  it("answers an unsatisfiable Range with 416", async () => {
    const r = await audio.GET(req("/api/audio/inbox/t1", { headers: { range: "bytes=5000-" } }), ctx({ scope: "inbox", id: "t1" }));
    expect(r.status).toBe(416);
  });
  it("stops reading the file when the client aborts or cancels, without errors after close", async () => {
    const size = 8 << 20;
    writeFileSync(fx.p("big.bin"), Buffer.alloc(size));
    const errors: unknown[] = [];
    const onError = (e: unknown) => errors.push(e);
    process.on("uncaughtException", onError);
    process.on("unhandledRejection", onError);
    try {
      for (const how of ["abort", "cancel"] as const) {
        const ac = new AbortController();
        const reader = (await sendFile(new Request("http://localhost/x", { signal: ac.signal }), fx.p("big.bin"))).body!.getReader();
        let n = (await reader.read()).value!.byteLength;
        if (how === "abort") ac.abort();
        else await reader.cancel();
        try {
          for (let r = await reader.read(); !r.done; r = await reader.read()) n += r.value.byteLength;
        } catch {}
        expect(n).toBeLessThan(size);
      }
      await new Promise((ok) => setTimeout(ok, 100));
    } finally {
      process.off("uncaughtException", onError);
      process.off("unhandledRejection", onError);
    }
    expect(errors).toEqual([]);
  });
  it("serves library tracks by index id", async () => {
    const r = await audio.GET(req("/api/audio/library/l1"), ctx({ scope: "library", id: "l1" }));
    expect(r.status).toBe(200);
  });
  it("404s a file outside the roots", async () => {
    const r = await audio.GET(req("/api/audio/inbox/out"), ctx({ scope: "inbox", id: "out" }));
    expect(r.status).toBe(404);
  });
  it("404s a path that escapes a root with ..", async () => {
    const r = await audio.GET(req("/api/audio/inbox/up"), ctx({ scope: "inbox", id: "up" }));
    expect(r.status).toBe(404);
  });
  it("404s an unknown id or scope", async () => {
    expect((await audio.GET(req("/api/audio/inbox/nope"), ctx({ scope: "inbox", id: "nope" }))).status).toBe(404);
    expect((await audio.GET(req("/api/audio/x/t1"), ctx({ scope: "x", id: "t1" }))).status).toBe(404);
  });
});

describe("spectrogram", () => {
  it("serves a PNG from inside the cache", async () => {
    const r = await spectrogram.GET(req("/api/spectrogram/inbox/t1"), ctx({ scope: "inbox", id: "t1" }));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
  });
  it("404s a PNG outside the cache", async () => {
    const r = await spectrogram.GET(req("/api/spectrogram/inbox/out"), ctx({ scope: "inbox", id: "out" }));
    expect(r.status).toBe(404);
  });
});

describe("state", () => {
  it("returns tracks without absolute paths, with media flags", async () => {
    const d = await (await stateRoute.GET()).json();
    expect(d.tracks.t1.path).toBeUndefined();
    expect(d.tracks.t1.spectrogram_png).toBeUndefined();
    expect(d.tracks.t1.hasAudio).toBe(true);
    expect(d.tracks.t1.hasSpectrogram).toBe(true);
    expect(d.tracks.out.hasAudio).toBe(false);
  });
  it("links a duplicate to the inbox track it repeats and gives each readable file's size", async () => {
    const s = JSON.parse(readFileSync(fx.p("state.json"), "utf8"));
    s.tracks.up.duplicate_of = fx.p("inbox/a.mp3");
    writeFileSync(fx.p("state.json"), JSON.stringify(s));
    const d = await (await stateRoute.GET()).json();
    expect(d.tracks.up.duplicateId).toBe("t1");
    expect(d.tracks.t1.duplicateId).toBeUndefined();
    expect(d.tracks.t1.size).toBe(1000);
    expect(d.tracks.out.size).toBeUndefined();
  });
  it("falls back to the size the scan recorded when the file can't be read", async () => {
    const s = JSON.parse(readFileSync(fx.p("state.json"), "utf8"));
    s.tracks.out.size = 4321;
    s.tracks.t1.size = 1;
    writeFileSync(fx.p("state.json"), JSON.stringify(s));
    const d = await (await stateRoute.GET()).json();
    expect(d.tracks.out.size).toBe(4321);
    expect(d.tracks.t1.size).toBe(1000);
  });
  it("dates a track without downloadedAt by its readable file's time", async () => {
    const s = JSON.parse(readFileSync(fx.p("state.json"), "utf8"));
    s.tracks.up.downloadedAt = "2026-01-02T03:04:05+00:00";
    writeFileSync(fx.p("state.json"), JSON.stringify(s));
    utimesSync(fx.p("inbox/a.mp3"), new Date("2026-03-04T05:06:07Z"), new Date("2026-03-04T05:06:07Z"));
    const d = await (await stateRoute.GET()).json();
    expect(d.tracks.t1.downloadedAt).toBe("2026-03-04T05:06:07.000Z");
    expect(d.tracks.up.downloadedAt).toBe("2026-01-02T03:04:05+00:00");
    expect(d.tracks.out.downloadedAt).toBeUndefined();
  });
  it("returns an empty state when the file is missing", async () => {
    unlinkSync(fx.p("state.json"));
    const d = await (await stateRoute.GET()).json();
    expect(d.tracks).toEqual({});
  });
});

describe("library", () => {
  const get = async (qs: string) => (await library.GET(req("/api/library?" + qs))).json();
  it("returns total, tracks and all genres", async () => {
    const d = await get("");
    expect(d.total).toBe(4);
    expect(d.genres).toEqual(["Electronica", "Techno"]);
    expect(d.formats).toEqual(["AIFF", "MP3 320"]);
    expect(d.tracks[0].path).toBeUndefined();
  });
  it("matches q against artist, title, label and file", async () => {
    expect((await get("q=lens")).tracks.map((t: { id: string }) => t.id)).toEqual(["l2"]);
    expect((await get("q=ninja")).tracks.map((t: { id: string }) => t.id)).toEqual(["l3"]);
    expect((await get("q=subzero.aiff")).tracks.map((t: { id: string }) => t.id)).toEqual(["l4"]);
  });
  it("filters by format and verdict", async () => {
    expect((await get("format=AIFF")).total).toBe(3);
    expect((await get("verdict=suspect")).tracks[0].id).toBe("l2");
  });
  it("sorts numbers numerically with empty values last, both directions", async () => {
    const ids = async (qs: string) => (await get(qs)).tracks.map((t: { id: string }) => t.id);
    expect(await ids("sort=bpm&dir=asc")).toEqual(["l3", "l2", "l1", "l4"]);
    expect(await ids("sort=bpm&dir=desc")).toEqual(["l1", "l2", "l3", "l4"]);
    expect(await ids("sort=artist")).toEqual(["l2", "l4", "l3", "l1"]);
    expect(await ids("sort=cutoff&dir=desc")).toEqual(["l1", "l3", "l2", "l4"]);
  });
  it("pages with offset and limit", async () => {
    const d = await get("sort=artist&offset=1&limit=2");
    expect(d.total).toBe(4);
    expect(d.tracks.map((t: { id: string }) => t.id)).toEqual(["l4", "l3"]);
  });
  it("returns an empty result when no index exists yet", async () => {
    unlinkSync(fx.p("library.json"));
    const d = await get("");
    expect(d).toMatchObject({ total: 0, tracks: [], genres: [], indexed: false });
  });
});

describe("library with rekordbox", () => {
  const get = async (qs: string) => (await library.GET(req("/api/library?" + qs))).json();
  type T = { id: string; inRekordbox: boolean | null; bpm: number | null; key: string | null };
  const byId = (d: { tracks: T[] }) => Object.fromEntries(d.tracks.map((t) => [t.id, t]));
  const rb = (path: string, over: Record<string, unknown> = {}) =>
    ({ path, title: null, artist: null, bpm: null, key: null, genre: null, rating: 0, exists: true, ...over });
  beforeEach(() => {
    // l2's file name is NFD on disk/in the index; Rekordbox stores it NFC.
    const lib = JSON.parse(readFileSync(fx.p("library.json"), "utf8"));
    lib.tracks.l2.path = fx.p("library/Cafe\u0301.aiff");
    writeFileSync(fx.p("library.json"), JSON.stringify(lib));
    writeFileSync(fx.p("rekordbox.json"), JSON.stringify({
      updatedAt: "2026-12-06T09:00:00Z", source: "master.db",
      tracks: {
        r1: rb(fx.p("library/Techno/x.aiff"), { bpm: 131.9, key: "1A", myTags: ["techno", "deep"], rating: 4, color: "Blue" }),
        r2: rb(fx.p("library/Caf\u00e9.aiff")),
        r4: rb(fx.p("library/l4.aiff"), { bpm: 125, key: "9A", myTags: ["deep"], rating: 5 }),
        r9: rb("/gone/Old - Track.mp3", { artist: "Old", title: "Track", exists: false }),
      },
      tags: { family: ["techno"], style: ["deep"] },
      families: { techno: { color: "Blue", symbol: "●" } },
    }));
    writeFileSync(fx.p("rekordbox-queue.json"), JSON.stringify({ r4: { rating: 3 } }));
  });
  it("marks every track null and returns rekordbox null when never synced", async () => {
    unlinkSync(fx.p("rekordbox.json"));
    const d = await get("");
    expect(d.rekordbox).toBeNull();
    expect(d.tracks.every((t: T) => t.inRekordbox === null)).toBe(true);
  });
  it("matches tracks by NFC-normalized path", async () => {
    const t = byId(await get(""));
    expect([t.l1.inRekordbox, t.l2.inRekordbox, t.l3.inRekordbox, t.l4.inRekordbox]).toEqual([true, true, false, true]);
  });
  it("fills bpm and key from Rekordbox only when the tag is empty", async () => {
    const t = byId(await get(""));
    expect([t.l1.bpm, t.l1.key]).toEqual([132, "8A"]);
    expect([t.l4.bpm, t.l4.key]).toEqual([125, "9A"]);
  });
  it("returns sync time and counts", async () => {
    expect((await get("")).rekordbox).toMatchObject({ syncedAt: "2026-12-06T09:00:00Z", notImported: 1, missing: 1 });
  });
  it("adds the Rekordbox id, My Tags, rating, colour and queued edits to matched tracks", async () => {
    const t = byId(await get("")) as Record<string, Record<string, unknown>>;
    expect(t.l1).toMatchObject({ rbId: "r1", myTags: ["techno", "deep"], rating: 4, color: "Blue" });
    expect(t.l1.pending).toBeUndefined();
    expect(t.l4).toMatchObject({ rbId: "r4", pending: { rating: 3 } });
    expect(t.l3.rbId).toBeUndefined();
  });
  it("counts tagged tracks and returns the tag vocabulary and families", async () => {
    const d = await get("");
    expect(d.rekordbox).toMatchObject({ tagged: 1, inRekordbox: 3, tags: { family: ["techno"], style: ["deep"] } });
    expect(d.families.techno).toEqual({ color: "Blue", symbol: "●", swatch: { dark: "#E2653F", light: "#A53A1A" } });
  });
  it("counts family-tagged tracks as tagged when the sync wrote no families", async () => {
    const rb = JSON.parse(readFileSync(fx.p("rekordbox.json"), "utf8"));
    delete rb.families;
    writeFileSync(fx.p("rekordbox.json"), JSON.stringify(rb));
    expect((await get("")).rekordbox.tagged).toBe(1);
  });
  it("returns the families and tag sets of settings, edits included, also before a sync", async () => {
    unlinkSync(fx.p("rekordbox.json"));
    expect(await get("")).toMatchObject({ families: VOCAB.families, tagSets: VOCAB.tagSets });
    const tagSets = { energy: { category: "use", tags: ["low", "high"], oneOf: true } };
    writeFileSync(fx.p("settings.json"), JSON.stringify({ ...JSON.parse(readFileSync(fx.p("settings.json"), "utf8")), tagSets }));
    expect((await get("")).tagSets).toEqual(tagSets);
  });
  it("returns the frozen compass for the fingerprints, null before crate compass ran", async () => {
    expect((await get("")).compass).toBeNull();
    const c = { version: 1, createdAt: "x", angles: { techno: 0 }, kind: { techno: "family" } };
    writeFileSync(fx.p("compass.json"), JSON.stringify(c));
    expect((await get("")).compass).toEqual(c);
  });
  it("filters to Untagged: in Rekordbox without a family tag or without a rating", async () => {
    expect((await get("rekordbox=untagged")).tracks.map((t: T) => t.id)).toEqual(["l2", "l4"]);
  });
  it("filters to tracks not in Rekordbox", async () => {
    expect((await get("rekordbox=not-imported")).tracks.map((t: T) => t.id)).toEqual(["l3"]);
  });
  it("matches q against key", async () => {
    expect((await get("q=9a")).tracks.map((t: T) => t.id)).toEqual(["l4"]);
  });
  it("lists Rekordbox tracks whose file is missing", async () => {
    const d = await (await rekordbox.GET()).json();
    expect(d).toEqual({ syncedAt: "2026-12-06T09:00:00Z", missing: [{ id: "r9", artist: "Old", title: "Track", path: "/gone/Old - Track.mp3" }] });
  });
  it("returns no sync and no missing tracks before the first sync", async () => {
    unlinkSync(fx.p("rekordbox.json"));
    expect(await (await rekordbox.GET()).json()).toEqual({ syncedAt: null, missing: [] });
  });
});

describe("rekordbox write routes", () => {
  it("pipes queued edits to crate rekordbox-queue", async () => {
    const body = { "123": { myTags: { add: ["house"], remove: [] }, rating: 4 }, "456": null };
    const r = await rbQueue.POST(postJson("/api/rekordbox/queue", body));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, queued: 1 });
    expect(calls()).toEqual([{ argv: ["rekordbox-queue", "--settings", fx.p("settings.json")], stdin: JSON.stringify(body) }]);
  });
  it("rejects malformed edits without calling the engine", async () => {
    for (const body of [[], { x: { rating: 1 } }, { "1": { rating: 6 } }, { "1": { rating: 1.5 } }, { "1": { myTags: { add: [1] } } }, { "1": 5 }, {}]) {
      expect((await rbQueue.POST(postJson("/api/rekordbox/queue", body))).status).toBe(400);
    }
    expect(calls()).toEqual([]);
  });
  it("guards the queue against foreign origins", async () => {
    expect((await rbQueue.POST(postJson("/api/rekordbox/queue", { "1": null }, { origin: "http://evil.test" }))).status).toBe(403);
  });
  it("returns crate rekordbox-status", async () => {
    const d = await (await rbStatus.GET()).json();
    expect(d).toEqual({ ok: true, running: false, queued: 2, pendingPlaylistOps: 1, backups: [{ name: "master-20261207-020304", createdAt: "2026-12-07T02:03:04" }], importPlaylist: { path: "/x/Import into Rekordbox.m3u8", count: 2 } });
    expect(calls()[0].argv[0]).toBe("rekordbox-status");
  });
  it("restores a backup by name via crate rekordbox-restore", async () => {
    const r = await rbRestore.POST(postJson("/api/rekordbox/restore", { name: "master-20261207-020304" }));
    expect(await r.json()).toEqual({ ok: true, restored: "master-20261207-020304" });
    expect(calls()[0].argv).toEqual(["rekordbox-restore", "--settings", fx.p("settings.json"), "--name", "master-20261207-020304"]);
  });
  it("rejects a backup name that is not master-<date>-<time> without calling the engine", async () => {
    for (const name of ["../x", "master-1", 5, undefined]) {
      expect((await rbRestore.POST(postJson("/api/rekordbox/restore", { name }))).status).toBe(400);
    }
    expect(calls()).toEqual([]);
  });
  it("returns the engine's refusal while Rekordbox runs", async () => {
    const r = await rbRestore.POST(postJson("/api/rekordbox/restore", { name: "master-20990101-000000" }));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "Close Rekordbox first" });
  });
});

describe("POST guards", () => {
  it("415s a POST without JSON content type", async () => {
    const r = await jobs.POST(req("/api/jobs", { method: "POST", body: "type=scan", headers: { "content-type": "text/plain" } }));
    expect(r.status).toBe(415);
  });
  it("403s a foreign Origin", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "track", id: "t1", answer: "approve" }, { origin: "http://evil.example" }));
    expect(r.status).toBe(403);
  });
  it("403s a localhost Origin on another port", async () => {
    const r = await settings.PUT(postJson("/api/settings", {}, { origin: "http://127.0.0.1:8000" }, "PUT"));
    expect(r.status).toBe(403);
  });
  it("accepts a request without Origin", async () => {
    const body = JSON.stringify({ kind: "track", id: "t1", answer: "approve" });
    const r = await answer.POST(req("/api/answer", { method: "POST", body, headers: { "content-type": "application/json" } }));
    expect(r.status).toBe(200);
  });
});

describe("answer", () => {
  it("pipes the answer to crate answer", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "track", id: "t1", answer: "approve" }));
    expect(await r.json()).toEqual({ ok: true });
  });
  it("returns the engine error with 400", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "track", id: "t1", answer: "bad" }));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "answer not allowed" });
  });
  it("rejects a malformed body without calling the engine", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "file", id: "t1", answer: "approve" }));
    expect(r.status).toBe(400);
    expect(calls()).toEqual([]);
  });
  it("passes a genre choice through with only its own fields", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "genre", id: "t1", genre: "Deep House", answer: "approve" }));
    expect(await r.json()).toEqual({ ok: true });
    expect(JSON.parse(calls()[0].stdin)).toEqual({ kind: "genre", id: "t1", genre: "Deep House" });
  });
  it("accepts an empty genre to clear it", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "genre", id: "t1", genre: "" }));
    expect(r.status).toBe(200);
  });
  it("rejects a genre that is not a string of at most 60 characters", async () => {
    for (const genre of ["x".repeat(61), 3, undefined]) {
      expect((await answer.POST(postJson("/api/answer", { kind: "genre", id: "t1", genre }))).status).toBe(400);
    }
    expect((await answer.POST(postJson("/api/answer", { kind: "genre", genre: "Techno" }))).status).toBe(400);
    expect(calls()).toEqual([]);
  });
  it("passes inbox tags and rating through with only their own fields", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "intake", id: "t1", myTags: ["house", "e3"], rating: 4, answer: "approve" }));
    expect(await r.json()).toEqual({ ok: true });
    expect(JSON.parse(calls()[0].stdin)).toEqual({ kind: "intake", id: "t1", myTags: ["house", "e3"], rating: 4 });
  });
  it("rejects inbox tags that are not a list of names or a rating outside 0–5", async () => {
    const intake = (myTags: unknown, rating: unknown) => answer.POST(postJson("/api/answer", { kind: "intake", id: "t1", myTags, rating }));
    expect((await intake("house", 0)).status).toBe(400);
    expect((await intake([""], 0)).status).toBe(400);
    expect((await intake(["house"], 6)).status).toBe(400);
    expect((await intake(["house"], 2.5)).status).toBe(400);
    expect(calls()).toEqual([]);
  });
  it("passes a bulk answer through and returns the count", async () => {
    const r = await answer.POST(postJson("/api/answer", { kind: "bulk", ids: ["t1", "out"], answer: "quarantine", note: "x" }));
    expect(await r.json()).toEqual({ ok: true, count: 2 });
    expect(JSON.parse(calls()[0].stdin)).toEqual({ kind: "bulk", ids: ["t1", "out"], answer: "quarantine" });
  });
  it("rejects a bulk answer with bad ids or an answer other than approve, quarantine or skip", async () => {
    const bulk = (ids: unknown, a: unknown = "skip") => answer.POST(postJson("/api/answer", { kind: "bulk", ids, answer: a }));
    expect((await bulk("t1")).status).toBe(400);
    expect((await bulk(["t1", 2])).status).toBe(400);
    expect((await bulk([])).status).toBe(400);
    expect((await bulk(Array.from({ length: 1001 }, (_, i) => `t${i}`))).status).toBe(400);
    expect((await bulk(["t1"], "edit"))).toHaveProperty("status", 400);
    expect((await bulk(Array.from({ length: 1000 }, (_, i) => `t${i}`))).status).toBe(200);
    expect(calls()).toHaveLength(1);
  });
});

describe("discogs token", () => {
  const SECRET = "AbC123secretTOKENxyz";
  const put = (body: unknown, headers: Record<string, string> = {}) => token.PUT(postJson("/api/discogs-token", body, headers, "PUT"));
  it("reports whether a token is set via crate token --status", async () => {
    expect(await (await token.GET()).json()).toEqual({ set: false });
    expect(calls()[0].argv).toContain("--status");
  });
  it("pipes the token to crate token --set on stdin and never returns it", async () => {
    const log = vi.spyOn(console, "log");
    const err = vi.spyOn(console, "error");
    const r = await put({ token: SECRET });
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).not.toContain(SECRET);
    expect(JSON.parse(text)).toEqual({ set: true });
    const call = calls()[0];
    expect(call.argv).toContain("--set");
    expect(call.argv.join(" ")).not.toContain(SECRET);
    expect(call.stdin).toBe(SECRET);
    expect(await (await token.GET()).json()).toEqual({ set: true });
    for (const spy of [log, err]) expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    log.mockRestore();
    err.mockRestore();
  });
  it("answers PUT and DELETE with the fresh status after the engine's {ok:true}", async () => {
    await put({ token: SECRET });
    await token.DELETE(postJson("/api/discogs-token", {}, {}, "DELETE"));
    expect(calls().map((c) => c.argv.filter((a) => a.startsWith("--") && a !== "--settings"))).toEqual([["--set"], ["--status"], ["--clear"], ["--status"]]);
  });
  it("does not echo the token when the engine fails", async () => {
    process.env.FAKE_CRATE_FAIL = "1";
    try {
      const r = await put({ token: SECRET });
      expect(r.status).toBe(500);
      expect(await r.text()).not.toContain(SECRET);
    } finally {
      delete process.env.FAKE_CRATE_FAIL;
    }
  });
  it("rejects an empty, too long, spaced or non-string token without calling the engine", async () => {
    for (const t of ["", "a b", "x".repeat(201), 42, undefined]) expect((await put({ token: t })).status).toBe(400);
    expect(calls()).toEqual([]);
  });
  it("clears the token via crate token --clear", async () => {
    await put({ token: SECRET });
    const r = await token.DELETE(postJson("/api/discogs-token", {}, {}, "DELETE"));
    expect(await r.json()).toEqual({ set: false });
    expect(calls().some((c) => c.argv.includes("--clear"))).toBe(true);
    expect(await (await token.GET()).json()).toEqual({ set: false });
  });
  it("guards PUT and DELETE against foreign origins and non-JSON bodies", async () => {
    expect((await put({ token: SECRET }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await token.DELETE(postJson("/api/discogs-token", {}, { origin: "http://evil.example" }, "DELETE"))).status).toBe(403);
    const plain = req("/api/discogs-token", { method: "PUT", body: SECRET, headers: { "content-type": "text/plain" } });
    expect((await token.PUT(plain)).status).toBe(415);
    expect(calls()).toEqual([]);
  });
});

describe("jobs", () => {
  const putToken = () => token.PUT(postJson("/api/discogs-token", { token: "tok" }, {}, "PUT"));
  const poll = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const j = await (await job.GET(req(`/api/jobs/${id}`), ctx({ id }))).json();
      if (j.status !== "running") return j;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error("job did not finish");
  };
  it("runs a scan with progress to a result", async () => {
    const r = await jobs.POST(postJson("/api/jobs", { type: "scan" }));
    expect(r.status).toBe(202);
    const { id } = await r.json();
    const running = await (await job.GET(req(`/api/jobs/${id}`), ctx({ id }))).json();
    expect(running.status).toBe("running");
    expect(running.startedAt).toBeTruthy();
    const done = await poll(id);
    expect(done.status).toBe("done");
    expect(done.progress).toEqual({ done: 3, total: 3, file: "track-3.mp3" });
    expect(done.result).toEqual({ added: 1, updated: 2, removed: 0, total: 3 });
  });
  it("allows one job of a type at a time", async () => {
    const first = await (await jobs.POST(postJson("/api/jobs", { type: "index" }))).json();
    const again = await jobs.POST(postJson("/api/jobs", { type: "index" }));
    expect(again.status).toBe(409);
    expect((await again.json()).id).toBe(first.id);
    await poll(first.id);
    const last = await jobs.POST(postJson("/api/jobs", { type: "index" }));
    expect(last.status).toBe(202);
    await poll((await last.json()).id);
  });
  it("allows one engine job at a time across scan, index and apply", async () => {
    const scan = await (await jobs.POST(postJson("/api/jobs", { type: "scan" }))).json();
    for (const type of ["index", "apply"]) {
      const r = await jobs.POST(postJson("/api/jobs", { type }));
      expect(r.status).toBe(409);
      expect((await r.json()).id).toBe(scan.id);
    }
    await poll(scan.id);
  });
  it("runs a Discogs lookup to a result", async () => {
    await putToken();
    const { id } = await (await jobs.POST(postJson("/api/jobs", { type: "lookup" }))).json();
    const done = await poll(id);
    expect(done.status).toBe("done");
    expect(done.result).toEqual({ looked: 4, matched: 2, possible: 1, unmatched: 1 });
  });
  it("ends a lookup without a token with the engine's error", async () => {
    const { id } = await (await jobs.POST(postJson("/api/jobs", { type: "lookup" }))).json();
    const done = await poll(id);
    expect(done.status).toBe("error");
    expect(done.error).toBe("no Discogs token");
  });
  it("treats lookup as an engine job, exclusive with scan", async () => {
    await putToken();
    const scan = await (await jobs.POST(postJson("/api/jobs", { type: "scan" }))).json();
    const r = await jobs.POST(postJson("/api/jobs", { type: "lookup" }));
    expect(r.status).toBe(409);
    expect((await r.json()).id).toBe(scan.id);
    await poll(scan.id);
    const lookup = await (await jobs.POST(postJson("/api/jobs", { type: "lookup" }))).json();
    const again = await jobs.POST(postJson("/api/jobs", { type: "scan" }));
    expect(again.status).toBe(409);
    expect((await again.json()).id).toBe(lookup.id);
    await poll(lookup.id);
  });
  it("lets research run alongside an engine job", async () => {
    writeFileSync(fx.p("research-prompt.md"), "research");
    process.env.CLAUDE_CMD = "/usr/bin/true";
    try {
      const scan = await (await jobs.POST(postJson("/api/jobs", { type: "scan" }))).json();
      const r = await jobs.POST(postJson("/api/jobs", { type: "research" }));
      expect(r.status).toBe(202);
      expect((await poll((await r.json()).id)).status).toBe("done");
      await poll(scan.id);
    } finally {
      delete process.env.CLAUDE_CMD;
    }
  });
  it("ends a job that throws with status error", async () => {
    mkdirSync(fx.p("research-prompt.md")); // exists, but reading it throws EISDIR
    const { id } = await (await jobs.POST(postJson("/api/jobs", { type: "research" }))).json();
    const done = await poll(id);
    expect(done.status).toBe("error");
    expect(done.error).toMatch(/EISDIR/);
  });
  it("reports a failing engine as an error", async () => {
    process.env.FAKE_CRATE_FAIL = "1";
    try {
      const { id } = await (await jobs.POST(postJson("/api/jobs", { type: "apply" }))).json();
      const done = await poll(id);
      expect(done.status).toBe("error");
      expect(done.error).toContain("boom");
    } finally {
      delete process.env.FAKE_CRATE_FAIL;
    }
  });
  it("runs rekordbox-sync and rekordbox-playlist as engine jobs", async () => {
    const sync = await (await jobs.POST(postJson("/api/jobs", { type: "rekordbox" }))).json();
    const busy = await jobs.POST(postJson("/api/jobs", { type: "playlist" }));
    expect(busy.status).toBe(409);
    expect((await poll(sync.id)).result).toMatchObject({ ok: true, notImported: 2 });
    const pl = await (await jobs.POST(postJson("/api/jobs", { type: "playlist" }))).json();
    expect((await poll(pl.id)).result).toMatchObject({ path: "/x/crate-import.xml", count: 2 });
    expect(calls().map((c) => c.argv[0])).toEqual(["rekordbox-sync", "rekordbox-playlist"]);
  });
  it("runs rekordbox-write as an engine job", async () => {
    const w = await (await jobs.POST(postJson("/api/jobs", { type: "rbwrite" }))).json();
    expect((await poll(w.id)).result).toMatchObject({ ok: true, backup: "master-20261207-020304", tags: 3, playlists: 92 });
    expect(calls().map((c) => c.argv[0])).toEqual(["rekordbox-write"]);
  });
  it("rejects an unknown type and 404s an unknown job", async () => {
    expect((await jobs.POST(postJson("/api/jobs", { type: "rm" }))).status).toBe(400);
    expect((await job.GET(req("/api/jobs/x"), ctx({ id: "x" }))).status).toBe(404);
  });
  it("409s research when the prompt file is missing", async () => {
    const r = await jobs.POST(postJson("/api/jobs", { type: "research" }));
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/research-prompt\.md/);
    expect((await research.POST(postJson("/api/research", {}))).status).toBe(409);
  });
});

describe("settings", () => {
  it("returns the settings file", async () => {
    const d = await (await settings.GET()).json();
    expect(d.library).toBe(fx.p("library"));
    expect(d.libraryExists).toBe(true);
  });
  it("reports a missing DJ folder", async () => {
    await settings.PUT(postJson("/api/settings", { sources: [], library: fx.p("nope"), quarantine: fx.p("quarantine") }, {}, "PUT"));
    expect((await (await settings.GET()).json()).libraryExists).toBe(false);
  });
  it("saves valid settings and keeps the other keys", async () => {
    const r = await settings.PUT(postJson("/api/settings", { sources: ["~/Soulseek", "/Volumes/x"], library: "~/Music/DJ", quarantine: "~/Music/Q" }, {}, "PUT"));
    expect(r.status).toBe(200);
    const saved = JSON.parse(readFileSync(fx.p("settings.json"), "utf8"));
    expect(saved).toMatchObject({ sources: ["~/Soulseek", "/Volumes/x"], library: "~/Music/DJ", state: fx.p("state.json") });
  });
  it("saves through the engine, which locks the settings file", async () => {
    const body = { sources: ["/a"], library: "/b", quarantine: "/c", bandcampFan: "fan" };
    expect((await settings.PUT(postJson("/api/settings", body, {}, "PUT"))).status).toBe(200);
    expect(calls()).toEqual([{ argv: ["settings-set", "--settings", fx.p("settings.json")], stdin: JSON.stringify(body) }]);
  });
  it("rejects relative paths and wrong types", async () => {
    const put = (b: unknown) => settings.PUT(postJson("/api/settings", b, {}, "PUT"));
    expect((await put({ sources: ["music"], library: "/a", quarantine: "/b" })).status).toBe(400);
    expect((await put({ sources: "/a", library: "/a", quarantine: "/b" })).status).toBe(400);
    expect((await put({ sources: ["/a"], library: 3, quarantine: "/b" })).status).toBe(400);
  });
});

describe("readJsonCached", () => {
  it("returns the same parsed object until the file's mtime changes", async () => {
    const file = fx.p("library.json");
    const a = await readJsonCached(file);
    expect(await readJsonCached(file)).toBe(a);
    writeFileSync(file, JSON.stringify({ tracks: {} }));
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    const b = await readJsonCached<{ tracks: object }>(file);
    expect(b).not.toBe(a);
    expect(b?.tracks).toEqual({});
  });
  it("returns null for a missing file", async () => {
    expect(await readJsonCached(fx.p("nope.json"))).toBeNull();
  });
});
