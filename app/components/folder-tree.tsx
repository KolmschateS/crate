"use client";

import { MoreHorizontal } from "lucide-react";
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

/** Saved views; each can also be written to Rekordbox's 04 Crates by the export. */
export function ViewList({ views, active, onOpen, onExport, onDelete }: {
  views: Record<string, SavedView>; active: string; onOpen: (id: string, newPane: boolean) => void; onExport: (id: string, on: boolean) => void; onDelete: (id: string) => void;
}) {
  const entries = Object.entries(views).sort((a, b) => a[1].name.localeCompare(b[1].name));
  if (!entries.length) return <p className="px-1.5 text-xs text-muted-foreground">Save filters as a view to find them here.</p>;
  return (
    <ul>
      {entries.map(([id, v]) => (
        <li key={id} className="group/v flex items-center">
          <button className={cn(ROW, active === id && "bg-muted font-medium")} aria-current={active === id ? "true" : undefined} onClick={(e) => onOpen(id, e.metaKey || e.ctrlKey)}>
            <span className="min-w-0 flex-1 truncate">{v.name}</span>
            {v.exportToRekordbox && <span className="text-[13px] text-muted-foreground" title="Also in Rekordbox (04 Crates)">RB</span>}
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
