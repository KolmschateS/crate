import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { crateRoot } from "./config";
import { errorText, parseJson, run, runCrate, type RunResult } from "./crate";
import type { Job, JobType } from "@/lib/types";

/** Jobs that write no engine files, so they may run beside an engine job. */
type Side = "research" | "gigparse";
const side = (t: JobType): t is Side => t === "research" || t === "gigparse";

const CRATE_CMDS: Record<Exclude<JobType, Side>, string> = {
  scan: "scan", index: "index", apply: "apply-approved", lookup: "lookup", rekordbox: "rekordbox-sync", playlist: "rekordbox-playlist",
  wantlist: "discogs-wants", vinyl: "discogs-collection", bandcamp: "bandcamp-sync", bandcampDownload: "bandcamp-download", rbwrite: "rekordbox-write", setExport: "set-export", playlistWrite: "playlist-write",
  analyze: "analyze", dupes: "dupes", map: "map",
};
export const JOB_TYPES = ["scan", "index", "apply", "lookup", "research", "rekordbox", "playlist", "wantlist", "vinyl", "bandcamp", "bandcampDownload", "rbwrite", "setExport", "analyze", "dupes", "map", "gigparse", "playlistWrite"] as const;

// shortcut: in-memory registry, lost on restart and never pruned; fine for one local user.
const g = globalThis as unknown as { crateJobs?: Map<string, Job> };
const jobs = (g.crateJobs ??= new Map());

export const getJob = (id: string) => jobs.get(id);

/** The running engine job (anything but research and gigparse), if any. */
export const engineBusy = (): Job | undefined => [...jobs.values()].find((j) => j.status === "running" && !side(j.type));

export const promptPath = () => path.join(crateRoot(), "research-prompt.md");
export const gigPromptPath = () => path.join(crateRoot(), "gig-prompt.md");

async function research(): Promise<RunResult> {
  const prompt = await readFile(promptPath(), "utf8");
  const args = ["-p", prompt, "--allowedTools", "Read,WebSearch,WebFetch,Bash(uv run crate patch:*)"];
  return run(process.env.CLAUDE_CMD ?? "claude", args, { cwd: crateRoot() });
}

/** The DJ's gig description -> constraints: Claude (no tools, no MCP servers, in an empty folder) reads it with only
 * `crate gig-context` beside it; the engine's gig-check clamps what comes back. */
async function gigparse(description: string): Promise<RunResult> {
  const ctx = await runCrate("gig-context");
  if (ctx.code !== 0) return ctx;
  const prompt = `${await readFile(gigPromptPath(), "utf8")}\nDescription:\n${description}\n\nContext:\n${ctx.stdout.trim()}\n`;
  const dir = await mkdtemp(path.join(tmpdir(), "crate-gig-"));
  try {
    const r = await run(process.env.CLAUDE_CMD ?? "claude", ["-p", prompt, "--tools", "", "--strict-mcp-config"], { cwd: dir });
    if (r.code !== 0) return r;
    const answer = r.stdout.slice(r.stdout.indexOf("{"), r.stdout.lastIndexOf("}") + 1);
    return answer ? runCrate("gig-check", { stdin: answer }) : { ...r, code: 1, stderr: "Claude answered without constraints" };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function startJob(type: JobType, args: string[] = []): Promise<{ job: Job } | { error: string; status: number; id?: string }> {
  // scan, index, apply, lookup, rekordbox, playlist and the bandcamp jobs all write engine files without a shared lock, so only one runs at a time; research and gigparse may run beside them.
  const engine = (t: JobType) => !side(t);
  const busy = [...jobs.values()].find((j) => j.status === "running" && (engine(type) ? engine(j.type) : j.type === type));
  if (busy) return { error: `A ${busy.type} job is already running`, status: 409, id: busy.id };
  if (side(type)) {
    const prompt = type === "research" ? promptPath() : gigPromptPath();
    try {
      await access(prompt);
    } catch {
      return { error: `Prompt not found: ${prompt}. Add ${path.basename(prompt)} to the crate-tool folder first.`, status: 409 };
    }
  }
  const job: Job = { id: randomUUID(), type, status: "running", progress: null, startedAt: new Date().toISOString() };
  jobs.set(job.id, job);
  const done = type === "research" ? research() : type === "gigparse" ? gigparse(args[0]) : runCrate(CRATE_CMDS[type], { args, onProgress: (p) => (job.progress = p) });
  done.then((r) => {
    if (type === "research") {
      if (r.code === 0) Object.assign(job, { status: "done", result: { output: r.stdout.trim().slice(-2000) } });
      else Object.assign(job, { status: "error", error: errorText(r) });
      return;
    }
    const out = parseJson(r.stdout);
    if (r.code === 0 && out && !("error" in out)) Object.assign(job, { status: "done", result: out });
    else Object.assign(job, { status: "error", error: out && typeof out.error === "string" ? out.error : errorText(r) });
  }, (e: unknown) => Object.assign(job, { status: "error", error: String(e) }));
  return { job };
}
