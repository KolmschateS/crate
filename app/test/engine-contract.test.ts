// The app, its fake engine and the real engine agree on command names: `crate commands` is the source of truth.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FAKE_CRATE } from "./fixture";
import { COMMANDS, JOBS } from "@/lib/engine";

const names = (cmd: string, args: string[]) => Object.keys(JSON.parse(execFileSync(cmd, args, { encoding: "utf8" })).commands).sort();
const engine = names("uv", ["run", "--directory", path.join(import.meta.dirname, "../.."), "crate", "commands"]);
const fake = names(process.execPath, [FAKE_CRATE, "commands"]);
const jobCommands = Object.values(JOBS).flatMap((j) => ("cmd" in j ? [j.cmd] : []));

describe("engine contract", () => {
  it("every command the app runs exists in the engine", () => {
    expect(COMMANDS.filter((c) => !engine.includes(c))).toEqual([]);
  });

  it("every job command is a registered app command", () => {
    expect(jobCommands.filter((c) => !(COMMANDS as readonly string[]).includes(c))).toEqual([]);
  });

  it("the fake only fakes commands the engine still has", () => {
    expect(fake.filter((c) => !engine.includes(c))).toEqual([]);
  });

  it("the fake fakes every command the app runs", () => {
    expect(COMMANDS.filter((c) => !fake.includes(c))).toEqual([]);
  });
});
