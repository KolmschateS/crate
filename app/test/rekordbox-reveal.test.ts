import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFixture, postJson } from "./fixture";

const opened = vi.hoisted(() => [] as string[][]);
vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  execFile: (cmd: string, args: string[], cb: (e: Error | null) => void) => {
    opened.push([cmd, ...args]);
    cb(null);
  },
}));

import * as reveal from "@/app/api/rekordbox/reveal-import/route";

beforeEach(() => {
  makeFixture();
  opened.length = 0;
});

describe("reveal import playlist", () => {
  it("reveals the engine's import playlist in Finder, ignoring any path in the body", async () => {
    const r = await reveal.POST(postJson("/api/rekordbox/reveal-import", { path: "/etc/passwd" }));
    expect(r.status).toBe(200);
    expect(opened).toEqual([["open", "-R", "/x/Import into Rekordbox.m3u8"]]);
  });
  it("guards against foreign origins without opening anything", async () => {
    expect((await reveal.POST(postJson("/api/rekordbox/reveal-import", {}, { origin: "http://evil.test" }))).status).toBe(403);
    expect(opened).toEqual([]);
  });
});
