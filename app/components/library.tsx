"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AudioLines, Bookmark, CalendarDays, Folder, FolderSearch, ListMusic, ListPlus, Lock, MoreHorizontal, Orbit, PanelLeft, RefreshCw, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Section, TrackSheet } from "@/components/track-sheet";
import { useJobs } from "@/components/jobs";
import { SimilarSection, trackHref } from "@/components/similar";
import { usePlayer } from "@/components/player";
import { TagEditor } from "@/components/tag-editor";
import { Fingerprint, FingerprintLegend } from "@/components/fingerprint";
import { ActiveChips, FacetPanel, SortMenu } from "@/components/facets";
import { pathTo, ViewList } from "@/components/folder-tree";
import { PlaylistTree } from "@/components/playlist-tree";
import { NewGigSheet } from "@/components/gig";
import { SetView } from "@/components/sets";
import { AddToDialog, ChangesPanel, usePlaylists, warnSkipped, type Playlists } from "@/components/playlists";
import { ColumnMenu, fmtDuration, rbIds, TrackTable, type Ctx, type Row } from "@/components/track-table";
import { isTyping, send, useJson } from "@/lib/client";
import { plural } from "@/lib/utils";
import { activeFilters, browseParams, parseBrowse, SORTS, type Filters, type Sort } from "@/lib/browse";
import { describeGlyph, trackGlyph, type Compass } from "@/lib/fingerprint";
import { folderTrackIds, removeOps, type PlNode, type PlView } from "@/lib/playlists";
import { effectiveTags } from "@/lib/rekordbox";
import type { Families, LibraryPage, LibraryTrack, QueueEntry, RekordboxMissing, RekordboxWriteStatus, SimilarResult, TagSets, Views } from "@/lib/types";
import { closePane, keyAction, loadWorkspace, MAX_PANES, noSelection, openIn, paneTitle, sortRows, STORE, type KeyAction, type Pane, type PaneSource, type Selection, type Workspace } from "@/lib/workspace";
import { cn } from "@/lib/utils";

const PAGE = 200;
export const ALL = "__all";

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export function ago(iso: string) {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (Math.abs(min) < 60) return rtf.format(min, "minute");
  if (Math.abs(min) < 1440) return rtf.format(Math.round(min / 60), "hour");
  return rtf.format(Math.round(min / 1440), "day");
}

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
      <PopoverTrigger render={<Button variant="ghost" size="sm" aria-label="Save view" />}><Bookmark className="@lg/col:hidden" /><span className="@max-lg/col:hidden">Save view</span></PopoverTrigger>
      <PopoverContent align="end">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Input autoFocus aria-label="View name" placeholder="View name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}>Save</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

type Env = {
  pl: Playlists; ctx: Ctx; preview: boolean; togglePreview: () => void;
  addTo: (rows: Row[]) => void; openTrack: (t: Row) => void; openPane: (s: PaneSource, newPane: boolean) => void; play: (t: Row) => void;
  /** "New playlist from description". */
  newGig: () => void;
};

