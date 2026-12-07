import { access, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { crateRoot } from "./config";
import { errorText, parseJson, run, runCrate, type RunResult } from "./crate";
import type { Job, JobType } from "@/lib/types";

const CRATE_CMDS: Record<Exclude<JobType, "research">, string> = {
  scan: "scan", index: "index", apply: "apply-approved", lookup: "lookup", rekordbox: "rekordbox-sync", playlist: "rekordbox-playlist",
  wantlist: "discogs-wants", vinyl: "discogs-collection", bandcamp: "bandcamp-sync", bandcampDownload: "bandcamp-download", rbwrite: "rekordbox-write", setExport: "set-export",
  analyze: "analyze", dupes: "dupes", map: "map",
};
export const JOB_TYPES = ["scan", "index", "apply", "lookup", "research", "rekordbox", "playlist", "wantlist", "vinyl", "bandcamp", "bandcampDownload", "rbwrite", "setExport", "analyze", "dupes", "map"] as const;

// shortcut: in-memory registry, lost on restart and never pruned; fine for one local user.
const g = globalThis as unknown as { crateJobs?: Map<string, Job> };
const jobs = (g.crateJobs ??= new Map());

export const getJob = (id: string) => jobs.get(id);

/** The running engine job (anything but research), if any. */
export const engineBusy = (): Job | undefined => [...jobs.values()].find((j) => j.status === "running" && j.type !== "research");

export const promptPath = () => path.join(crateRoot(), "research-prompt.md");

async function research(): Promise<RunResult> {
  const prompt = await readFile(promptPath(), "utf8");
  const args = ["-p", prompt, "--allowedTools", "Read,WebSearch,WebFetch,Bash(uv run crate patch:*)"];
  return run(process.env.CLAUDE_CMD ?? "claude", args, { cwd: crateRoot() });
}

export async function startJob(type: JobType, args: string[] = []): Promise<{ job: Job } | { error: string; status: number; id?: string }> {
  // scan, index, apply, lookup, rekordbox, playlist and the bandcamp jobs all write engine files without a shared lock, so only one runs at a time; research may run beside them.
  const engine = (t: JobType) => t !== "research";
  const busy = [...jobs.values()].find((j) => j.status === "running" && (engine(type) ? engine(j.type) : j.type === type));
  if (busy) return { error: `A ${busy.type} job is already running`, status: 409, id: busy.id };
  if (type === "research") {
    try {
      await access(promptPath());
    } catch {
      return { error: `Research prompt not found: ${promptPath()}. Add research-prompt.md to the crate-tool folder first.`, status: 409 };
    }
  }
  const job: Job = { id: randomUUID(), type, status: "running", progress: null, startedAt: new Date().toISOString() };
  jobs.set(job.id, job);
  const done = type === "research" ? research() : runCrate(CRATE_CMDS[type], { args, onProgress: (p) => (job.progress = p) });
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
