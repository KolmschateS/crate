import { existsSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx, makeFixture, req } from "./fixture";
import * as art from "@/app/api/art/[scope]/[id]/route";
import { ART_MAX_BYTES, coverArt } from "@/lib/server/art";
import { PREVIEW_MAX_BYTES } from "@/lib/server/preview";

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_FFMPEG_LOG = fx.p("ffmpeg.log");
});
const ffmpegCalls = () =>
  existsSync(fx.p("ffmpeg.log")) ? readFileSync(fx.p("ffmpeg.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]) : [];
const nopic = () => {
  writeFileSync(fx.p("library/fail.aiff"), "x"); // the fake ffmpeg fails on it, like a file without a picture
  return fx.p("library/fail.aiff");
};
const setTrack = (file: string, scope: "library" | "inbox", id: string, extra: Record<string, unknown> = {}) => {
  const f = scope === "library" ? fx.p("library.json") : fx.p("state.json");
  const data = JSON.parse(readFileSync(f, "utf8"));
  Object.assign(data.tracks[id], { path: file, ...extra });
  writeFileSync(f, JSON.stringify(data));
};

describe("cache caps", () => {
  it("keeps previews under 2 GB and covers under 500 MB", () => {
    expect(PREVIEW_MAX_BYTES).toBe(2e9);
    expect(ART_MAX_BYTES).toBe(500e6);
  });
});

describe("coverArt", () => {
  it("extracts the embedded picture once (local files only), then makes each size once", async () => {
    const src = fx.p("library/Techno/x.aiff");
    const out = await coverArt(src, fx.p("cache"), 256);
    expect(out).toMatch(new RegExp(`^${fx.p("cache/art")}/[0-9a-f]{16}-256\\.jpg$`));
    expect(readFileSync(out!)).toEqual(readFileSync(src));
    const small = await coverArt(src, fx.p("cache"), 64);
    expect(small).toMatch(/-64\.jpg$/);
    await coverArt(src, fx.p("cache"), 256);
    await coverArt(src, fx.p("cache"), 64);
    const calls = ffmpegCalls();
    expect(calls).toHaveLength(3);
    const first = calls[0];
    expect(first[first.indexOf("-i") + 1]).toBe(src);
    expect(first[first.indexOf("-protocol_whitelist") + 1]).toBe("file");
    expect(first.indexOf("-protocol_whitelist")).toBeLessThan(first.indexOf("-i"));
    expect(first).toEqual(expect.arrayContaining(["-an", "-map", "0:v:0", "-frames:v", "1"]));
    expect(first.join(" ")).toMatch(/min\(512,iw\)/);
    expect(calls[1].join(" ")).toMatch(/scale=256:256/);
    expect(calls[2].join(" ")).toMatch(/scale=64:64/);
  });
  it("returns null without a picture and remembers the miss", async () => {
    const src = nopic();
    expect(await coverArt(src, fx.p("cache"), 64)).toBeNull();
    expect(await coverArt(src, fx.p("cache"), 256)).toBeNull();
    expect(ffmpegCalls()).toHaveLength(1);
    expect(readdirSync(fx.p("cache/art")).every((n) => !n.endsWith(".tmp"))).toBe(true);
  });
  it("extracts again when the file changed", async () => {
    const src = fx.p("library/Techno/x.aiff");
    const a = await coverArt(src, fx.p("cache"), 64);
    utimesSync(src, new Date(), new Date(Date.now() + 60_000));
    expect(await coverArt(src, fx.p("cache"), 64)).not.toBe(a);
    expect(ffmpegCalls()).toHaveLength(4);
  });
  it("runs ffmpeg once for concurrent first requests", async () => {
    const outs = await Promise.all([1, 2, 3].map(() => coverArt(fx.p("library/Techno/x.aiff"), fx.p("cache"), 64)));
    expect(new Set(outs).size).toBe(1);
    expect(ffmpegCalls()).toHaveLength(2);
  });
});

describe("art route", () => {
  const get = (scope: string, id: string, size = "64") => art.GET(req(`/api/art/${scope}/${id}?size=${size}`), ctx({ scope, id }));
  it("serves a library track's cover as JPEG", async () => {
    const r = await get("library", "l1");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/jpeg");
    expect(readdirSync(fx.p("cache/art")).some((n) => n.endsWith("-64.jpg"))).toBe(true);
  });
  it("rejects other sizes", async () => {
    expect((await get("library", "l1", "100")).status).toBe(400);
  });
  it("404s a file without a picture and a file outside the roots", async () => {
    setTrack(nopic(), "library", "l1");
    expect((await get("library", "l1")).status).toBe(404);
    expect((await get("inbox", "out")).status).toBe(404);
    expect((await get("nope", "l1")).status).toBe(404);
  });
  it("falls back to the Discogs thumb of a matched inbox track", async () => {
    writeFileSync(fx.p("inbox/fail.aiff"), "x");
    setTrack(fx.p("inbox/fail.aiff"), "inbox", "t1");
    const state = JSON.parse(readFileSync(fx.p("state.json"), "utf8"));
    state.tracks.t1.discogs.thumb = "https://i.discogs.com/t1.jpg";
    writeFileSync(fx.p("state.json"), JSON.stringify(state));
    const r = await get("inbox", "t1");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("https://i.discogs.com/t1.jpg");
  });
  it("takes the thumb from releases.json when the state has none, and never for a possible match", async () => {
    writeFileSync(fx.p("inbox/fail.aiff"), "x");
    setTrack(fx.p("inbox/fail.aiff"), "inbox", "t1");
    writeFileSync(fx.p("releases.json"), JSON.stringify({ "1": { id: 1, thumb: "https://i.discogs.com/r1.jpg" }, "2": { id: 2, thumb: "https://i.discogs.com/r2.jpg" } }));
    expect((await get("inbox", "t1")).headers.get("location")).toBe("https://i.discogs.com/r1.jpg");
    expect((await get("inbox", "up")).status).toBe(404);
  });
});
