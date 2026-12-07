"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Copy, Heart, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ALL, FilterSelect, ago } from "@/components/library";
import { useJobs } from "@/components/jobs";
import { plural, send, useJson } from "@/lib/client";
import { soulseekQuery } from "@/lib/soulseek";
import type { Have, WantItem, Wantlist } from "@/lib/types";
import { cn } from "@/lib/utils";

export async function copyQuery(q: string) {
  try {
    await navigator.clipboard.writeText(q);
    toast.success("Copied", { description: q });
  } catch {
    toast.error("Could not copy");
  }
}

/** Loads a release's tracklist once (the engine caches it), then `done` reloads the list. */
export function useTracklist(id: string, missing: boolean, done: () => void) {
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!missing) return;
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fetch is the effect's purpose
    setLoading(true);
    fetch(`/api/discogs/release/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(async (r) => {
      if (!live) return;
      setLoading(false);
      if (r.ok) done();
      else toast.error("Could not load the tracklist", { description: ((await r.json().catch(() => ({}))) as { error?: string }).error });
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, missing]);
  return loading;
}

const HAVE: Record<string, string> = { library: "in library", inbox: "in inbox" };

function HaveMark({ have }: { have: Have }) {
  return have ? <span className="shrink-0 rounded-md border px-1.5 text-xs text-muted-foreground">{HAVE[have]}</span> : null;
}

function CopyButton({ query, label }: { query: string; label: string }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={query} onClick={() => copyQuery(query)}>
      <Copy />
    </Button>
  );
}

function Row({ item, reload }: { item: WantItem; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const loading = useTracklist(item.id, open && !item.tracks, reload);
  const name = `${item.artist} – ${item.title ?? ""}`;
  const toggleLike = async () => {
    const r = await send("/api/wantlist/like", { id: item.id, liked: !item.liked }, "PUT");
    if (r.ok) reload();
    else toast.error("Could not save the like");
  };
  return (
    <li className="border-b border-border/40 [content-visibility:auto]">
      <div className="flex items-center gap-1 py-1.5">
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-muted/50">
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{[item.label, item.catno, item.year].filter(Boolean).join(" · ")}</span>
          </span>
          <HaveMark have={item.have} />
        </button>
        <Button variant="ghost" size="icon-sm" aria-label={item.liked ? `Unlike ${name}` : `Like ${name}`} aria-pressed={item.liked} onClick={toggleLike}>
          <Heart className={cn(item.liked && "fill-current")} />
        </Button>
        <CopyButton query={soulseekQuery(item.artist, item.title)} label={`Copy search for ${name}`} />
      </div>
      {open && (
        <ul className="pb-2 pl-7">
          {loading && <li className="py-1 text-xs text-muted-foreground">Loading tracklist…</li>}
          {item.tracks?.length === 0 && <li className="py-1 text-xs text-muted-foreground">No tracklist on Discogs.</li>}
          {item.tracks?.map((t, i) => (
            <li key={`${t.position}-${i}`} className="flex items-center gap-2 py-0.5 text-sm">
              <span className="w-8 shrink-0 text-xs text-muted-foreground tabular-nums">{t.position}</span>
              <span className="min-w-0 flex-1 truncate">
                {t.artist !== item.artist && <span className="text-muted-foreground">{t.artist} – </span>}
                {t.title}
              </span>
              <HaveMark have={t.have} />
              <CopyButton query={soulseekQuery(t.artist, t.title, t.remix)} label={`Copy search for ${t.title}`} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function WantlistView() {
  const { jobs, start, finished } = useJobs();
  const { data, reload } = useJson<Wantlist>("/api/wantlist", 0, [finished]);
  const [q, setQ] = useState("");
  const [label, setLabel] = useState("");
  const [year, setYear] = useState("");
  const [liked, setLiked] = useState(false);
  const [missing, setMissing] = useState(false);
  const syncing = jobs.wantlist?.status === "running";
  const items = useMemo(() => data?.items ?? [], [data]);
  const distinct = (k: "label" | "year") =>
    Object.fromEntries([...new Set(items.map((i) => i[k]).filter((v) => v != null && v !== ""))].sort().map((v) => [String(v), String(v)]));
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter(
      (i) =>
        (!label || i.label === label) &&
        (!year || String(i.year) === year) &&
        (!liked || i.liked) &&
        (!missing || i.have !== "library") &&
        (!needle || [i.artist, i.title, i.label].some((v) => (v ?? "").toLowerCase().includes(needle))),
    );
  }, [items, q, label, year, liked, missing]);

  if (data && !data.updatedAt) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-6 md:px-10 md:py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Wantlist</h1>
        <div className="mt-8 flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
          <p className="text-sm text-muted-foreground">Read your Discogs wantlist once to search it here.</p>
          <Button disabled={syncing} onClick={() => start("wantlist")}>Sync wantlist</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-10 md:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Wantlist</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {data ? `${plural(items.length, "release")}${data.updatedAt ? ` · synced ${ago(data.updatedAt)}` : ""}` : "Loading…"}
          </p>
        </div>
        <Button variant="secondary" disabled={syncing} onClick={() => start("wantlist")}>
          <RefreshCw className={cn(syncing && "animate-spin")} /> Sync
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search wantlist" placeholder="Search artist, title, label" className="border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <FilterSelect label="Label" value={label} onChange={setLabel} items={{ [ALL]: "All labels", ...distinct("label") }} />
        <FilterSelect label="Year" value={year} onChange={setYear} items={{ [ALL]: "All years", ...distinct("year") }} />
        <Button variant={liked ? "secondary" : "ghost"} size="sm" aria-pressed={liked} onClick={() => setLiked(!liked)}>Liked only</Button>
        <Button variant={missing ? "secondary" : "ghost"} size="sm" aria-pressed={missing} onClick={() => setMissing(!missing)}>Not yet in my library</Button>
      </div>
      <ul>
        {data && shown.length === 0 && <li className="py-10 text-center text-sm text-muted-foreground">No releases match.</li>}
        {shown.map((i) => <Row key={i.id} item={i} reload={reload} />)}
      </ul>
    </div>
  );
}
