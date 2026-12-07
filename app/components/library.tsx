"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, FolderSearch, MoreHorizontal, PanelLeft, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Section, TrackSheet, VerdictBadge } from "@/components/track-sheet";
import { useJobs } from "@/components/jobs";
import { SimilarSection, trackHref } from "@/components/similar";
import { usePlayer } from "@/components/player";
import { FamilyDot, TagEditor } from "@/components/tag-editor";
import { Cover } from "@/components/cover";
import { Fingerprint, FingerprintLegend, TrackFingerprint } from "@/components/fingerprint";
import { ActiveChips, FacetPanel, SortMenu } from "@/components/facets";
import { FolderTree, pathTo, ViewList } from "@/components/folder-tree";
import { plural, send, useJson } from "@/lib/client";
import { activeFilters, browseParams, parseBrowse, type Filters, type Sort } from "@/lib/browse";
import { describeGlyph, trackGlyph, type Compass } from "@/lib/fingerprint";
import { COLOR_HEX, DEFAULT_TAG_SETS, effectiveTags, familyOf } from "@/lib/rekordbox";
import type { Families, LibraryPage, LibraryTrack, QueueEntry, RekordboxMissing, RekordboxWriteStatus, SimilarResult, TagSets, Views } from "@/lib/types";
import { cn } from "@/lib/utils";

const PAGE = 200;
const ROW = 44;
// Columns shown per list width (container queries, so the sidebar can take room); the grid template must list the same columns.
const COLS = [
  { key: "artist", label: "Artist", cls: "" },
  { key: "title", label: "Title", cls: "" },
  { key: "tags", label: "Tags", cls: "@max-2xl:hidden" },
  { key: "label", label: "Label", cls: "@max-4xl:hidden" },
  { key: "year", label: "Year", cls: "@max-3xl:hidden", num: true },
  { key: "bpm", label: "BPM", cls: "@max-lg:hidden", num: true },
  { key: "key", label: "Key", cls: "@max-lg:hidden" },
  { key: "format", label: "Format", cls: "@max-3xl:hidden" },
  { key: "cutoff", label: "Cutoff", cls: "@max-2xl:hidden", num: true },
  { key: "added", label: "Added", cls: "@max-lg:hidden" },
] as const;
const GRID =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_52px_44px] @2xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_52px_44px_96px] @3xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_52px_52px_44px_80px_96px] @4xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_52px_52px_44px_80px_96px]";

// GRID plus the Added column, shown while sorting by added.
const GRID_ADDED =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_52px_44px_88px] @2xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_52px_44px_96px_88px] @3xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_52px_52px_44px_80px_96px_88px] @4xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_52px_52px_44px_80px_96px_88px]";

export const ALL = "__all";

function cell(t: LibraryTrack, key: (typeof COLS)[number]["key"]) {
  if (key === "cutoff") return t.cutoffKhz;
  if (key === "tags") return null;
  if (key === "added") return t.added ? new Date(t.added).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null;
  return t[key];
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export function ago(iso: string) {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (Math.abs(min) < 60) return rtf.format(min, "minute");
  if (Math.abs(min) < 1440) return rtf.format(Math.round(min / 60), "hour");
  return rtf.format(Math.round(min / 1440), "day");
}

const fmtDuration = (s?: number) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : undefined);

