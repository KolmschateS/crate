// The app reads Crate's vocabulary from the engine: tests/fixtures (shared with pytest) hold for `crate vocab` and the
// app's helpers on it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { toCamelot } from "@/lib/browse";
import { familyOf, rivals } from "@/lib/rekordbox";

const root = path.join(import.meta.dirname, "../..");
const fixture = (name: string) => JSON.parse(readFileSync(path.join(root, "tests/fixtures", name), "utf8"));
const dir = mkdtempSync(path.join(tmpdir(), "crate-vocab-"));
const settings = path.join(dir, "settings.json");
writeFileSync(settings, JSON.stringify(Object.fromEntries(["state", "libraryIndex", "rekordboxIndex", "cache"].map((k) => [k, path.join(dir, k)]))));
const vocab = JSON.parse(execFileSync("uv", ["run", "--directory", root, "crate", "vocab", "--settings", settings], { encoding: "utf8" }));

describe("shared vocabulary", () => {
  it("reads every key notation through the engine's key table", () => {
    const keys: Record<string, string | null> = fixture("keys.json");
    expect(Object.fromEntries(Object.keys(keys).map((k) => [k, toCamelot(vocab.keys, k)]))).toEqual(keys);
    expect([null, undefined, "constructor"].map((k) => toCamelot(vocab.keys, k))).toEqual([null, null, null]);
  });

  it("finds a track's family and a tag's one-of rivals like the engine", () => {
    const t = fixture("tags.json");
    for (const c of t.familyOf) expect(familyOf(c.tags, t.families)).toBe(c.family);
    for (const c of t.rivals) expect(rivals(t.tagSets, c.tag)).toEqual(c.rivals);
  });
});
