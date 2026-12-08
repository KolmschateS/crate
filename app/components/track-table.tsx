"use client";

import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Columns3 } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { VerdictBadge } from "@/components/track-sheet";
import { FamilyDot } from "@/components/tag-editor";
import { Cover } from "@/components/cover";
import { LabelDisc } from "@/components/label-disc";
import { KeyClock } from "@/components/key-clock";
import { TrackMenu } from "@/components/track-menu";
import { trackName } from "@/components/track-sheet";
import type { Sort } from "@/lib/browse";
import type { Compass } from "@/lib/fingerprint";
import type { Dragged } from "@/lib/playlists";
import { effectiveTags, familyColor, familyOf } from "@/lib/rekordbox";
import type { Families, LibraryTrack } from "@/lib/types";
import { COL_PX, COLUMNS, clickSelect, dropIndex, fitCols, keyAction, stepSelect, type KeyAction, type Selection } from "@/lib/workspace";
import { cn } from "@/lib/utils";

export const ROW = 44;
/** A row of a pane: a track, and in a list its position there (the # column, the ops). */
export type Row = LibraryTrack & { pos?: number };

const LABEL: Record<string, string> = {
  "#": "#", cover: "Cover", disc: "Label disc", artist: "Artist", title: "Title", tags: "Tags", bpm: "BPM", key: "Key", energy: "Energy", rating: "Rating",
  time: "Time", added: "Added", label: "Label", year: "Year", format: "Format", cutoff: "Cutoff",
};
const NUM = ["#", "bpm", "year", "cutoff", "time"];

/** What is being dragged between panes and the tree (dataTransfer cannot be read during dragover). */
let dragged: Dragged | null = null;
export const getDragged = () => dragged;
/** For other drag sources (the set view's rows). */
export const setDragged = (d: Dragged | null) => (dragged = d);
export const TRACKS = "application/x-crate-tracks";

/** Rows' Rekordbox content ids (what playlists hold); `skipped` counts rows Rekordbox does not have yet. */
export function rbIds(rows: Row[]) {
  const trackIds = rows.flatMap((r) => (r.rbId ? [r.rbId] : []));
  return { trackIds, skipped: rows.length - trackIds.length };
}

export const fmtDuration = (s?: number) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : undefined);

export type Ctx = { families: Families; styles: string[]; energy: string[]; compass?: Compass | null };

function cell(t: Row, key: string, ctx: Ctx, i: number) {
  const tags = effectiveTags(t.myTags ?? [], t.pending);
  if (key === "#") return (t.pos ?? i) + 1;
  if (key === "cover") return <Cover scope="library" id={t.id} size={32} fallback={<LabelDisc tags={tags} families={ctx.families} size={32} />} />;
  if (key === "disc") return <LabelDisc tags={tags} families={ctx.families} size={32} />;
  if (key === "key") return <KeyClock code={t.camelot} size={20} />;
  if (key === "tags") return <CrateTags tags={tags} families={ctx.families} styles={ctx.styles} />;
  if (key === "cutoff") return <span className="inline-flex items-center gap-1.5">{t.verdict && t.verdict !== "ok" && <VerdictBadge verdict={t.verdict} />}{t.cutoffKhz ?? "–"}</span>;
  if (key === "energy") return ctx.energy.find((e) => tags.includes(e)) ?? "–";
  if (key === "rating") { const r = t.pending?.rating ?? t.rating; return r ? "★".repeat(r) : "–"; }
  if (key === "time") return fmtDuration(t.duration) ?? "–";
  if (key === "added") return t.added ? new Date(t.added).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "–";
  if (key === "title") {
    const fam = familyOf(tags, ctx.families);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        {fam && <FamilyDot color={familyColor(ctx.families[fam])} label={fam} />}
        <span className="min-w-12 truncate">{t.title || "–"}</span>
        {t.inRekordbox === false && <span className="inline-flex h-5 min-w-0 items-center truncate rounded-md border px-1.5 text-xs font-normal text-muted-foreground">Not in Rekordbox</span>}
      </span>
    );
  }
  const v = t[key as keyof LibraryTrack];
  return v != null && v !== "" ? String(v) : "–";
}