/** One pane's rows with its selection, keyboard actions, selection bar and (for a list) drops, reorder and removal. */
function PaneBody({ env, rows, list, numbered, cols, sort, sortable, onSort, focused, onFocus, resetKey, onEnd, empty }: {
  env: Env; rows: Row[]; list?: PlNode; numbered: boolean; cols: string[]; sort: Sort | null; sortable: (k: string) => boolean; onSort: (k: string) => void;
  focused: boolean; onFocus: () => void; resetKey: string; onEnd?: (last: number) => void; empty?: React.ReactNode;
}) {
  const [sel, setSel] = useState<Selection>(noSelection);
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) {
    // Other rows: the positions no longer point at the same tracks.
    setKey(resetKey);
    setSel(noSelection);
  }
  const picked = sel.rows.map((i) => rows[i]).filter(Boolean);
  const onSel = (s: Selection) => {
    setSel(s);
    if (env.preview && s.rows.length === 1 && rows[s.rows[0]]) env.play(rows[s.rows[0]]);
  };
  const remove = () => list && picked.length && env.pl.apply(removeOps(list.id, list.trackIds, picked.map((r) => r.pos!)));
  const onAction = (a: KeyAction) => {
    if (a === "add" && picked.length) env.addTo(picked);
    if (a === "remove") remove();
    if (a === "preview") env.togglePreview();
  };
  return (
    <>
      <TrackTable
        rows={rows} cols={cols} numbered={numbered} sort={sort} sortable={sortable} onSort={onSort} sel={sel} onSel={onSel} focused={focused} onFocus={onFocus}
        onAction={onAction} onOpen={env.openTrack} onPlay={env.play} listId={list?.id} reorder={!!list && !sort} onEnd={onEnd} ctx={env.ctx} empty={empty}
        menu={{
          playlist: list?.name,
          on: { addTo: () => env.addTo(picked), similar: () => env.openPane({ type: "similar", id: picked[0].id, label: picked[0].title }, true), ...(list && { remove }) },
        }}
        onDrop={list ? (d, gap, alt) => env.pl.drop(list.id, d, gap == null ? undefined : gap < rows.length ? rows[gap].pos : list.trackIds.length, alt) : undefined}
      />
      {picked.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-t pt-2 text-sm">
          <span className="mr-1 text-muted-foreground tabular-nums">{picked.length} selected</span>
          <Button size="xs" variant="ghost" onClick={() => env.addTo(picked)}><ListPlus /> Add to…</Button>
          {list && <Button size="xs" variant="ghost" onClick={remove}><Trash2 /> Remove</Button>}
          {picked.length === 1 && (
            <>
              <Button size="xs" variant="ghost" onClick={() => env.openTrack(picked[0])}>Details</Button>
              <Button size="xs" variant="ghost" onClick={() => env.openPane({ type: "similar", id: picked[0].id, label: picked[0].title }, true)}>Similar</Button>
            </>
          )}
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setSel(noSelection)}>Clear</Button>
        </div>
      )}
    </>
  );
}

/** Library tracks by Rekordbox content id, shared by the panes and fetched once each, so a playlist edit redraws its rows
 * at once; cleared when `reload` changes (tags edited, a job finished). */
const byRb = new Map<string, LibraryTrack>();
let byRbReload = -1;

/** A list track the DJ folder index does not have is shown from Rekordbox's own info (no cover, no audio). */
const fromRekordbox = (cid: string, rb?: PlView["tracks"]): LibraryTrack => {
  const t = rb?.[cid];
  return { id: `rb:${cid}`, rbId: cid, artist: t?.artist ?? undefined, title: t?.title ?? undefined, bpm: t?.bpm, key: t?.key, genre: t?.genre ?? undefined, rating: t?.rating, myTags: t?.myTags, added: t?.added };
};

