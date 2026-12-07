"use client";

import { useState } from "react";
import { ChevronRight, Folder, ListMusic, MoreHorizontal, Sparkles } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { PlaylistNode, SavedView } from "@/lib/types";
import { cn } from "@/lib/utils";

const ROW = "flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-sm hover:bg-muted";

/** The playlist's ancestors and itself, root first. */
export function pathTo(lists: PlaylistNode[], id: string): PlaylistNode[] {
  const out: PlaylistNode[] = [];
  for (let p = lists.find((x) => x.id === id); p && out.length < 50; p = lists.find((x) => x.id === p!.parentId)) out.unshift(p);
  return out;
}

/** The user's Rekordbox playlist tree; a folder shows all its descendants' tracks. Smart lists are listed, not usable. */
export function FolderTree({ lists, counts, active, onSelect }: {
  lists: PlaylistNode[]; counts: Record<string, number>; active: string; onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(pathTo(lists, active).map((p) => p.id)));
  const kids = (id: string) => lists.filter((p) => p.parentId === id).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const flip = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const node = (p: PlaylistNode, depth: number) => {
    const folder = p.kind === "folder", smart = p.kind === "smart", isOpen = open.has(p.id);
    const Icon = folder ? Folder : smart ? Sparkles : ListMusic;
    return (
      <li key={p.id}>
        <div className="flex items-center" style={{ paddingLeft: depth * 12 }}>
          {folder ? (
            <button aria-label={isOpen ? `Collapse ${p.name}` : `Expand ${p.name}`} aria-expanded={isOpen} className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={() => flip(p.id)}>
              <ChevronRight className={cn("size-3.5 transition-transform", isOpen && "rotate-90")} />
            </button>
          ) : (
            <span className="w-4.5 shrink-0" />
          )}
          <button
            disabled={smart}
            title={smart ? "Smart list — not available" : p.name}
            aria-current={active === p.id ? "true" : undefined}
            className={cn(ROW, active === p.id && "bg-muted font-medium", smart && "cursor-default text-muted-foreground/50 hover:bg-transparent")}
            onClick={() => { onSelect(active === p.id ? "" : p.id); if (folder && !isOpen) flip(p.id); }}
          >
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            {smart ? <span className="shrink-0 text-[11px]">smart list — not available</span> : <span className="text-xs text-muted-foreground tabular-nums">{counts[p.id] || ""}</span>}
          </button>
        </div>
        {folder && isOpen && <ul>{kids(p.id).map((c) => node(c, depth + 1))}</ul>}
      </li>
    );
  };
  return <ul>{kids("root").map((p) => node(p, 0))}</ul>;
}

/** Saved views; each can also be written to Rekordbox's 04 Crates by the export. */
export function ViewList({ views, active, onOpen, onExport, onDelete }: {
  views: Record<string, SavedView>; active: string; onOpen: (id: string) => void; onExport: (id: string, on: boolean) => void; onDelete: (id: string) => void;
}) {
  const entries = Object.entries(views).sort((a, b) => a[1].name.localeCompare(b[1].name));
  if (!entries.length) return <p className="px-1.5 text-xs text-muted-foreground">Save filters as a view to find them here.</p>;
  return (
    <ul>
      {entries.map(([id, v]) => (
        <li key={id} className="group/v flex items-center">
          <button className={cn(ROW, active === id && "bg-muted font-medium")} aria-current={active === id ? "true" : undefined} onClick={() => onOpen(id)}>
            <span className="min-w-0 flex-1 truncate">{v.name}</span>
            {v.exportToRekordbox && <span className="text-[11px] text-muted-foreground" title="Also in Rekordbox (04 Crates)">RB</span>}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={`${v.name} options`} className="rounded p-1 text-muted-foreground hover:text-foreground">
              <MoreHorizontal className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-56">
              <DropdownMenuCheckboxItem checked={v.exportToRekordbox} onCheckedChange={(on) => onExport(id, on)}>Also in Rekordbox (04 Crates)</DropdownMenuCheckboxItem>
              <DropdownMenuItem variant="destructive" onClick={() => onDelete(id)}>Delete view</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </li>
      ))}
    </ul>
  );
}