/** A track's Crate tags in the list: its family symbols in their colour, then up to 2 style tags. */
function CrateTags({ tags, families, styles }: { tags: string[]; families: Families; styles: string[] }) {
  const fams = Object.keys(families).filter((f) => tags.includes(f));
  const style = tags.filter((t) => styles.includes(t)).slice(0, 2);
  if (!fams.length && !style.length) return "–";
  return (
    <span className="flex h-5 min-w-0 flex-wrap items-center gap-x-1 overflow-hidden">
      {fams.map((f) => <span key={f} title={f} aria-label={f} className="shrink-0 text-sm" style={{ color: familyColor(families[f]) }}>{families[f].symbol}</span>)}
      {style.map((t) => <span key={t} className="inline-flex h-5 shrink-0 items-center rounded-full bg-muted px-1.5 text-xs">{t}</span>)}
    </span>
  );
}

/** The pane's column toggles. */
export function ColumnMenu({ cols, onChange }: { cols: string[]; onChange: (c: string[]) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Columns" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
        <Columns3 className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        {COLUMNS.filter((c) => c !== "artist" && c !== "title").map((c) => (
          <DropdownMenuCheckboxItem key={c} checked={cols.includes(c)} onCheckedChange={(on) => onChange(on ? [...cols, c] : cols.filter((x) => x !== c))}>{LABEL[c]}</DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A pane's virtualized track list: columns, sort headers, multi-select, keyboard, the track menu, drag source and (for a
 * list) drop target. */
export function TrackTable({
  rows, cols, numbered, sort, sortable, onSort, sel, onSel, focused, onFocus, onAction, onOpen, onPlay, listId, onDrop, reorder, onEnd, ctx, empty, menu,
}: {
  rows: Row[]; cols: string[]; numbered: boolean; sort: Sort | null; sortable: (key: string) => boolean; onSort: (key: string) => void;
  sel: Selection; onSel: (s: Selection) => void; focused: boolean; onFocus: () => void;
  onAction: (a: KeyAction) => void; onOpen: (t: Row) => void; onPlay: (t: Row) => void;
  /** The list these rows are, for drags out of it. */
  listId?: string;
  /** Present when the pane takes drops: the gap index (undefined when its order is not the list's), ⌥ held. */
  onDrop?: (d: Dragged, gap: number | undefined, alt: boolean) => void;
  reorder: boolean; onEnd?: (last: number) => void; ctx: Ctx; empty?: React.ReactNode;
  /** The track menu's handlers for the selection and the list it removes from. */
  menu: Pick<React.ComponentProps<typeof TrackMenu>, "on" | "playlist">;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [gap, setGap] = useState<number | null>(null);
  useEffect(() => {
    const el = parent.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const shown = [...(numbered ? ["#"] : []), ...fitCols(cols, width - 32, numbered)];
  const grid = { gridTemplateColumns: shown.map((c) => (COL_PX[c] ? `${COL_PX[c]}px` : c === "title" ? "minmax(0,1.2fr)" : "minmax(0,1fr)")).join(" ") };

  // No React Compiler in this app, so the virtualizer's unmemoizable functions are fine.
  // eslint-disable-next-line react-hooks/incompatible-library
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current, estimateSize: () => ROW, overscan: 12 });
  const items = v.getVirtualItems();
  const withTags = (r: Row) => ({ ...r, tags: effectiveTags(r.myTags ?? [], r.pending) });
  const selected = sel.rows.map((i) => rows[i]).filter(Boolean).map(withTags);
  const last = items.length ? items[items.length - 1].index : 0;
  useEffect(() => { onEnd?.(last); }, [last, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (s: Selection) => {
    onSel(s);
    if (s.anchor != null) v.scrollToIndex(s.anchor);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const a = keyAction(e, !!listId);
    if (!a || a === "undo" || a === "redo") return;
    e.preventDefault();
    e.stopPropagation();
    if (a === "up" || a === "down") return select(stepSelect(sel, a === "up" ? -1 : 1, rows.length));
    const t = sel.anchor != null ? rows[sel.anchor] : undefined;
    if (a === "play") return t && onPlay(t);
    if (a === "open") return t && onOpen(t);
    onAction(a);
  };
  const gapAt = (e: React.DragEvent) => {
    const r = parent.current!.getBoundingClientRect();
    return reorder ? dropIndex(e.clientY - r.top + parent.current!.scrollTop, ROW, rows.length) : rows.length;
  };

  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-hidden" onFocus={onFocus} onPointerDown={onFocus}>
      <div role="row" style={grid} className="grid gap-3 border-b border-border/60 pr-9 pl-1 text-xs text-muted-foreground">
        {shown.map((c) => (c === "#" || sortable(c)) ? (
          <button key={c} role="columnheader" aria-sort={sort?.key === c ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
            title={c === "#" ? "Manual order" : undefined}
            onClick={() => onSort(c)}
            className={cn("flex h-9 min-w-0 items-center gap-1 text-left hover:text-foreground", NUM.includes(c) && "justify-end", (sort?.key === c || (c === "#" && !sort)) && "text-foreground")}>
            <span className="truncate">{c === "cover" || c === "disc" ? "" : LABEL[c]}</span>
            {sort?.key === c && (sort.dir === "asc" ? <ArrowUp className="size-3 shrink-0" /> : <ArrowDown className="size-3 shrink-0" />)}
          </button>
        ) : (
          <span key={c} role="columnheader" className="flex h-9 min-w-0 items-center">{c === "cover" || c === "disc" ? "" : LABEL[c]}</span>
        ))}
      </div>
      <div
        ref={parent} role="rowgroup" tabIndex={0} aria-label="Tracks"
        className={cn("relative min-h-0 flex-1 overflow-y-auto outline-none", focused && "focus-visible:ring-1 focus-visible:ring-ring/40")}
        onKeyDown={onKey}
        onDragOver={(e) => {
          if (!onDrop || !getDragged()) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = e.altKey ? "move" : "copy";
          setGap(gapAt(e));
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setGap(null); }}
        onDrop={(e) => {
          const d = getDragged();
          setGap(null);
          if (!onDrop || !d) return;
          e.preventDefault();
          onDrop(d, reorder ? gapAt(e) : undefined, e.altKey);
        }}
      >
        {rows.length === 0 && empty}
        <div style={{ height: Math.max(v.getTotalSize(), onDrop ? ROW : 0), position: "relative" }}>
          {items.map((it) => {
            const t = rows[it.index];
            const on = sel.rows.includes(it.index);
            return (
              <TrackMenu
                key={`${t.id}:${t.pos ?? it.index}`} tracks={on ? selected : [withTags(t)]} scope="library" families={ctx.families} keycaps {...menu}
                label={trackName(t)} onOpen={() => { if (!on) onSel(clickSelect(sel, it.index, {})); }}
              >
                {(button) => <div
                  role="row" aria-selected={on} draggable
                  onClick={(e) => {
                    // Touch: a tap adds to the selection (there is no ⌘ on a phone).
                    const touch = (e.nativeEvent as PointerEvent).pointerType === "touch";
                    select(clickSelect(sel, it.index, { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey || touch }));
                  }}
                  onDoubleClick={() => onPlay(t)}
                  onDragStart={(e) => {
                    const s = on ? sel : clickSelect(sel, it.index, {});
                    if (!on) onSel(s);
                    const picked = s.rows.map((i) => rows[i]).filter(Boolean);
                    dragged = { ...rbIds(picked), ...(listId ? { listId, positions: picked.map((r) => r.pos!) } : {}) };
                    e.dataTransfer.setData(TRACKS, String(picked.length));
                    e.dataTransfer.effectAllowed = "copyMove";
                    const ghost = document.createElement("div");
                    ghost.textContent = picked.length === 1 ? [picked[0].artist, picked[0].title].filter(Boolean).join(" – ") : `${picked.length} tracks`;
                    ghost.className = "fixed -top-20 rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground";
                    document.body.append(ghost);
                    e.dataTransfer.setDragImage(ghost, 8, 8);
                    setTimeout(() => ghost.remove());
                  }}
                  onDragEnd={() => { dragged = null; setGap(null); }}
                  style={{ ...grid, height: ROW, transform: `translateY(${it.start}px)` }}
                  className={cn("group/row absolute inset-x-0 grid cursor-default items-center gap-3 border-b border-border/40 pr-9 pl-1 text-sm select-none hover:bg-muted/50", on && (focused ? "bg-muted" : "bg-muted/60"))}
                >
                  {shown.map((c) => (
                    <div key={c} role="cell" className={cn("min-w-0 truncate", NUM.includes(c) && "text-right tabular-nums", c !== "artist" && c !== "title" && "text-muted-foreground", c === "title" && "font-medium")}>
                      {cell(t, c, ctx, it.index)}
                    </div>
                  ))}
                  <span className="absolute inset-y-0 right-1 flex items-center">{button}</span>
                </div>}
              </TrackMenu>
            );
          })}
          {gap != null && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 -translate-y-px bg-primary" style={{ top: gap * ROW }} />}
        </div>
      </div>
    </div>
  );
}
