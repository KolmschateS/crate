import { describe, expect, it } from "vitest";
import { menuFamilies, trackMenu, type TrackAction } from "@/lib/track-menu";
import { VOCAB } from "./fixture";

const ALL: TrackAction[] = ["play", "playNext", "enqueue", "addTo", "similar", "remove"];
const lib = (id: string, rbId?: string) => ({ id, rbId });
const ids = (groups: ReturnType<typeof trackMenu>) => groups.map((g) => g.map((i) => i.action));

describe("trackMenu", () => {
  it("shows every group for one Rekordbox track in a playlist, Remove last and destructive", () => {
    const groups = trackMenu([lib("a", "1")], { actions: ALL, playlist: "Warmup" });
    expect(ids(groups)).toEqual([["play", "playNext", "enqueue"], ["addTo", "similar"], ["remove"]]);
    expect(groups[2][0]).toMatchObject({ label: "Remove from Warmup", keycap: "Del", destructive: true });
  });
  it("has no Remove outside a playlist", () => {
    expect(ids(trackMenu([lib("a", "1")], { actions: ALL }))).toEqual([["play", "playNext", "enqueue"], ["addTo", "similar"]]);
  });
  it("has no Add to… and no Remove without a Rekordbox id", () => {
    expect(ids(trackMenu([lib("a")], { actions: ALL, playlist: "Warmup" }))).toEqual([["play", "playNext", "enqueue"], ["similar"]]);
  });
  it("has no Similar for several tracks", () => {
    expect(ids(trackMenu([lib("a", "1"), lib("b", "2")], { actions: ALL, playlist: "Warmup" }))).toEqual([["play", "playNext", "enqueue"], ["addTo"], ["remove"]]);
  });
  it("has no Play or Similar for tracks without audio (rb: rows)", () => {
    expect(ids(trackMenu([lib("rb:1", "1")], { actions: ALL, playlist: "Warmup" }))).toEqual([["addTo"], ["remove"]]);
  });
  it("only shows the actions the view offers", () => {
    expect(ids(trackMenu([lib("a", "1")], { actions: ["play", "enqueue"] }))).toEqual([["play", "enqueue"]]);
  });
  it("shows the keycaps Space, A and Del", () => {
    const keycaps = trackMenu([lib("a", "1")], { actions: ALL, playlist: "Warmup" }).flat().map((i) => i.keycap);
    expect(keycaps).toEqual(["Space", undefined, undefined, "A", undefined, "Del"]);
  });
  it("leaves the keycaps out where the shortcuts do not work", () => {
    expect(trackMenu([lib("a", "1")], { actions: ALL, playlist: "Warmup", keycaps: false }).flat().some((i) => i.keycap)).toBe(false);
  });
});

describe("menuFamilies", () => {
  it("lists each track's main family once, in families order", () => {
    expect(menuFamilies([["techno"], ["house", "techno"], ["deep"], ["techno"]], VOCAB.families)).toEqual(["house", "techno"]);
  });
});
