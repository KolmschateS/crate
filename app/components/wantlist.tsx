"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Copy, Heart, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ALL, FilterSelect, ago } from "@/components/library";
import { useJobs } from "@/components/jobs";
import { RowMenu } from "@/components/track-menu";
import { send, useJson } from "@/lib/client";
import { soulseekQuery } from "@/lib/soulseek";
import type { WantItem, Wantlist } from "@/lib/types";
import { HAVE, WANT_SORTS, type WantSort, countText, filterWants, haveText, sortWants } from "@/lib/wantlist";
import { cn, safeUrl } from "@/lib/utils";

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

function HaveMark({ text }: { text: string | null }) {
  return text ? <span className="shrink-0 rounded-md border px-1.5 text-xs text-muted-foreground">{text}</span> : null;
}

function CopyButton({ query, label }: { query: string; label: string }) {
  return (
    <Button variant="ghost" size="icon-sm" className="max-sm:size-10" aria-label={label} title={query} onClick={() => copyQuery(query)}>
      <Copy />
    </Button>
  );
}

function Row({ item, reload, onOpen }: { item: WantItem; reload: () => void; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const loading = useTracklist(item.id, open && !item.tracks, reload);
  const name = `${item.artist} – ${item.title ?? ""}`;
  const toggleLike = async () => {
    const r = await send("/api/wantlist/like", { id: item.id, liked: !item.liked }, "PUT");
    if (r.ok) reload();
    else toast.error("Could not save the like");
  };
  const query = soulseekQuery(item.artist, item.title);
  const menu = [
    { label: item.liked ? "Unlike" : "Like", onClick: toggleLike },
    { label: "Copy Soulseek search", onClick: () => copyQuery(query) },
    ...(safeUrl(item.uri) ? [{ label: "Open on Discogs", onClick: () => window.open(item.uri, "_blank", "noopener,noreferrer") }] : []),
  ];
  return (
    <li className="border-b border-border/40 [content-visibility:auto]">
      <RowMenu label={name} groups={[menu]}>
        {(button) => <div className="group/row flex items-center gap-1 py-1.5">
          <button onClick={() => { if (!open) onOpen(); setOpen(!open); }} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-muted/50">
            <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{name}</span>
              <span className="block truncate text-xs text-muted-foreground">{[item.label, item.catno, item.year].filter(Boolean).join(" · ")}</span>
            </span>
            <HaveMark text={haveText(item)} />
          </button>
          <Button variant="ghost" size="icon-sm" className="max-sm:size-10" aria-label={item.liked ? `Unlike ${name}` : `Like ${name}`} aria-pressed={item.liked} onClick={toggleLike}>
            <Heart className={cn(item.liked && "fill-current")} />
          </Button>
          <CopyButton query={query} label={`Copy search for ${name}`} />
          {button}
        </div>}
      </RowMenu>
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
              <HaveMark text={t.have && HAVE[t.have]} />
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
  const router = useRouter();
  const sp = useSearchParams();
  const q = sp.get("q") ?? "";
  const label = sp.get("label") ?? "";
  const year = sp.get("year") ?? "";
  const style = sp.get("style") ?? "";
  const liked = sp.has("liked");
  const missing = sp.has("missing");
  const sort: WantSort = Object.hasOwn(WANT_SORTS, sp.get("sort") ?? "") ? (sp.get("sort") as WantSort) : "added";
  /** Filters and sort live in the URL, like the library: back/forward and links work. */
  const set = (k: string, v: string | boolean) => {
    const p = new URLSearchParams(sp.toString());
    if (v === false || v === "" || (k === "sort" && v === "added")) p.delete(k);
    else p.set(k, v === true ? "1" : v);
    router.replace(p.size ? `/wantlist?${p}` : "/wantlist", { scroll: false });
  };
  const [opened, setOpened] = useState(() => new Set<string>());
  const syncing = jobs.wantlist?.status === "running";
  const items = useMemo(() => data?.items ?? [], [data]);
  const distinct = (k: "label" | "year" | "styles") =>
    Object.fromEntries([...new Set(items.flatMap((i) => i[k]).filter((v) => v != null && v !== ""))].sort().map((v) => [String(v), String(v)]));
  const shown = useMemo(
    () => sortWants(filterWants(items, { q, label, year, style, liked, missing }, opened), sort),
    [items, q, label, year, style, liked, missing, opened, sort],
  );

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
            {data ? `${countText(shown.length, items.length)}${data.updatedAt ? ` · synced ${ago(data.updatedAt)}` : ""}` : "Loading…"}
          </p>
        </div>
        <Button variant="secondary" disabled={syncing} onClick={() => start("wantlist")}>
          <RefreshCw className={cn(syncing && "animate-spin")} /> Sync
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search wantlist" placeholder="Search artist, title, label" className="border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => set("q", e.target.value)} />
        </div>
        <FilterSelect label="Label" value={label} onChange={(v) => set("label", v)} items={{ [ALL]: "All labels", ...distinct("label") }} />
        <FilterSelect label="Year" value={year} onChange={(v) => set("year", v)} items={{ [ALL]: "All years", ...distinct("year") }} />
        <FilterSelect label="Style" value={style} onChange={(v) => set("style", v)} items={{ [ALL]: "All styles", ...distinct("styles") }} />
        <Button variant={liked ? "default" : "outline"} size="sm" aria-pressed={liked} onClick={() => set("liked", !liked)}>Liked only</Button>
        <Button variant={missing ? "default" : "outline"} size="sm" aria-pressed={missing} onClick={() => set("missing", !missing)}>Not yet in my library</Button>
        <FilterSelect label="Sort" value={sort} onChange={(v) => set("sort", v)} items={WANT_SORTS} />
      </div>
      <ul>
        {data && shown.length === 0 && <li className="py-10 text-center text-sm text-muted-foreground">No releases match.</li>}
        {shown.map((i) => <Row key={i.id} item={i} reload={reload} onOpen={() => setOpened((s) => new Set(s).add(i.id))} />)}
      </ul>
    </div>
  );
}
