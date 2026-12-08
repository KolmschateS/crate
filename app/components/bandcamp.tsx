"use client";

import { useState } from "react";
import { RefreshCw, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useJobs } from "@/components/jobs";
import { useJson } from "@/lib/client";
import { plural } from "@/lib/utils";
import type { BandcampList, BandcampStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const LABEL: Record<BandcampStatus, string> = { in_library: "In library", in_inbox: "In inbox", downloaded: "Downloaded", missing: "Missing" };

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

export function BandcampView() {
  const { jobs, start, finished } = useJobs();
  const { data } = useJson<BandcampList>("/api/bandcamp", 0, [finished]);
  const [all, setAll] = useState(false);
  const syncing = jobs.bandcamp?.status === "running";
  const downloading = jobs.bandcampDownload?.status === "running";
  const items = data?.items ?? [];
  const missing = items.filter((i) => i.status === "missing");
  const rows = all ? items : missing;

  if (data && !data.syncedAt) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-6 md:px-10 md:py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Bandcamp</h1>
        <div className="mt-8 flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
          <ShoppingBag className="size-8 text-muted-foreground" />
          <div>
            <p className="font-medium">No purchases yet</p>
            <p className="text-sm text-muted-foreground">Set your Bandcamp username in Settings, then sync your collection.</p>
          </div>
          <Button disabled={syncing} onClick={() => start("bandcamp")}>Sync</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-10 md:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Bandcamp</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {data ? `${plural(items.length, "purchase")} · synced ${day(data.syncedAt)}` : "Loading…"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" disabled={syncing || downloading} onClick={() => start("bandcamp")}>
            <RefreshCw className={cn(syncing && "animate-spin")} /> Sync
          </Button>
          <Button disabled={!missing.length || syncing || downloading} onClick={() => start("bandcampDownload")}>
            Download missing ({missing.length})
          </Button>
        </div>
      </div>
      {jobs.bandcampDownload?.status === "done" && <p className="-mt-3 text-sm text-muted-foreground">Run Scan in Inbox to check the files.</p>}
      <div className="flex gap-1" role="group" aria-label="Filter">
        <Button size="sm" variant={all ? "ghost" : "secondary"} aria-pressed={!all} onClick={() => setAll(false)}>Missing</Button>
        <Button size="sm" variant={all ? "secondary" : "ghost"} aria-pressed={all} onClick={() => setAll(true)}>All</Button>
      </div>
      <ul>
        {data && rows.length === 0 && <li className="py-10 text-center text-sm text-muted-foreground">{all ? "No purchases." : "Nothing missing."}</li>}
        {rows.map((i) => (
          <li key={i.key} className="flex items-center gap-3 border-b border-border/40 px-1 py-2 text-sm">
            {i.art ? (
              // eslint-disable-next-line @next/next/no-img-element -- small remote thumbnail, no optimisation wanted
              <img src={i.art} alt="" width={36} height={36} loading="lazy" className="size-9 shrink-0 rounded object-cover" />
            ) : (
              <div className="size-9 shrink-0 rounded bg-muted" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate">{i.artist} – <span className="font-medium">{i.title}</span></p>
              <p className="text-xs text-muted-foreground">{day(i.purchased)}</p>
            </div>
            <span className={cn("shrink-0 text-xs", i.status === "missing" ? "text-foreground" : "text-muted-foreground")}>{LABEL[i.status]}</span>
            {i.status === "missing" && (
              <Button size="sm" variant="ghost" aria-label={`Download ${i.artist} – ${i.title}`} disabled={syncing || downloading} onClick={() => start("bandcampDownload", i.key)}>
                Download
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
