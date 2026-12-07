"use client";

import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, FolderSearch, MoreHorizontal, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Section, TrackSheet, VerdictBadge } from "@/components/track-sheet";
import { useJobs } from "@/components/jobs";
import { SimilarSection, trackHref } from "@/components/similar";
import { FamilyDot, TagEditor } from "@/components/tag-editor";
import { Fingerprint, FingerprintLegend, TrackFingerprint } from "@/components/fingerprint";
import { useJson } from "@/lib/client";
import { describeGlyph, trackGlyph, type Compass } from "@/lib/fingerprint";
import { DEFAULT_TAG_SETS, effectiveTags, familyOf } from "@/lib/rekordbox";
import type { Families, LibraryPage, LibraryTrack, QueueEntry, RekordboxMissing, RekordboxWriteStatus, SimilarResult, TagSets } from "@/lib/types";
import { cn } from "@/lib/utils";

const PAGE = 200;
const ROW = 44;
// Columns shown per breakpoint; the grid template must list the same columns.
const COLS = [
  { key: "artist", label: "Artist", cls: "" },
  { key: "title", label: "Title", cls: "" },
  { key: "genre", label: "Genre", cls: "max-md:hidden" },
  { key: "label", label: "Label", cls: "max-xl:hidden" },
  { key: "year", label: "Year", cls: "max-lg:hidden", num: true },
  { key: "bpm", label: "BPM", cls: "max-sm:hidden", num: true },
  { key: "key", label: "Key", cls: "max-sm:hidden" },
  { key: "format", label: "Format", cls: "max-lg:hidden" },
  { key: "cutoff", label: "Cutoff", cls: "max-md:hidden", num: true },
] as const;
const GRID =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_52px_44px] md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_52px_44px_96px] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_52px_52px_44px_80px_96px] xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_52px_52px_44px_80px_96px]";

export const ALL = "__all";
const VERDICT_ITEMS = { [ALL]: "All verdicts", ok: "OK", suspect: "Suspect", broken: "Broken" };

function cell(t: LibraryTrack, key: (typeof COLS)[number]["key"]) {
  if (key === "cutoff") return t.cutoffKhz;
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

export function LibraryView() {
  const { jobs, start, finished } = useJobs();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("");
  const [format, setFormat] = useState("");
  const [verdict, setVerdict] = useState("");
  const [rb, setRb] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "artist", dir: "asc" });
  const [page, setPage] = useState<LibraryPage | null>(null);
  const [rows, setRows] = useState<LibraryTrack[]>([]);
  const [selected, setSelected] = useState<LibraryTrack | null>(null);
  const [open, setOpen] = useState(false);
  const loading = useRef(false);
  const parent = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);

  const params = new URLSearchParams({ q: query, genre, format, verdict, rekordbox: rb === "not-imported" || rb === "untagged" ? rb : "", sort: sort.key, dir: sort.dir, limit: String(PAGE) });
  const missing = useJson<RekordboxMissing>(rb === "missing" ? "/api/rekordbox" : null, 0, [finished]).data?.missing;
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

  const indexing = jobs.index?.status === "running";
  const toggleSort = (key: string) => setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }));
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

  return (
    <div className="mx-auto flex h-[calc(100dvh-48px)] max-w-5xl flex-col gap-6 px-4 py-6 max-md:h-[calc(100dvh-104px-env(safe-area-inset-bottom))] md:px-10 md:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {page ? `${page.total.toLocaleString("en")} in DJ folder${updated && !isNaN(+updated) ? ` · indexed ${updated.toLocaleString()}` : ""}` : "Loading…"}
          </p>
          {sync && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {sync.tagged.toLocaleString("en")} tagged of {sync.inRekordbox.toLocaleString("en")} in Rekordbox
            </p>
          )}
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
        <div className="-mt-3 space-y-0.5 text-sm">
          <p className="break-all select-all">{playlist}</p>
          <p className="text-muted-foreground">In Rekordbox: Preferences › Advanced › Database › rekordbox xml, pick this file, then import the playlist.</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search library" placeholder="Search artist, title, label, key, file" className="border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className={cn("grid w-full gap-2 sm:flex sm:w-auto", sync ? "grid-cols-2" : "grid-cols-3")}>
          <FilterSelect label="Genre" value={genre} onChange={setGenre} items={{ [ALL]: "All genres", ...Object.fromEntries((page?.genres ?? []).map((g) => [g, g])) }} />
          <FilterSelect label="Format" value={format} onChange={setFormat} items={{ [ALL]: "All formats", ...Object.fromEntries((page?.formats ?? []).map((f) => [f, f])) }} />
          <FilterSelect label="Verdict" value={verdict} onChange={setVerdict} items={VERDICT_ITEMS} />
          {sync && (
            <FilterSelect label="Rekordbox" value={rb} onChange={setRb}
              items={{
                [ALL]: "All tracks", untagged: `Untagged (${sync.inRekordbox - sync.tagged})`,
                "not-imported": `Not in Rekordbox (${sync.notImported})`, missing: `Missing files (${sync.missing})`,
              }} />
          )}
        </div>
      </div>

      {rb === "missing" ? (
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
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div role="row" className={cn(GRID, "gap-3 border-b border-border/60 px-1 text-xs text-muted-foreground")}>
            {COLS.map((c) => (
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
            {rows.length === 0 && page && <p className="py-10 text-center text-sm text-muted-foreground">No tracks match.</p>}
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
                    className={cn(GRID, "absolute inset-x-0 cursor-pointer items-center gap-3 border-b border-border/40 px-1 text-sm outline-none hover:bg-muted/50 focus-visible:bg-muted", selected?.id === t.id && open && "bg-muted")}
                    style={{ height: ROW, transform: `translateY(${it.start}px)` }}
                  >
                    {COLS.map((c) => {
                      const val = cell(t, c.key);
                      return (
                        <div key={c.key} role="cell" className={cn("min-w-0 truncate", c.cls, "num" in c && "text-right tabular-nums", c.key !== "artist" && c.key !== "title" && "text-muted-foreground", c.key === "title" && "font-medium")}>
                          {c.key === "cutoff" ? (
                            <span className="inline-flex items-center gap-1.5">
                              {t.verdict && t.verdict !== "ok" && <VerdictBadge verdict={t.verdict} />}
                              {val != null ? `${val}` : "–"}
                            </span>
                          ) : c.key === "title" && (t.inRekordbox === false || family(t) || (compass && tagsOf(t).length)) ? (
                            <span className="flex min-w-0 items-center gap-1.5">
                              <TrackFingerprint tags={tagsOf(t)} bpm={t.bpm} compass={compass} size={16} />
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

      <LibraryTrackSheet track={selected} open={open} onOpenChange={setOpen} tags={sync?.tags ?? null} tagSets={sync?.tagSets ?? DEFAULT_TAG_SETS} families={families} onPending={onPending} compass={compass ?? null}
        onOpen={(r) => (r.scope === "library" ? openTrack(r.id) : location.assign(trackHref(r)))} />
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
  const audio = useRef<HTMLAudioElement>(null);
  const tagsOf = (t: LibraryTrack) => effectiveTags(t.myTags ?? [], t.pending);
  // A similar track plays in the sheet's own player.
  const play = (r: SimilarResult) => {
    if (!audio.current) return;
    audio.current.src = `/api/audio/${r.scope}/${encodeURIComponent(r.id)}`;
    audio.current.play().catch(() => {});
  };
  return (
    <TrackSheet track={selected ? { ...selected, hasAudio: true } : null} scope={scope} open={open} onOpenChange={onOpenChange} audioRef={audio}>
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
