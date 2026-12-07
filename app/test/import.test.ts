import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeFixture, postJson } from "./fixture";
import * as route from "@/app/api/import/route";
import { formatSize, groupImports, pickedSize, toggleAll, type ImportFile } from "@/lib/imports";

const f = (name: string, folder: string, mtime: number, size = 1): ImportFile => ({ path: `/dl/${folder}/${name}`, name, folder, size, mtime });

describe("import selection", () => {
  const files = [f("old.mp3", "", 1), f("b.aiff", "Label/EP", 5), f("new.zip", "", 9), f("a.aiff", "Label/EP", 3)];

  it("groups files by folder, newest folder and newest file first", () => {
    expect(groupImports(files).map((g) => [g.folder, g.files.map((x) => x.name)])).toEqual([
      ["", ["new.zip", "old.mp3"]],
      ["Label/EP", ["b.aiff", "a.aiff"]],
    ]);
  });
  it("searches file and folder names, ignoring case", () => {
    expect(groupImports(files, "label").flatMap((g) => g.files.map((x) => x.name))).toEqual(["b.aiff", "a.aiff"]);
    expect(groupImports(files, "NEW").flatMap((g) => g.files.map((x) => x.name))).toEqual(["new.zip"]);
  });
  it("select-all per folder picks every file, or clears them when all are picked", () => {
    const ep = ["/dl/Label/EP/a.aiff", "/dl/Label/EP/b.aiff"];
    const one = toggleAll(new Set(["/dl/Label/EP/a.aiff", "/dl//old.mp3"]), ep);
    expect([...one].sort()).toEqual(["/dl//old.mp3", ...ep]);
    expect([...toggleAll(one, ep)]).toEqual(["/dl//old.mp3"]);
  });
  it("adds up the size of the picked files", () => {
    const sized = [f("a.mp3", "", 1, 1_500_000), f("b.mp3", "", 1, 2_000_000_000), f("c.mp3", "", 1, 7)];
    expect(pickedSize(sized, new Set(["/dl//a.mp3", "/dl//b.mp3"]))).toBe(2_001_500_000);
    expect(formatSize(1_500_000)).toBe("1.5 MB");
    expect(formatSize(2_001_500_000)).toBe("2.0 GB");
  });
});

let fx: ReturnType<typeof makeFixture>;
beforeEach(() => {
  fx = makeFixture();
  process.env.FAKE_CRATE_LOG = fx.p("calls.log");
});
afterEach(() => { delete process.env.FAKE_CRATE_LOG; });

const calls = (): { argv: string[]; stdin: string }[] =>
  existsSync(fx.p("calls.log")) ? readFileSync(fx.p("calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

describe("import route", () => {
  it("lists the files in the import folders", async () => {
    const r = await route.GET();
    expect(r.status).toBe(200);
    expect((await r.json()).files[0]).toMatchObject({ name: "Album.zip", folder: "" });
    expect(calls()[0].argv[0]).toBe("import-list");
  });
  it("moves the picked paths through the engine", async () => {
    const r = await route.POST(postJson("/api/import", { paths: ["/dl/a.mp3", "/dl/EP/b.aiff"] }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ moved: [{ from: "/dl/a.mp3", to: "/imports/a.mp3" }, { from: "/dl/EP/b.aiff", to: "/imports/b.aiff" }], failed: [] });
    expect(calls()[0]).toEqual({ argv: ["import-move", "--settings", fx.p("settings.json")], stdin: JSON.stringify({ paths: ["/dl/a.mp3", "/dl/EP/b.aiff"] }) });
  });
  it.each([[{}], [{ paths: [] }], [{ paths: "a.mp3" }], [{ paths: [1] }], [{ paths: ["x".repeat(5000)] }]])("refuses a bad body %j", async (body) => {
    expect((await route.POST(postJson("/api/import", body))).status).toBe(400);
    expect(calls()).toEqual([]);
  });
  it("refuses a foreign origin", async () => {
    const r = await route.POST(postJson("/api/import", { paths: ["/dl/a.mp3"] }, { origin: "http://evil.test" }));
    expect(r.status).toBe(403);
  });
  it("passes the engine's error on", async () => {
    process.env.FAKE_CRATE_FAIL = "1";
    try {
      const r = await route.GET();
      expect(r.status).toBe(500);
      expect((await r.json()).error).toBeTruthy();
    } finally {
      delete process.env.FAKE_CRATE_FAIL;
    }
  });
});
