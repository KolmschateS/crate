import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx, makeFixture, req } from "./fixture";
import * as audio from "@/app/api/audio/[scope]/[id]/route";
import { needsTranscode, playable, prunePreviews, previewName } from "@/lib/server/preview";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_FFMPEG_LOG = fx.p("ffmpeg.log");
});
const ffmpegCalls = () =>
  existsSync(fx.p("ffmpeg.log")) ? readFileSync(fx.p("ffmpeg.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]) : [];

describe("needsTranscode", () => {
  it("leaves formats Chrome plays alone", () => {
    for (const f of ["a.mp3", "a.m4a", "a.aac", "a.wav", "a.flac", "a.ogg", "a.opus", "A.MP3"]) expect(needsTranscode(f)).toBe(false);
  });
  it("converts AIFF and anything else", () => {
    for (const f of ["a.aiff", "a.aif", "A.AIFF", "a.wma", "a.alac", "noext"]) expect(needsTranscode(f)).toBe(true);
  });
});

describe("previewName", () => {
  it("is a FLAC name stable per file and mtime", () => {
    expect(previewName("/m/a.aiff", 1000.7)).toBe(previewName("/m/a.aiff", 1000.7));
    expect(previewName("/m/a.aiff", 1000.7)).toMatch(/^[0-9a-f]{16}-1000\.flac$/);
  });
  it("changes when the file or its mtime changes", () => {
    expect(previewName("/m/a.aiff", 1000)).not.toBe(previewName("/m/a.aiff", 2000));
    expect(previewName("/m/a.aiff", 1000)).not.toBe(previewName("/m/b.aiff", 1000));
  });
});

describe("playable", () => {
  it("returns a browser format as is, without ffmpeg", async () => {
    expect(await playable(fx.p("inbox/a.mp3"), fx.p("cache"))).toBe(fx.p("inbox/a.mp3"));
    expect(ffmpegCalls()).toEqual([]);
  });
  it("converts an AIFF once into the cache's preview folder", async () => {
    const src = fx.p("library/Techno/x.aiff");
    const out = await playable(src, fx.p("cache"));
    expect(out).toBe(path.join(fx.p("cache"), "preview", previewName(src, statSync(src).mtimeMs)));
    expect(readFileSync(out)).toEqual(readFileSync(src));
    expect(await playable(src, fx.p("cache"))).toBe(out);
    expect(ffmpegCalls()).toHaveLength(1);
    expect(ffmpegCalls()[0]).toEqual(expect.arrayContaining(["-i", src, "-c:a", "flac"]));
  });
  it("reads only local files (-protocol_whitelist file before -i)", async () => {
    await playable(fx.p("library/Techno/x.aiff"), fx.p("cache"));
    const args = ffmpegCalls()[0];
    const w = args.indexOf("-protocol_whitelist");
    expect(args[w + 1]).toBe("file");
    expect(w).toBeGreaterThan(-1);
    expect(w).toBeLessThan(args.indexOf("-i"));
  });
  it("drops the older copy of a file when it changed", async () => {
    const src = fx.p("library/Techno/x.aiff");
    const first = await playable(src, fx.p("cache"));
    utimesSync(src, new Date(), new Date(Date.now() + 60_000));
    const second = await playable(src, fx.p("cache"));
    expect(second).not.toBe(first);
    expect(readdirSync(fx.p("cache/preview"))).toEqual([path.basename(second)]);
  });
  it("runs ffmpeg once for concurrent first requests", async () => {
    const src = fx.p("library/Techno/x.aiff");
    const outs = await Promise.all([1, 2, 3].map(() => playable(src, fx.p("cache"))));
    expect(new Set(outs).size).toBe(1);
    expect(ffmpegCalls()).toHaveLength(1);
  });
  it("throws on an ffmpeg failure, leaves no partial file and retries next time", async () => {
    const src = fx.p("library/fail.aiff");
    writeFileSync(src, "x");
    await expect(playable(src, fx.p("cache"))).rejects.toThrow(/Invalid data/);
    expect(readdirSync(fx.p("cache/preview"))).toEqual([]);
    await expect(playable(src, fx.p("cache"))).rejects.toThrow();
    expect(ffmpegCalls()).toHaveLength(2);
  });
});

describe("prunePreviews", () => {
  const file = (name: string, bytes: number, ageS: number) => {
    const f = fx.p(`cache/preview/${name}`);
    writeFileSync(f, Buffer.alloc(bytes));
    const t = new Date(Date.now() - ageS * 1000);
    utimesSync(f, t, t);
  };
  it("removes the least recently used copies until the folder fits", async () => {
    mkdirSync(fx.p("cache/preview"), { recursive: true });
    file("old-1.flac", 400, 300);
    file("mid-1.flac", 400, 200);
    file("new-1.flac", 400, 100);
    await prunePreviews(fx.p("cache/preview"), 1000);
    expect(readdirSync(fx.p("cache/preview")).sort()).toEqual(["mid-1.flac", "new-1.flac"]);
  });
  it("removes leftover .tmp files but not one being written", async () => {
    mkdirSync(fx.p("cache/preview"), { recursive: true });
    file("a-1.flac.123.tmp", 10, 7200);
    file("b-1.flac.123.tmp", 10, 5);
    await prunePreviews(fx.p("cache/preview"), 1e9);
    expect(readdirSync(fx.p("cache/preview"))).toEqual(["b-1.flac.123.tmp"]);
  });
  it("does nothing without a folder", async () => {
    await expect(prunePreviews(fx.p("cache/none"), 10)).resolves.toBeUndefined();
  });
});

describe("audio route with conversion", () => {
  it("serves an AIFF as cached FLAC with Range support and leaves the source alone", async () => {
    const src = fx.p("library/Techno/x.aiff");
    const before = statSync(src).mtimeMs;
    const r = await audio.GET(req("/api/audio/library/l1", { headers: { range: "bytes=10-19" } }), ctx({ scope: "library", id: "l1" }));
    expect(r.status).toBe(206);
    expect(r.headers.get("content-type")).toBe("audio/flac");
    expect(r.headers.get("content-range")).toBe("bytes 10-19/1000");
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(statSync(src).mtimeMs).toBe(before);
  });
  it("answers 500 with the reason when ffmpeg fails", async () => {
    const lib = JSON.parse(readFileSync(fx.p("library.json"), "utf8"));
    lib.tracks.l1.path = fx.p("library/fail.aiff");
    writeFileSync(fx.p("library/fail.aiff"), "x");
    writeFileSync(fx.p("library.json"), JSON.stringify(lib));
    const r = await audio.GET(req("/api/audio/library/l1"), ctx({ scope: "library", id: "l1" }));
    expect(r.status).toBe(500);
    expect((await r.json()).error).toMatch(/Could not convert/);
  });
  it("still 404s a file outside the roots", async () => {
    expect((await audio.GET(req("/api/audio/inbox/out"), ctx({ scope: "inbox", id: "out" }))).status).toBe(404);
  });
});
