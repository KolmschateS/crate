"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { plural, send } from "@/lib/client";
import { deletedLine } from "@/lib/inbox";
import type { Job, JobType } from "@/lib/types";

export const JOB_LABEL: Record<JobType, string> = {
  scan: "Scanning sources",
  index: "Indexing DJ folder",
  apply: "Applying approved tracks",
  lookup: "Looking up on Discogs",
  research: "Researching tracks",
  rekordbox: "Syncing Rekordbox",
  playlist: "Making Rekordbox playlist",
  wantlist: "Syncing Discogs wantlist",
  vinyl: "Syncing Discogs collection",
  bandcamp: "Syncing Bandcamp",
  bandcampDownload: "Downloading from Bandcamp",
  rbwrite: "Writing to Rekordbox",
  setExport: "Exporting set to Rekordbox",
  analyze: "Analysing audio",
  dupes: "Finding duplicates",
  map: "Mapping tracks",
  gigparse: "Reading the gig description",
  playlistWrite: "Writing playlist changes",
};

type ApplyResult = { results?: { id: string; action: string; status: string; error?: string }[]; deleted?: number; freedBytes?: number };

function announce(job: Job) {
  if (job.status === "error") return toast.error(`${JOB_LABEL[job.type]} failed`, { description: job.error });
  const r = (job.result ?? {}) as Record<string, number>;
  if (job.type === "scan") {
    const zipErrors = (job.result as { zipErrors?: { file: string; error: string }[] }).zipErrors ?? [];
    const description = [
      r.unzipped ? `Unzipped ${plural(r.unzipped, "download")}` : "",
      `${r.added ?? 0} added · ${r.updated ?? 0} updated · ${r.removed ?? 0} removed · ${r.total ?? 0} in inbox`,
      zipErrors.length ? `${plural(zipErrors.length, "zip")} could not be unzipped: ${zipErrors[0].error}` : "",
    ].filter(Boolean).join("\n");
    toast.success("Scan finished", { description });
  }
  if (job.type === "index") toast.success("DJ folder indexed", { description: r.total != null ? plural(r.total, "track") : undefined });
  if (job.type === "lookup") toast.success("Discogs lookup finished", { description: [`${r.matched ?? 0} matched`, r.possible ? `${r.possible} possible` : "", `${r.unmatched ?? 0} not found`].filter(Boolean).join(" · ") });
  if (job.type === "rekordbox") toast.success("Rekordbox synced", { description: `${plural(r.tracks ?? 0, "track")} · ${r.notImported ?? 0} not imported · ${r.missing ?? 0} missing` });
  if (job.type === "playlist") toast.success("Playlist made", { description: plural(r.count ?? 0, "track") });
  if (job.type === "wantlist") toast.success("Wantlist synced", { description: plural(r.items ?? 0, "release") });
  if (job.type === "vinyl") toast.success("Collection synced", { description: plural(r.items ?? 0, "record") });
  if (job.type === "bandcamp") toast.success("Bandcamp synced", { description: `${plural(r.total ?? 0, "purchase")} · ${r.missing ?? 0} missing` });
  if (job.type === "bandcampDownload") {
    const { downloaded = 0, failed = [] } = job.result as { downloaded?: number; failed?: { key: string; error: string }[] };
    const description = [`Downloaded ${plural(downloaded, "purchase")}`, ...failed.slice(0, 3).map((f) => f.error)].join("\n");
    if (failed.length) toast.warning(`${plural(failed.length, "download")} failed`, { description, duration: 12000 });
    else toast.success("Bandcamp download finished", { description });
  }
  if (job.type === "setExport") {
    const { folder = "", notInRekordbox: missing = [] } = job.result as { folder?: string; notInRekordbox?: { artist?: string; title?: string }[] };
    const description = [
      `${folder} · ${plural(r.playlists ?? 0, "section list")}`,
      missing.length ? `${plural(missing.length, "track")} not in Rekordbox yet, left out: ${missing.slice(0, 3).map((t) => [t.artist, t.title].filter(Boolean).join(" – ")).join("; ")}` : "",
    ].filter(Boolean).join("\n");
    toast[missing.length ? "warning" : "success"]("Set exported to Rekordbox", { description, duration: missing.length ? 12000 : undefined });
  }
  if (job.type === "rbwrite") {
    const missing = (job.result as { notInRekordbox?: unknown[] }).notInRekordbox?.length ?? 0;
    const description = [
      `${plural(r.tags ?? 0, "tag change")} · ${plural(r.ratings ?? 0, "rating")} · ${plural(r.colors ?? 0, "colour")} · ${plural(r.genres ?? 0, "genre")} · ${plural(r.playlists ?? 0, "playlist")}`,
      missing ? `${plural(missing, "track")} not in Rekordbox yet — import them first` : "",
      r.waitingForImport ? `${plural(r.waitingForImport, "inbox track")} waiting for Rekordbox import before their tags carry over` : "",
    ].filter(Boolean).join("\n");
    toast[missing ? "warning" : "success"]("Written to Rekordbox", { description, duration: missing ? 12000 : undefined });
  }
  if (job.type === "analyze") {
    const { analysed = 0, cached = 0, failed = [] } = job.result as { analysed?: number; cached?: number; failed?: unknown[] };
    const description = [`${plural(analysed, "track")} analysed`, `${cached} unchanged`, failed.length ? plural(failed.length, "failure") : ""];
    toast.success("Audio analysed", { description: description.filter(Boolean).join(" · ") });
  }
  if (job.type === "dupes") {
    const { groups = [], tracks = 0 } = job.result as { groups?: unknown[]; tracks?: number };
    toast.success("Duplicates checked", { description: `${plural(groups.length, "group")} in ${plural(tracks, "track")}` });
  }
  if (job.type === "research") toast.success("Research finished", { description: "Proposals and questions are updated." });
  if (job.type === "apply") {
    const { results: res = [], deleted = 0, freedBytes = 0 } = (job.result as ApplyResult) ?? {};
    const ok = (a: string) => res.filter((x) => x.status === "ok" && x.action === a).length;
    const errs = res.filter((x) => x.status === "error");
    const description = [`Moved ${ok("library")} to the DJ folder · quarantined ${ok("quarantine")} · ${plural(errs.length, "error")}`, deletedLine(deleted, freedBytes)].filter(Boolean).join("\n");
    if (errs.length) toast.warning("Applied with errors", { description: [description, ...errs.slice(0, 3).map((e) => e.error ?? e.id)].join("\n"), duration: 12000 });
    else toast.success("Applied", { description });
  }
}