function useRbTracks(cids: string[] | undefined, rb: PlView["tracks"] | undefined, reload: number) {
  const [, redraw] = useState(0);
  const key = cids ? [...new Set(cids)].sort().join(",") : "";
  useEffect(() => {
    if (byRbReload !== reload) {
      byRb.clear();
      byRbReload = reload;
    }
    const missing = key ? key.split(",").filter((c) => !byRb.has(c)) : [];
    if (!missing.length) return;
    let live = true;
    send<{ tracks: LibraryTrack[] }>("/api/library", { rbIds: missing }).then((r) => {
      for (const t of r.data.tracks ?? []) byRb.set(t.rbId!, t);
      for (const c of missing) if (!byRb.has(c)) byRb.set(c, fromRekordbox(c, rb));
      if (live) redraw((n) => n + 1);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);
  return (cid: string): LibraryTrack => byRb.get(cid) ?? fromRekordbox(cid, rb);
}

/** The tracks of a pane's source; a list's rows carry their position in it. */
function useSourceRows(source: PaneSource, pl: PlView | null, saved: Views["views"], sort: Sort | null, reload: number) {
  const [fetched, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nodes = pl?.nodes ?? [];
  const node = nodes.find((n) => n.id === source.id);
  const contentIds = source.type === "playlist" ? node?.trackIds : source.type === "folder" && node ? folderTrackIds(nodes, node.id) : undefined;
  const track = useRbTracks(contentIds, pl?.tracks, reload);
  const listIds = source.type === "spectrum" || source.type === "gig" ? source.trackIds ?? [] : undefined;
  const view = source.type === "view" ? saved[source.id] : undefined;
  const query = view ? browseParams(view.filters, sort ?? view.sort).toString() : null;
  const idsKey = listIds?.join(",");
  useEffect(() => {
    let live = true;
    (async () => {
      let ids = listIds;
      if (source.type === "view") {
        if (query == null) return;
        // shortcut: a saved view in a side pane shows its first 1000 tracks; page like the collection if views get bigger.
        const d = (await (await fetch(`/api/library?${query}&limit=1000`, { cache: "no-store" })).json()) as LibraryPage;
        if (live) setRows(d.tracks);
        return;
      }
      if (source.type === "similar") {
        const r = await fetch(`/api/sound/similar?id=${encodeURIComponent(source.id)}&mode=sound&k=50`, { cache: "no-store" });
        const d = (await r.json()) as { results?: SimilarResult[]; error?: string };
        if (!r.ok) return live && setError(d.error ?? "No similar tracks");
        ids = (d.results ?? []).filter((x) => x.scope === "library").map((x) => x.id);
      }
      if (!ids) return;
      const r = await send<{ tracks: LibraryTrack[] }>("/api/library", { ids: [...new Set(ids)] });
      const by = new Map((r.data.tracks ?? []).map((t) => [t.id, t]));
      if (live) setRows(ids.flatMap((id, i) => (by.has(id) ? [{ ...by.get(id)!, pos: i }] : [])));
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.type, source.id, idsKey, query, reload]);
  const rows = contentIds ? contentIds.map((cid, i) => ({ ...track(cid), pos: i })) : source.type === "playlist" || source.type === "folder" ? null : fetched;
  return { rows, error, node, view, track };
}

const SOURCE_ICON = { playlist: ListMusic, folder: Folder, view: Bookmark, similar: AudioLines, spectrum: Orbit, gig: CalendarDays } as const;

/** A pane beside the collection: a playlist, folder, saved view, similar tracks, a Spectrum selection or a gig-maker result. */
function SourcePane({ pane, env, saved, focused, onFocus, onChange, onClose, reload }: {
  pane: Pane; env: Env; saved: Views["views"]; focused: boolean; onFocus: () => void; onChange: (p: Pane) => void; onClose: () => void; reload: number;
}) {
  const nodes = env.pl.view?.nodes ?? [];
  const { rows, error, node, view, track } = useSourceRows(pane.source, env.pl.view, saved, pane.sort, reload);
  const list = pane.source.type === "playlist" && node?.kind === "list" ? node : undefined;
  const settable = !!node && node.kind !== "smart";
  const asSet = settable && pane.set;
  const shown = useMemo(() => sortRows(rows ?? [], pane.source.type === "view" ? null : pane.sort, env.ctx.energy), [rows, pane.sort, pane.source.type, env.ctx.energy]);
  const Icon = SOURCE_ICON[pane.source.type];
  const title = paneTitle(pane.source, node?.name ?? view?.name, !env.pl.view && !env.pl.error);
  const path = node ? pathTo(nodes, node.id).slice(0, -1).map((p) => p.name).join(" › ") : "";
  const clientSort = pane.source.type !== "view";
  const onSort = (k: string) =>
    onChange({ ...pane, sort: k === "#" ? null : { key: k, dir: pane.sort?.key === k && pane.sort.dir === "asc" ? "desc" : "asc" } });
  return (
    <>
      <div className="flex min-h-9 flex-wrap items-center gap-1.5">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          {path && <p className="truncate text-xs text-muted-foreground">{path}</p>}
          <h2 className="flex items-center gap-1.5 truncate text-sm font-medium">
            <span className="truncate">{title}</span>
            {node?.locked && <Lock aria-label="Built by Crate" className="size-3 shrink-0 text-muted-foreground" />}
            {rows && <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{rows.length}</span>}
          </h2>
        </div>
        {list && pane.sort && !asSet && (
          <Button size="xs" variant="outline" onClick={async () => { if (await env.pl.apply([{ type: "setOrder", listId: list.id, trackIds: shown.map((r) => r.id) }])) onChange({ ...pane, sort: null }); }}>
            Keep this order
          </Button>
        )}
        {settable && (
          <Button size="xs" variant={asSet ? "secondary" : "ghost"} aria-pressed={!!asSet} title="Show as a set: its lists as sections, with the flow, transitions and next-track suggestions"
            onClick={() => onChange({ ...pane, set: !pane.set })}>
            <CalendarDays /> Set view
          </Button>
        )}
        {!asSet && <ColumnMenu cols={pane.cols} onChange={(cols) => onChange({ ...pane, cols })} />}
        <button aria-label={`Close ${title}`} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>
      {asSet ? (
        <SetView pl={env.pl} node={node!} track={track} families={env.ctx.families} onPlay={env.play} onNewGig={env.newGig}
          onAddTo={env.addTo} onSimilar={(t) => env.openPane({ type: "similar", id: t.id, label: t.title }, true)} />
      ) : <PaneBody
        env={env} rows={shown} list={list} numbered={pane.source.type === "playlist"} cols={pane.cols} sort={pane.sort}
        sortable={(k) => (clientSort ? k !== "cover" && k !== "tags" : SORTS.includes(k))} onSort={onSort} focused={focused} onFocus={onFocus}
        resetKey={`${pane.source.type}:${pane.source.id}:${JSON.stringify(pane.sort)}:${rows?.map((r) => r.id).join()}`}
        empty={<p className="px-2 py-10 text-center text-sm text-muted-foreground">{error ?? (rows ? (list ? "Drop tracks here." : "No tracks.") : "Loading…")}</p>}
      />}
    </>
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
  const player = usePlayer();
  const pl = usePlaylists();
  const [ws, setWs] = useState<Workspace>(() => loadWorkspace(null));
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState(false);
  const [adding, setAdding] = useState<string[] | null>(null);
  const [gigSheet, setGigSheet] = useState(false);
  const paneRow = useRef<HTMLDivElement>(null);
  const [rowWidth, setRowWidth] = useState(0);
  useEffect(() => {
    const el = paneRow.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRowWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [page?.indexed]);

  useEffect(() => {
    // The panes are remembered in this browser; localStorage only exists after the first render.
    setWs(loadWorkspace(localStorage.getItem(STORE))); // eslint-disable-line react-hooks/set-state-in-effect
    setLoaded(true);
  }, []);
  useEffect(() => { if (loaded) localStorage.setItem(STORE, JSON.stringify(ws)); }, [ws, loaded]);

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
    setQ(filters.q); // eslint-disable-line react-hooks/set-state-in-effect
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
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, finished]);

  const onEnd = (last: number) => {
    if (!page || loading.current || rows.length >= page.total || last < rows.length - 40) return;
    loading.current = true;
    fetchPage(rows.length).then((d) => {
      setRows((r) => [...r, ...d.tracks]);
      loading.current = false;
    });
  };

  const active = activeFilters(filters);
  const folderOnly = parseBrowse(new URLSearchParams(filters.playlist ? { playlist: filters.playlist } : {})).filters;
  const [loosen, setLoosen] = useState<{ label: string; without: Filters; n: number }[]>([]);
  const [inFolder, setInFolder] = useState<number | null>(null);
  useEffect(() => {
    // No result: what removing each active filter would show. A filtered folder: its unfiltered size.
    let live = true;
    const total = async (f: Filters) => ((await (await fetch(`/api/library?${browseParams(f, sort)}&limit=0`, { cache: "no-store" })).json()) as LibraryPage).total;
    setLoosen([]); // eslint-disable-line react-hooks/set-state-in-effect
    setInFolder(null);
    if (page?.total === 0 && active.length)
      Promise.all(active.map(async (a) => ({ ...a, n: await total(a.without) }))).then((r) => live && setLoosen(r.filter((a) => a.n > 0).sort((a, b) => b.n - a.n)));
    if (page && filters.playlist && active.length) total(folderOnly).then((n) => live && setInFolder(n));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  useEffect(() => {
    // ⌘Z / ⇧⌘Z undo and redo playlist edits anywhere on the page but in a text field.
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || (e.target as HTMLElement | null)?.closest?.("[role=dialog],[role=alertdialog]")) return;
      const a = keyAction(e, false);
      if (a !== "undo" && a !== "redo") return;
      e.preventDefault();
      if (a === "undo") pl.undo(); else pl.redo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pl]);

  const indexing = jobs.index?.status === "running";
  const updated = page?.updatedAt ? new Date(page.updatedAt) : null;
  const sync = page?.rekordbox;
  const playlist = jobs.playlist?.status === "done" ? (jobs.playlist.result as { path?: string | null }).path : null;
  const rbs = useJson<RekordboxWriteStatus>(sync ? "/api/rekordbox/status" : null, 0, [finished]);
  const families = page?.families ?? {};
  const compass = page?.compass;
  /** Opens a library track's sheet by id (?track= on arrival, a Similar title). */
  const openTrack = async (id: string) => {
    const d = (await (await fetch(`/api/library?id=${encodeURIComponent(id)}&limit=1`, { cache: "no-store" })).json()) as LibraryPage;
    if (!d.tracks?.[0]) return;
    setSelected(d.tracks[0]);
    setOpen(true);
  };
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("track")) openTrack(q.get("track")!); // eslint-disable-line react-hooks/set-state-in-effect
    if (q.get("from") === "sets") toast("Sets are playlists now", { description: "A gig is a folder in 02 Gigs: open it in a pane and switch on Set view.", duration: 10000 });
  }, []);
  const [reload, setReload] = useState(0);
  const onPending = (id: string, pending: QueueEntry | undefined) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, pending } : r)));
    setSelected((s) => (s?.id === id ? { ...s, pending } : s));
    setReload((n) => n + 1);
    rbs.reload();
  };

  const views = useJson<Views>("/api/views");
  const saved = views.data?.views ?? {};
  const putView = async (id: string | undefined, name: string, f: Filters, s: Sort, exportToRekordbox: boolean) => {
    const r = await send<{ id: string }>("/api/views", { id, name, filters: f, sort: s, exportToRekordbox });
    views.reload();
    return r.ok ? r.data.id : null;
  };
  /** `set`: show it in Set view (a planned gig). */
  const openPane = (source: PaneSource, newPane: boolean, set = false) => {
    setWs((w) => {
      const next = openIn(w, source, newPane);
      return set ? { ...next, panes: next.panes.map((p) => (p.id === next.focus ? { ...p, set: true } : p)) } : next;
    });
    setSheet(false);
  };
  const openView = (id: string, newPane: boolean) => {
    const view = saved[id];
    if (ws.focus !== "collection" || newPane) openPane({ type: "view", id }, newPane);
    else {
      go(view.filters, view.sort, false, id);
      setSheet(false);
    }
    // An exported view's track snapshot follows the library each time it is opened.
    if (view.exportToRekordbox) putView(id, view.name, view.filters, view.sort, true);
  };
  const lists = page?.playlists ?? [];
  const crumbs = filters.playlist ? pathTo(lists, filters.playlist) : [];
  const toggleSide = () => (matchMedia("(min-width: 1024px)").matches ? setSide(!(side ?? matchMedia("(min-width: 1280px)").matches)) : setSheet(true));
  const focusedPane = ws.panes.find((p) => p.id === ws.focus);

  const env: Env = {
    pl, preview, togglePreview: () => { toast(preview ? "Preview on select off" : "Preview on select on"); setPreview(!preview); },
    addTo: (picked) => {
      const { trackIds, skipped } = rbIds(picked);
      warnSkipped(skipped);
      if (trackIds.length) setAdding(trackIds);
    },
    newGig: () => setGigSheet(true),
    // A list row outside the DJ folder index (rb:<content id>) has no sheet or audio here.
    openTrack: (t) => { if (!t.id.startsWith("rb:")) { setSelected(t); setOpen(true); } }, openPane,
    play: (t) => !t.id.startsWith("rb:") && (player.isCurrent(t) ? player.toggle() : player.play({ id: t.id, scope: "library", artist: t.artist, title: t.title })),
    ctx: { families, styles: sync?.tags.style ?? [], energy: page?.tagSets.energy?.tags ?? [], compass },
  };

  /** Drags the border between pane `i` and the next: their widths trade places, the rest stay. */
  const resize = (i: number) => (e: React.PointerEvent) => {
    const widths = [ws.collection.width, ...ws.panes.map((p) => p.width)];
    const unit = paneRow.current!.clientWidth / widths.reduce((a, b) => a + b, 0);
    const x0 = e.clientX;
    const move = (m: PointerEvent) => {
      const d = Math.max(-widths[i] + 0.3, Math.min(widths[i + 1] - 0.3, (m.clientX - x0) / unit));
      const w = widths.map((x, k) => (k === i ? x + d : k === i + 1 ? x - d : x));
      setWs((s) => ({ ...s, collection: { ...s.collection, width: w[0] }, panes: s.panes.map((p, k) => ({ ...p, width: w[k + 1] })) }));
    };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };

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
          views={saved} active={focusedPane?.source.type === "view" ? focusedPane.source.id : ws.focus === "collection" ? viewId : ""} onOpen={openView}
          onExport={(id, on) => putView(id, saved[id].name, saved[id].filters, saved[id].sort, on)}
          onDelete={async (id) => { await send("/api/views", { id }, "DELETE"); views.reload(); if (viewId === id) go(filters); }}
        />
      </section>
      <PlaylistTree pl={pl} active={focusedPane?.source.id ?? null} onNewGig={() => setGigSheet(true)}
        onOpen={(n, newPane) => openPane({ type: n.kind === "folder" ? "folder" : "playlist", id: n.id }, newPane)} />
      {page?.facets && (
        <section>
          <h2 className="px-1.5 text-xs font-medium text-muted-foreground">Filters <span className="font-normal">· collection</span></h2>
          <div className="px-1.5">
            <FacetPanel facets={page.facets} filters={filters} families={families} rekordbox={!!sync} missing={sync?.missing} onChange={setFilters} />
          </div>
        </section>
      )}
    </div>
  );

  const collectionFocused = ws.focus === "collection";
  const paneName = (p: Pane) => paneTitle(p.source, pl.view?.nodes.find((n) => n.id === p.source.id)?.name ?? saved[p.source.id]?.name ?? p.source.label, !pl.view && !pl.error);
  // A narrow pane row (1100 px with both sidebars) narrows the panes, and with three panes shows the second and third as
  // tabs in one column, so the row never scrolls sideways.
  const fits = (columns: number, min: number) => !rowWidth || rowWidth >= columns * min + (columns - 1) * 14; // separator + gaps
  const tab = ws.panes.length === MAX_PANES && !fits(MAX_PANES + 1, 160) ? (ws.focus === ws.panes[1].id ? ws.panes[1] : ws.panes[2]) : null;
  const narrow = !fits(ws.panes.length + (tab ? 0 : 1), 288);
  const paneClass = (focused: boolean) =>
    cn("flex min-w-0 flex-col gap-2 rounded-lg", narrow ? "sm:min-w-40" : "sm:min-w-72", ws.panes.length > 0 && "border p-2", focused && ws.panes.length > 0 && "border-ring/50", !focused && "max-sm:hidden");

  return (
    <div className="flex h-[calc(100dvh-48px)] gap-4 px-4 py-4 max-md:h-[calc(100dvh-104px-env(safe-area-inset-bottom))] md:px-6">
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

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="Folders, views and filters" onClick={toggleSide}>
              <PanelLeft />
            </Button>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
              <p className="truncate text-xs text-muted-foreground tabular-nums">
                {updated && !isNaN(+updated) ? `Indexed ${updated.toLocaleString()}` : page ? "" : "Loading…"}
                {sync && ` · ${sync.tagged.toLocaleString("en")} tagged of ${sync.inRekordbox.toLocaleString("en")} in Rekordbox`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {preview && <span className="text-xs text-muted-foreground">Preview on select</span>}
            <ChangesPanel pl={pl} />
            <Button variant="secondary" size="sm" disabled={indexing} onClick={() => start("index")}>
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
        {ws.panes.length > 0 && (
          <nav aria-label="Panes" className="flex gap-1 overflow-x-auto sm:hidden">
            {[{ id: "collection", name: "Collection" }, ...ws.panes.map((p) => ({ id: p.id, name: paneName(p) }))].map((p) => (
              <button key={p.id} aria-current={ws.focus === p.id ? "true" : undefined} className="h-7 shrink-0 rounded-md px-2 text-sm text-muted-foreground aria-[current=true]:bg-muted aria-[current=true]:text-foreground"
                onClick={() => setWs((w) => ({ ...w, focus: p.id }))}>{p.name}</button>
            ))}
          </nav>
        )}

        <div ref={paneRow} className="flex min-h-0 flex-1 gap-1 overflow-x-auto">
          <section aria-label="Collection" className={cn("@container/col", paneClass(collectionFocused))} style={{ flex: `${ws.collection.width} 1 0` }}>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1 sm:max-w-72">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input type="search" aria-label="Search library" placeholder="Search artist, title, label, genre, key, file" className="h-8 border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <SortMenu sort={sort} onChange={(s) => go(filters, s)} />
                <SaveView onSave={async (name) => { const id = await putView(undefined, name, filters, sort, false); if (id) go(filters, sort, true, id); }} />
                <ColumnMenu cols={ws.collection.cols} onChange={(cols) => setWs((w) => ({ ...w, collection: { ...w.collection, cols } }))} />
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
              <PaneBody
                key={base} env={env} rows={rows} numbered={false} cols={ws.collection.cols} sort={sort} sortable={(k) => SORTS.includes(k)}
                onSort={(key) => go(filters, { key, dir: sort.key === key && sort.dir === "asc" ? "desc" : "asc" })}
                focused={collectionFocused} onFocus={() => !collectionFocused && setWs((w) => ({ ...w, focus: "collection" }))} resetKey={base} onEnd={onEnd}
                empty={page && (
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
              />
            )}
          </section>
          {ws.panes.map((p, i) => tab && i > 0 && p !== tab ? null : (
            <Fragment key={p.id}>
              <div role="separator" aria-orientation="vertical" aria-label="Resize panes" onPointerDown={resize(i)}
                className="w-1.5 shrink-0 cursor-col-resize rounded-full hover:bg-border max-sm:hidden" />
              <section aria-label={`Pane ${i + 1}`} className={paneClass(ws.focus === p.id)} style={{ flex: `${p.width} 1 0` }}>
                {tab && (
                  <div role="tablist" aria-label="Panes 2 and 3" className="-mt-0.5 flex gap-1 max-sm:hidden">
                    {ws.panes.slice(1).map((q) => (
                      <button key={q.id} role="tab" aria-selected={q === tab} title={paneName(q)} onClick={() => setWs((w) => ({ ...w, focus: q.id }))}
                        className="h-6 min-w-0 flex-1 truncate rounded-md px-2 text-xs text-muted-foreground aria-selected:bg-muted aria-selected:text-foreground">{paneName(q)}</button>
                    ))}
                  </div>
                )}
                <SourcePane
                  pane={p} env={env} saved={saved} focused={ws.focus === p.id} reload={reload + finished}
                  onFocus={() => ws.focus !== p.id && setWs((w) => ({ ...w, focus: p.id }))}
                  onChange={(next) => setWs((w) => ({ ...w, panes: w.panes.map((x) => (x.id === p.id ? next : x)) }))}
                  onClose={() => setWs((w) => closePane(w, p.id))}
                />
              </section>
            </Fragment>
          ))}
        </div>
      </div>

      <LibraryTrackSheet track={selected} open={open} onOpenChange={setOpen} tags={sync?.tags ?? null} tagSets={page?.tagSets ?? {}} families={families} onPending={onPending} compass={compass ?? null}
        onOpen={(r) => (r.scope === "library" ? openTrack(r.id) : router.push(trackHref(r)))} />
      <AddToDialog pl={pl} trackIds={adding ?? []} open={!!adding} onOpenChange={(o) => !o && setAdding(null)} />
      <NewGigSheet pl={pl} open={gigSheet} onOpenChange={setGigSheet} onCreated={(id) => openPane({ type: "folder", id }, true, true)} />
    </div>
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
            <FingerprintLegend families={Object.entries(families).map(([name, f]) => ({ name, symbol: f.symbol }))} disc={families} />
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
