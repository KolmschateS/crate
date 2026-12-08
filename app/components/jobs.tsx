"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { send } from "@/lib/client";
import { JOBS, type JobSpec } from "@/lib/engine";
import type { Job, JobType } from "@/lib/types";

function announce(job: Job) {
  const spec: JobSpec = JOBS[job.type];
  if (job.status === "error") return toast.error(`${spec.label} failed`, { description: job.error });
  const t = spec.done?.((job.result ?? {}) as Record<string, unknown>);
  if (t) toast[t.warn ? "warning" : "success"](t.title, { description: t.description, duration: t.warn ? 12000 : undefined });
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
    toast.error(`Could not start: ${JOBS[type].label.toLowerCase()}`, { description: data.error });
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