type Ctx = { jobs: Partial<Record<JobType, Job>>; start: (t: JobType, key?: string) => Promise<void>; finished: number };
const JobsContext = createContext<Ctx>({ jobs: {}, start: async () => {}, finished: 0 });
export const useJobs = () => useContext(JobsContext);

export function JobsProvider({ children }: { children: React.ReactNode }) {
  const [jobs, setJobs] = useState<Partial<Record<JobType, Job>>>({});
  const [finished, setFinished] = useState(0);
  const jobsRef = useRef(jobs);
  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  const start = useCallback(async (type: JobType, key?: string) => {
    const { ok, status, data } = await send<Job & { error?: string; id?: string }>("/api/jobs", { type, key });
    if (ok) return setJobs((j) => ({ ...j, [type]: data }));
    if (status === 409 && data.id) {
      const r = await fetch(`/api/jobs/${data.id}`).then((r) => r.json() as Promise<Job>);
      return setJobs((j) => ({ ...j, [type]: r }));
    }
    toast.error(`Could not start: ${JOB_LABEL[type].toLowerCase()}`, { description: data.error });
  }, []);

  const running = Object.values(jobs).some((j) => j?.status === "running");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      for (const job of Object.values(jobsRef.current)) {
        if (job?.status !== "running") continue;
        const r = await fetch(`/api/jobs/${job.id}`, { cache: "no-store" });
        if (!r.ok) continue;
        const next = (await r.json()) as Job;
        setJobs((j) => ({ ...j, [next.type]: next }));
        if (next.status !== "running") {
          announce(next);
          setFinished((n) => n + 1);
        }
      }
    }, 800);
    return () => clearInterval(t);
  }, [running]);

  const value = useMemo(() => ({ jobs, start, finished }), [jobs, start, finished]);
  return <JobsContext.Provider value={value}>{children}</JobsContext.Provider>;
}