export function FilterSelect({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: Record<string, string> }) {
  return (
    <Select value={value || ALL} items={items} onValueChange={(v) => onChange(v === ALL || v == null ? "" : String(v))}>
      <SelectTrigger aria-label={label} className="h-8 w-full sm:w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(items).map(([v, l]) => (
          <SelectItem key={v} value={v}>{l}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SaveView({ onSave }: { onSave: (name: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const save = async () => {
    if (!name.trim()) return;
    await onSave(name.trim());
    setName("");
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="sm" />}>Save view</PopoverTrigger>
      <PopoverContent align="end">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Input autoFocus aria-label="View name" placeholder="View name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}>Save</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function LibraryView() {
  const { jobs, start, finished } = useJobs();
  const router = useRouter();
  const sp = useSearchParams();
  const { filters, sort } = parseBrowse(new URLSearchParams(sp.toString()));
  const viewId = sp.get("view") ?? "";
  const [q, setQ] = useState(filters.q);
  const [page, setPage] = useState<LibraryPage | null>(null);
  const [rows, setRows] = useState<LibraryTrack[]>([]);
  const [selected, setSelected] = useState<LibraryTrack | null>(null);
  const [open, setOpen] = useState(false);
  // null: shown from 1280 px, hidden below; the button pins it open or closed.
  const [side, setSide] = useState<boolean | null>(null);
  const [sheet, setSheet] = useState(false);
  const loading = useRef(false);
  const parent = useRef<HTMLDivElement>(null);

  /** Filters, sort and folder live in the URL: back/forward and links work. `replace` for typing. */
  const go = (f: Filters, s: Sort = sort, replace = false, view = "") => {
    const p = browseParams(f, s);
    if (view) p.set("view", view);
    const url = p.size ? `/library?${p}` : "/library";
    if (replace) router.replace(url, { scroll: false });
    else router.push(url, { scroll: false });
  };
  const setFilters = (f: Filters) => go(f);

  useEffect(() => {
    // The URL changed (back/forward, a chip): the search box follows it.
    setQ(filters.q);
  }, [filters.q]);
  useEffect(() => {
    if (q === filters.q) return;
    const t = setTimeout(() => go({ ...filters, q }, sort, true), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const params = browseParams(filters, sort);
  params.set("limit", String(PAGE));
  const missing = useJson<RekordboxMissing>(filters.rekordbox === "missing" ? "/api/rekordbox" : null, 0, [finished]).data?.missing;
  const base = params.toString();
  const fetchPage = async (offset: number) => {
    const r = await fetch(`/api/library?${base}&offset=${offset}`, { cache: "no-store" });
    return (await r.json()) as LibraryPage;
  };

  useEffect(() => {
    let live = true;
    fetchPage(0).then((d) => {
      if (!live) return;
      setPage(d);
      setRows(d.tracks);
      setSelected((s) => (s && d.tracks.find((t) => t.id === s.id)) || s);
      parent.current?.scrollTo({ top: 0 });
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, finished]);

  // No React Compiler in this app, so the virtualizer's unmemoizable functions are fine.
  // eslint-disable-next-line react-hooks/incompatible-library
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current, estimateSize: () => ROW, overscan: 12 });
  const items = v.getVirtualItems();
  const lastIndex = items.length ? items[items.length - 1].index : 0;
  useEffect(() => {
    if (!page || loading.current || rows.length >= page.total || lastIndex < rows.length - 40) return;
    loading.current = true;
    fetchPage(rows.length).then((d) => {
      setRows((r) => [...r, ...d.tracks]);
      loading.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastIndex, rows.length, page]);

  const active = activeFilters(filters);
  const folderOnly = parseBrowse(new URLSearchParams(filters.playlist ? { playlist: filters.playlist } : {})).filters;
  const [loosen, setLoosen] = useState<{ label: string; without: Filters; n: number }[]>([]);
  const [inFolder, setInFolder] = useState<number | null>(null);
  useEffect(() => {
    // No result: what removing each active filter would show. A filtered folder: its unfiltered size.
    let live = true;
    const total = async (f: Filters) => ((await (await fetch(`/api/library?${browseParams(f, sort)}&limit=0`, { cache: "no-store" })).json()) as LibraryPage).total;
    setLoosen([]);
    setInFolder(null);
    if (page?.total === 0 && active.length)
      Promise.all(active.map(async (a) => ({ ...a, n: await total(a.without) }))).then((r) => live && setLoosen(r.filter((a) => a.n > 0).sort((a, b) => b.n - a.n)));
    if (page && filters.playlist && active.length) total(folderOnly).then((n) => live && setInFolder(n));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const indexing = jobs.index?.status === "running";
  const cols = COLS.filter((c) => c.key !== "added" || sort.key === "added");
  const grid = sort.key === "added" ? GRID_ADDED : GRID;
  const toggleSort =(key: string) => go(filters, { key, dir: sort.key === key && sort.dir === "asc" ? "desc" : "asc" });
  const updated = page?.updatedAt ? new Date(page.updatedAt) : null;
  const sync = page?.rekordbox;
  const playlist = jobs.playlist?.status === "done" ? (jobs.playlist.result as { path?: string | null }).path : null;
  const rbs = useJson<RekordboxWriteStatus>(sync ? "/api/rekordbox/status" : null, 0, [finished]);
  const families = sync?.families ?? {};
  const tagsOf = (t: LibraryTrack) => effectiveTags(t.myTags ?? [], t.pending);
  const family = (t: LibraryTrack) => familyOf(tagsOf(t), families);
  const compass = page?.compass;
  /** Opens a library track's sheet by id (?track= on arrival, a Similar title). */
  const openTrack = async (id: string) => {
    const d = (await (await fetch(`/api/library?id=${encodeURIComponent(id)}&limit=1`, { cache: "no-store" })).json()) as LibraryPage;
    if (!d.tracks?.[0]) return;
    setSelected(d.tracks[0]);
    setOpen(true);
  };
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("track");
    if (id) openTrack(id);
  }, []);
  const onPending = (id: string, pending: QueueEntry | undefined) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, pending } : r)));
    setSelected((s) => (s?.id === id ? { ...s, pending } : s));
    rbs.reload();
  };

  const views = useJson<Views>("/api/views");
  const saved = views.data?.views ?? {};
  const putView = async (id: string | undefined, name: string, f: Filters, s: Sort, exportToRekordbox: boolean) => {
    const r = await send<{ id: string }>("/api/views", { id, name, filters: f, sort: s, exportToRekordbox });
    views.reload();
    return r.ok ? r.data.id : null;
  };
  const openView = (id: string) => {
    const view = saved[id];
    go(view.filters, view.sort, false, id);
    setSheet(false);
    // An exported view's track snapshot follows the library each time it is opened.
    if (view.exportToRekordbox) putView(id, view.name, view.filters, view.sort, true);
  };
  const lists = page?.playlists ?? [];
  const crumbs = filters.playlist ? pathTo(lists, filters.playlist) : [];
  const toggleSide = () => (matchMedia("(min-width: 1024px)").matches ? setSide(!(side ?? matchMedia("(min-width: 1280px)").matches)) : setSheet(true));

  if (page && !page.indexed) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-6 md:px-10 md:py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
        <div className="mt-8 flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
          <FolderSearch className="size-8 text-muted-foreground" />
          <div>
            <p className="font-medium">No index yet</p>
            <p className="text-sm text-muted-foreground">Read your DJ folder once to browse and search it here.</p>
          </div>
          <Button disabled={indexing} onClick={() => start("index")}>Index your DJ folder</Button>
        </div>
      </div>
    );
  }

  const sidebar = (
    <div className="space-y-5">
      <section className="space-y-1">
        <h2 className="px-1.5 text-xs font-medium text-muted-foreground">Views</h2>
        <ViewList
          views={saved} active={viewId} onOpen={openView}
          onExport={(id, on) => putView(id, saved[id].name, saved[id].filters, saved[id].sort, on)}
          onDelete={async (id) => { await send("/api/views", { id }, "DELETE"); views.reload(); if (viewId === id) go(filters); }}
        />
      </section>
      {lists.length > 0 && (
        <section className="space-y-1">
          <h2 className="px-1.5 text-xs font-medium text-muted-foreground">Rekordbox folders</h2>
          <FolderTree lists={lists} counts={page?.facets?.playlists ?? {}} active={filters.playlist} onSelect={(id) => { setFilters({ ...filters, playlist: id }); if (id) setSheet(false); }} />
        </section>
      )}
      {page?.facets && (
        <section>
          <h2 className="px-1.5 text-xs font-medium text-muted-foreground">Filters</h2>
          <div className="px-1.5">
            <FacetPanel facets={page.facets} filters={filters} families={families} rekordbox={!!sync} missing={sync?.missing} onChange={setFilters} />
          </div>
        </section>
      )}
    </div>
  );

  return (
    <div className="mx-auto flex h-[calc(100dvh-48px)] max-w-7xl gap-6 px-4 py-6 max-md:h-[calc(100dvh-104px-env(safe-area-inset-bottom))] md:px-10 md:py-8">
      <aside aria-label="Folders, views and filters" className={cn("w-64 shrink-0 overflow-y-auto pr-1 max-lg:hidden", side === null ? "max-xl:hidden" : !side && "hidden")}>
        {sidebar}
      </aside>
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent side="left" className="gap-0 overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Browse</SheetTitle>
          </SheetHeader>
          <div className="px-3 pb-6">{sidebar}</div>
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
            <p className="text-sm text-muted-foreground tabular-nums">
              {updated && !isNaN(+updated) ? `Indexed ${updated.toLocaleString()}` : page ? "" : "Loading…"}
              {sync && ` · ${sync.tagged.toLocaleString("en")} tagged of ${sync.inRekordbox.toLocaleString("en")} in Rekordbox`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" disabled={indexing} onClick={() => start("index")}>
              <RefreshCw className={cn(indexing && "animate-spin")} /> Reindex
            </Button>
            <DropdownMenu onOpenChange={(o) => o && rbs.reload()}>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More actions" />}>
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-56">
                <DropdownMenuItem disabled={jobs.rekordbox?.status === "running"} onClick={() => start("rekordbox")}>
                  Sync Rekordbox
                  {sync && <span className="ml-auto pl-4 text-xs text-muted-foreground">synced {ago(sync.syncedAt)}</span>}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!sync?.notImported || jobs.playlist?.status === "running"} onClick={() => start("playlist")}>
                  Make playlist <span className="text-xs text-muted-foreground tabular-nums">{sync?.notImported ?? 0}</span>
                </DropdownMenuItem>
                {sync && (
                  <DropdownMenuItem disabled={!rbs.data || rbs.data.running || jobs.rbwrite?.status === "running"} onClick={() => start("rbwrite")}>
                    Write to Rekordbox <span className="text-xs text-muted-foreground tabular-nums">{rbs.data?.queued ?? 0}</span>
                    {rbs.data?.running && <span className="ml-auto pl-4 text-xs text-muted-foreground">Close Rekordbox first</span>}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {playlist && (
          <div className="-mt-2 space-y-0.5 text-sm">
            <p className="break-all select-all">{playlist}</p>
            <p className="text-muted-foreground">In Rekordbox: Preferences › Advanced › Database › rekordbox xml, pick this file, then import the playlist.</p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="icon" aria-label="Folders, views and filters" onClick={toggleSide}>
            <PanelLeft />
          </Button>
          <div className="relative min-w-40 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label="Search library" placeholder="Search artist, title, label, genre, key, file" className="border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="ml-auto flex items-center gap-1">
            <SortMenu sort={sort} onChange={(s) => go(filters, s)} />
            <SaveView onSave={async (name) => { const id = await putView(undefined, name, filters, sort, false); if (id) go(filters, sort, true, id); }} />
          </div>
        </div>

        <div className="space-y-2">
          <nav aria-label="Location" className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm">
            <button className={cn("hover:text-foreground", crumbs.length || saved[viewId] ? "text-muted-foreground" : "font-medium")} onClick={() => go({ ...filters, playlist: "" })}>
              All tracks
            </button>
            {saved[viewId] && !crumbs.length && <><span className="text-muted-foreground">›</span><span className="font-medium">{saved[viewId].name}</span></>}
            {crumbs.map((c, i) => (
              <span key={c.id} className="inline-flex items-baseline gap-1.5">
                <span className="text-muted-foreground">›</span>
                {i < crumbs.length - 1 ? (
                  <button className="text-muted-foreground hover:text-foreground" onClick={() => go({ ...filters, playlist: c.id })}>{c.name}</button>
                ) : <span className="font-medium">{c.name}</span>}
              </span>
            ))}
            {inFolder != null && crumbs.length ? (
              <>
                <span className="ml-1 text-muted-foreground tabular-nums">· filtered: {page?.total.toLocaleString("en")} of {inFolder.toLocaleString("en")}</span>
                <button className="ml-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => go(folderOnly)}>Show all in folder</button>
              </>
            ) : (
              <span className="ml-1 text-muted-foreground tabular-nums">{page ? plural(page.total, "track") : ""}</span>
            )}
          </nav>
          <ActiveChips filters={filters} onChange={setFilters} />
        </div>

        {filters.rekordbox === "missing" ? (
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {missing?.length === 0 && <li className="py-10 text-center text-sm text-muted-foreground">No missing files.</li>}
            {missing?.map((m) => (
              <li key={m.id} className="border-b border-border/40 px-1 py-2 text-sm">
                <p className="truncate">{[m.artist, m.title].filter(Boolean).join(" – ") || "–"}</p>
                <p className="truncate text-xs text-muted-foreground" title={m.path}>{m.path}</p>
              </li>
            ))}
          </ul>
        ) : (
          <div className="@container flex min-h-0 flex-1 flex-col overflow-hidden">
            <div role="row" className={cn(grid, "gap-3 border-b border-border/60 px-1 text-xs text-muted-foreground")}>
              {cols.map((c) => c.key === "tags" ? (
                <span key={c.key} role="columnheader" className={cn("flex h-9 min-w-0 items-center", c.cls)}>{c.label}</span>
              ) : (
                <button
                  key={c.key}
                  role="columnheader"
                  aria-sort={sort.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                  onClick={() => toggleSort(c.key)}
                  className={cn("flex h-9 min-w-0 items-center gap-1 text-left hover:text-foreground", c.cls, "num" in c && "justify-end", sort.key === c.key && "text-foreground")}
                >
                  <span className="truncate">{c.label}</span>
                  {sort.key === c.key && (sort.dir === "asc" ? <ArrowUp className="size-3 shrink-0" /> : <ArrowDown className="size-3 shrink-0" />)}
                </button>
              ))}
            </div>
            <div ref={parent} className="min-h-0 flex-1 overflow-y-auto" role="rowgroup">
              {rows.length === 0 && page && (
                <p className="flex flex-wrap items-baseline justify-center gap-x-1.5 gap-y-1 px-2 py-10 text-center text-sm text-muted-foreground">
                  No tracks match
                  {loosen.map((a) => (
                    <span key={a.label}>
                      ·{" "}
                      <button className="text-foreground underline-offset-2 hover:underline" onClick={() => setFilters(a.without)}>remove {a.label}</button>{" "}
                      <span className="tabular-nums">(would show {a.n.toLocaleString("en")})</span>
                    </span>
                  ))}
                </p>
              )}
              <div style={{ height: v.getTotalSize(), position: "relative" }}>
                {items.map((it) => {
                  const t = rows[it.index];
                  return (
                    <div
                      key={t.id}
                      role="row"
                      tabIndex={0}
                      onClick={() => { setSelected(t); setOpen(true); }}
                      onKeyDown={(e) => { if (e.key === "Enter") { setSelected(t); setOpen(true); } }}
                      className={cn(grid, "absolute inset-x-0 cursor-pointer items-center gap-3 border-b border-border/40 px-1 text-sm outline-none hover:bg-muted/50 focus-visible:bg-muted", selected?.id === t.id && open && "bg-muted")}
                      style={{ height: ROW, transform: `translateY(${it.start}px)` }}
                    >
                      {cols.map((c) => {
                        const val = cell(t, c.key);
                        return (
                          <div key={c.key} role="cell" className={cn("min-w-0 truncate", c.cls, "num" in c && "text-right tabular-nums", c.key !== "artist" && c.key !== "title" && "text-muted-foreground", c.key === "title" && "font-medium")}>
                            {c.key === "tags" ? (
                              <CrateTags tags={tagsOf(t)} families={families} styles={sync?.tags.style ?? []} />
                            ) : c.key === "cutoff" ? (
                              <span className="inline-flex items-center gap-1.5">
                                {t.verdict && t.verdict !== "ok" && <VerdictBadge verdict={t.verdict} />}
                                {val != null ? `${val}` : "–"}
                              </span>
                            ) : c.key === "title" ? (
                              <span className="flex min-w-0 items-center gap-1.5">
                                <Cover scope="library" id={t.id} size={32} fallback={<TrackFingerprint tags={tagsOf(t)} bpm={t.bpm} compass={compass} size={20} />} />
                                {family(t) && <FamilyDot color={families[family(t)!].color} label={family(t)!} />}
                                <span className="min-w-12 truncate">{val != null && val !== "" ? String(val) : "–"}</span>
                                {t.inRekordbox === false && (
                                  <span className="inline-flex h-5 min-w-0 items-center truncate rounded-md border px-1.5 text-xs font-normal text-muted-foreground">Not in Rekordbox</span>
                                )}
                              </span>
                            ) : val != null && val !== "" ? String(val) : "–"}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <LibraryTrackSheet track={selected} open={open} onOpenChange={setOpen} tags={sync?.tags ?? null} tagSets={sync?.tagSets ?? DEFAULT_TAG_SETS} families={families} onPending={onPending} compass={compass ?? null}
        onOpen={(r) => (r.scope === "library" ? openTrack(r.id) : router.push(trackHref(r)))} />
    </div>
  );
}

/** A track's Crate tags in the list: its family symbols in their colour, then up to 2 style tags (one that does not fit wraps out of sight). */
function CrateTags({ tags, families, styles }: { tags: string[]; families: Families; styles: string[] }) {
  const fams = Object.keys(families).filter((f) => tags.includes(f));
  const style = tags.filter((t) => styles.includes(t)).slice(0, 2);
  if (!fams.length && !style.length) return "–";
  return (
    <span className="flex h-5 min-w-0 flex-wrap items-center gap-x-1 overflow-hidden">
      {fams.map((f) => (
        <span key={f} title={f} aria-label={f} className="shrink-0 text-sm" style={{ color: COLOR_HEX[families[f].color] }}>{families[f].symbol}</span>
      ))}
      {style.map((t) => (
        <span key={t} className="inline-flex h-5 shrink-0 items-center rounded-full bg-muted px-1.5 text-xs">{t}</span>
      ))}
    </span>
  );
}

/** The Library's track panel: tags, Rekordbox My Tags and rating (once synced) and similar tracks. */
export function LibraryTrackSheet({
  track: selected, scope = "library", open, onOpenChange, tags, tagSets, families, onPending, onOpen, compass = null,
}: {
  track: LibraryTrack | null;
  scope?: "library" | "inbox";
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tags: Record<string, string[]> | null;
  tagSets: TagSets;
  families: Families;
  onPending: (id: string, pending: QueueEntry | undefined) => void;
  onOpen?: (r: SimilarResult) => void;
  compass?: Compass | null;
}) {
  const player = usePlayer();
  const tagsOf = (t: LibraryTrack) => effectiveTags(t.myTags ?? [], t.pending);
  const play = (r: SimilarResult) => r.scope !== "vinyl" && player.play({ id: r.id, scope: r.scope, artist: r.artist, title: r.title });
  return (
    <TrackSheet track={selected ? { ...selected, hasAudio: true } : null} scope={scope} open={open} onOpenChange={onOpenChange}>
      {selected && compass && tagsOf(selected).length > 0 && (
        <Section title="Fingerprint">
          <div className="flex items-center gap-4">
            <Fingerprint glyph={trackGlyph(tagsOf(selected), selected.bpm)} compass={compass} size={120} />
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">{describeGlyph(trackGlyph(tagsOf(selected), selected.bpm), compass)}</p>
            <FingerprintLegend />
          </div>
        </Section>
      )}
      {selected && (
        <Section title="Tags">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-3">
            {([
              ["Artist", selected.artist], ["Title", selected.title], ["Genre", selected.genre], ["Label", selected.label],
              ["Year", selected.year], ["BPM", selected.bpm], ["Key", selected.key], ["Format", selected.format],
              ["Duration", fmtDuration(selected.duration)],
            ] as const).map(([k, val]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="truncate text-sm">{val != null && val !== "" ? String(val) : "–"}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {selected?.rbId && tags && (
        <Section title="Rekordbox">
          <TagEditor track={selected} tags={tags} sets={tagSets} families={families} onPending={(p) => onPending(selected.id, p)} />
        </Section>
      )}
      {selected && <SimilarSection key={selected.id} track={selected} sets={tagSets} onPlay={play} onPending={(p) => onPending(selected.id, p)} onOpen={onOpen} />}
    </TrackSheet>
  );
}
