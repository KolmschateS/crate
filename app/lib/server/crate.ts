import { spawn } from "node:child_process";
import { crateRoot, settingsPath } from "./config";
import { guard, json, readBody } from "./http";
import type { Command } from "@/lib/engine";

export type Progress = { done: number; total: number; file: string };
export type RunResult = { code: number | null; stdout: string; stderr: string };

/** Runs a child process; feeds `stdin`, reports JSON progress lines from stderr. */
export function run(cmd: string, args: string[], opts: { cwd?: string; stdin?: string; onProgress?: (p: Progress) => void } = {}) {
  return new Promise<RunResult>((resolve) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "", buf = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => {
      stderr += d;
      buf += d;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        try {
          const e = JSON.parse(line);
          if (e?.event === "progress") opts.onProgress?.({ done: Number(e.done) || 0, total: Number(e.total) || 0, file: String(e.file ?? "") });
        } catch {}
      }
    });
    child.on("error", (e) => resolve({ code: null, stdout, stderr: stderr + String(e) }));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(opts.stdin ?? "");
  });
}

/** `crate <cmd> --settings <file> [...args]`; CRATE_CMD replaces `uv run --directory <crate-tool> crate` (tests use a fake). */
export function runCrate(cmd: Command, opts: { stdin?: string; args?: string[]; onProgress?: (p: Progress) => void } = {}) {
  const tail = [cmd, "--settings", settingsPath(), ...(opts.args ?? [])];
  return process.env.CRATE_CMD
    ? run(process.env.CRATE_CMD, tail, opts)
    : run("uv", ["run", "--directory", crateRoot(), "crate", ...tail], opts);
}

export function parseJson(s: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(s.trim());
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** Last non-progress stderr lines, for an error message. */
export const errorText = (r: RunResult) =>
  r.stderr.split("\n").filter((l) => l.trim() && !l.includes('"event"')).slice(-5).join("\n") || `exited with code ${r.code}`;

/** Answers `crate <cmd>`'s JSON, or {error} with `status` when it fails. */
export async function engineJson(cmd: Command, opts: { stdin?: string; args?: string[] } = {}, status = 400) {
  const r = await runCrate(cmd, opts);
  const out = parseJson(r.stdout);
  if (r.code === 0 && out && !("error" in out)) return json(out);
  return json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, status);
}

/** POST /api/playlists/undo or /redo, {count?}: takes back (or queues again) a whole gesture of `count` ops in one call. */
export async function stepJson(req: Request, cmd: "playlist-undo" | "playlist-redo") {
  const bad = guard(req);
  if (bad) return bad;
  const count = ((await readBody(req)) as { count?: unknown } | undefined)?.count ?? 1;
  if (!(Number.isInteger(count) && (count as number) >= 1 && (count as number) <= 500)) return json({ error: "count must be 1–500" }, 400);
  return engineJson(cmd, { args: ["--count", String(count)] });
}
