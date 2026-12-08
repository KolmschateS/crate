"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Folder, FolderPlus, ListMusic, ListPlus, Lock, MoreHorizontal, Sparkles, AlertTriangle } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { getDragged, TRACKS } from "@/components/track-table";
import type { Playlists } from "@/components/playlists";
import {
  childrenOf, copyToCratesOps, createOp, createPlace, dropZone, duplicateOp, nodeDrop, renameOp, tmpId, type PlNode, type Zone,
} from "@/lib/playlists";
import { plural } from "@/lib/utils";
import { cn } from "@/lib/utils";

const NODE = "application/x-crate-node";
const OPEN = "crate.treeOpen";
let draggedNode: string | null = null;

/** The Rekordbox folder tree: open in a pane (⌘: a new one), create, rename, duplicate, delete, drag to move, drop tracks on a list. */
export function PlaylistTree({ pl, active, onOpen, onNewGig }: { pl: Playlists; active: string | null; onOpen: (n: PlNode, newPane: boolean) => void; onNewGig: () => void }) {
  const nodes = pl.view?.nodes ?? [];
  // Remembered, so the phone's sheet opens the tree as it was left.
  const [open, setOpen] = useState<Set<string>>(() => new Set(typeof window === "undefined" ? [] : JSON.parse(localStorage.getItem(OPEN) ?? "[]")));
  useEffect(() => localStorage.setItem(OPEN, JSON.stringify([...open])), [open]);
  const [selected, setSelected] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; zone: Zone | "tracks" } | null>(null);

  const expand = (id: string, on = true) => setOpen((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const create = async (kind: "folder" | "list", at: string | null) => {
    const place = createPlace(nodes, at);
    const id = tmpId();
    if (await pl.apply([createOp(kind, id, kind === "folder" ? "New folder" : "New playlist", place)])) {
      expand(place.parentId);
      setSelected(id);
      setRenaming(id);
    }
  };
  const zoneOf = (e: React.DragEvent, n: PlNode): Zone | "tracks" | null => {
    if (e.dataTransfer.types.includes(TRACKS)) return n.kind === "list" && getDragged() ? "tracks" : null;
    if (!draggedNode) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const zone = dropZone(e.clientY - r.top, r.height, n.kind === "folder");
    return nodeDrop(nodes, draggedNode, n.id, zone) ? zone : null;
  };

  const row = (n: PlNode, depth: number): React.ReactNode => {
    const folder = n.kind === "folder", smart = n.kind === "smart", isOpen = open.has(n.id);
    const Icon = folder ? Folder : smart ? Sparkles : ListMusic;
    const hit = over?.id === n.id ? over.zone : null;
    return (
      <li key={n.id}>
        <div
          className={cn("group/n relative flex min-h-11 items-center", hit === "inside" || hit === "tracks" ? "bg-primary/10 ring-1 ring-primary/40" : "", selected === n.id && "bg-muted/60")}
          style={{ paddingLeft: depth * 12 }}
          draggable={renaming !== n.id}
          onDragStart={(e) => { draggedNode = n.id; e.dataTransfer.setData(NODE, n.id); e.dataTransfer.effectAllowed = "move"; }}
          onDragEnd={() => { draggedNode = null; setOver(null); }}
          onDragOver={(e) => {
            const zone = zoneOf(e, n);
            if (!zone) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = zone === "tracks" ? (e.altKey ? "move" : "copy") : "move";
            setOver({ id: n.id, zone });
          }}
          onDragLeave={() => setOver((o) => (o?.id === n.id ? null : o))}
          onDrop={(e) => {
            const zone = zoneOf(e, n);
            setOver(null);
            if (!zone) return;
            e.preventDefault();
            if (zone === "tracks") pl.drop(n.id, getDragged()!, undefined, e.altKey);
            else pl.apply([nodeDrop(nodes, draggedNode!, n.id, zone)!]).then((ok) => ok && zone === "inside" && expand(n.id));
          }}
          onContextMenu={(e) => { e.preventDefault(); setSelected(n.id); setMenu(n.id); }}
        >
          {(hit === "before" || hit === "after") && <span aria-hidden className={cn("pointer-events-none absolute inset-x-0 h-0.5 bg-primary", hit === "before" ? "top-0" : "bottom-0")} />}
          {folder ? (
            <button aria-label={isOpen ? `Collapse ${n.name}` : `Expand ${n.name}`} aria-expanded={isOpen} className="relative hit-44 rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={() => expand(n.id, !isOpen)}>
              <ChevronRight className={cn("size-3.5 transition-transform", isOpen && "rotate-90")} />
            </button>
          ) : (
            <span className="w-4.5 shrink-0" />
          )}
          {renaming === n.id ? (
            <input
              autoFocus aria-label="Name" defaultValue={n.name} maxLength={128}
              className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null); if (e.key === "Enter") e.currentTarget.blur(); }}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                setRenaming(null);
                if (name && name !== n.name) pl.apply([renameOp(n.id, name)]);
              }}
            />
          ) : (
            <button
              disabled={smart}
              title={smart ? (n.rules ? `Smart list: ${n.rules}` : "Smart list — read-only") : `${n.name} · ⌘/Ctrl-click to open in a new pane`}
              aria-current={active === n.id ? "true" : undefined}
              className={cn("flex h-11 w-full min-w-0 items-center gap-1.5 px-1.5 text-left text-sm hover:bg-muted", active === n.id && "bg-muted font-medium", smart && "cursor-default text-muted-foreground/50 hover:bg-transparent")}
              onClick={(e) => { setSelected(n.id); onOpen(n, e.metaKey || e.ctrlKey); if (folder && !isOpen) expand(n.id); }}
              onDoubleClick={() => !n.locked && setRenaming(n.id)}
            >
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{n.name}</span>
              {n.conflict && <span title={n.conflict}><AlertTriangle className="size-3 text-amber-500" /></span>}
              {n.locked && <Lock aria-label="Built by Crate" className="size-3 shrink-0 text-muted-foreground" />}
              {n.pending && <span title="Not written to Rekordbox yet" className="size-1.5 shrink-0 rounded-full bg-primary/70" />}
              {!folder && !smart && <span className="text-xs text-muted-foreground tabular-nums">{n.trackIds.length || ""}</span>}
            </button>
          )}
          <DropdownMenu open={menu === n.id} onOpenChange={(o) => setMenu(o ? n.id : null)}>
            <DropdownMenuTrigger aria-label={`${n.name} options`} className={cn("grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground opacity-40 group-hover/n:opacity-100 group-focus-within/n:opacity-100 hover:text-foreground focus-visible:opacity-100", menu === n.id && "opacity-100")}>
              <MoreHorizontal className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-48">
              {!smart && <DropdownMenuItem onClick={() => onOpen(n, true)}>Open in new pane</DropdownMenuItem>}
              <DropdownMenuItem onClick={() => (n.locked ? pl.apply([renameOp(n.id, n.name)]) : setRenaming(n.id))}>Rename</DropdownMenuItem>
              <DropdownMenuItem onClick={() => pl.apply([duplicateOp(nodes, n.id, tmpId())])}>Duplicate</DropdownMenuItem>
              {n.locked && <DropdownMenuItem onClick={() => pl.apply(copyToCratesOps(nodes, n.id))}>Make an editable copy</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => create("list", n.id)}>{folder ? "New playlist inside" : "New playlist after"}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => create("folder", n.id)}>{folder ? "New subfolder" : "New folder after"}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => pl.apply([{ type: "deleteNode", id: n.id }])}>Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {folder && isOpen && <ul>{childrenOf(nodes, n.id).map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <section className="space-y-1" aria-label="Rekordbox playlists">
      <div className="flex items-center gap-1 px-1.5">
        <h2 className="flex-1 text-xs font-medium text-muted-foreground">Rekordbox folders</h2>
        <button aria-label="New folder" title="New folder" disabled={!pl.view} className="relative hit-44 rounded p-1 text-muted-foreground hover:text-foreground" onClick={() => create("folder", selected)}>
          <FolderPlus className="size-3.5" />
        </button>
        <button aria-label="New playlist" title="New playlist" disabled={!pl.view} className="relative hit-44 rounded p-1 text-muted-foreground hover:text-foreground" onClick={() => create("list", selected)}>
          <ListPlus className="size-3.5" />
        </button>
        <button aria-label="New playlist from description" title="New playlist from description (gig maker)" disabled={!pl.view} className="relative hit-44 rounded p-1 text-muted-foreground hover:text-foreground" onClick={onNewGig}>
          <Sparkles className="size-3.5" />
        </button>
      </div>
      {pl.error && <p className="px-1.5 text-xs text-muted-foreground">{pl.error}</p>}
      <ul>{childrenOf(nodes, "root").map((n) => row(n, 0))}</ul>
      {!!pl.view?.recentlyDeleted.length && (
        <div className="pt-3">
          <h3 className="px-1.5 text-xs font-medium text-muted-foreground">Recently deleted</h3>
          <ul>
            {pl.view.recentlyDeleted.map((d) => (
              <li key={d.opId} className="flex h-11 items-center gap-1.5 px-1.5 text-sm text-muted-foreground">
                <span className="min-w-0 flex-1 truncate line-through decoration-muted-foreground/40" title={d.kind === "folder" ? `${d.path} · ${plural(d.lists, "list")}` : d.path}>{d.name}</span>
                <button className="relative hit-44 text-xs hover:text-foreground" onClick={() => pl.dismiss(d.opId)}>Restore</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
