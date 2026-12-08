"use client";

import { Fragment, useState } from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { MoreHorizontal } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { usePlayer } from "@/components/player";
import { familyColor } from "@/lib/rekordbox";
import { menuFamilies, trackMenu, type TrackAction } from "@/lib/track-menu";
import type { PlayerTrack } from "@/lib/player";
import type { Families } from "@/lib/types";

export type MenuEntry = { label: string; onClick: () => void; keycap?: string; destructive?: boolean };

/** A row's action menu: on right click (long press on touch) at the pointer, and from a ⋯ button that shows on hover or
 * focus of the `group/row` (always on touch). `children` draws the row with that button in it (null without items).
 * `onOpen` runs as either opens, so the view can select the row first. The ⋯ menu's root sits outside the context
 * menu: a menu inside a context menu trigger would take it for its parent. */
export function RowMenu({ label, header, groups, onOpen, children }: {
  label: string; header?: React.ReactNode; groups: MenuEntry[][]; onOpen?: () => void; children: (button: React.ReactNode) => React.ReactElement;
}) {
  const [handle] = useState(() => MenuPrimitive.createHandle());
  if (!groups.length) return children(null);
  const body = (
    <>
      {header && <div className="max-w-72 px-1.5 py-1">{header}</div>}
      {groups.map((g, n) => (
        <Fragment key={n}>
          {(n > 0 || header) && <DropdownMenuSeparator />}
          {g.map((e) => (
            <DropdownMenuItem key={e.label} variant={e.destructive ? "destructive" : "default"} onClick={e.onClick}>
              {e.label}
              {e.keycap && <kbd className="ml-auto rounded border border-border px-1 font-heading text-[11px] text-muted-foreground">{e.keycap}</kbd>}
            </DropdownMenuItem>
          ))}
        </Fragment>
      ))}
    </>
  );
  const open = (o: boolean) => { if (o) onOpen?.(); };
  const button = (
    <DropdownMenuTrigger handle={handle} aria-label={`${label} options`} onClick={(e) => e.stopPropagation()}
      className="relative hit-44 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 hover:text-foreground focus-visible:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100">
      <MoreHorizontal className="size-4" />
    </DropdownMenuTrigger>
  );
  return (
    <>
      <ContextMenu onOpenChange={open}>
        <ContextMenuTrigger render={children(button)} />
        <ContextMenuContent className="w-auto min-w-56">{body}</ContextMenuContent>
      </ContextMenu>
      <DropdownMenu handle={handle} onOpenChange={open}>
        <DropdownMenuContent align="end" className="w-auto min-w-56">{body}</DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export type MenuTrack = { id: string; rbId?: string; artist?: string; title?: string; label?: string; file?: string; tags: string[] };

/** The track menu for the selection `tracks`: a header (the track, or the count and its families), then Play, Play next
 * and Add to queue (`play`, through the player), Add to… and Similar, and Remove from `playlist` last; only what applies
 * and what the view has a handler for (`on`). `extra`: the view's own actions after those. */
export function TrackMenu({ tracks, scope, families, play = ["play", "playNext", "enqueue"], on = {}, playlist, keycaps, extra, ...row }: {
  tracks: MenuTrack[]; scope: PlayerTrack["scope"]; families: Families; play?: TrackAction[];
  on?: Partial<Record<"addTo" | "similar" | "remove", () => void>>; playlist?: string; keycaps?: boolean; extra?: MenuEntry[];
} & Omit<React.ComponentProps<typeof RowMenu>, "header" | "groups">) {
  const p = usePlayer();
  const queue = tracks.filter((t) => !t.id.startsWith("rb:")).map((t): PlayerTrack => ({ id: t.id, scope, artist: t.artist, title: t.title, file: t.file }));
  const run: Partial<Record<TrackAction, () => void>> = {
    play: () => { p.play(queue[0]); queue.slice(1).forEach(p.enqueue); },
    playNext: () => [...queue].reverse().forEach(p.playNext),
    enqueue: () => queue.forEach(p.enqueue),
    ...on,
  };
  const groups: MenuEntry[][] = trackMenu(tracks, { actions: [...play, ...(Object.keys(on) as TrackAction[])], playlist, keycaps }).map((g) => g.map((i) => ({ ...i, onClick: run[i.action]! })));
  if (extra?.length) groups.push(extra);
  const t = tracks[0];
  const fams = tracks.length > 1 ? menuFamilies(tracks.map((x) => x.tags), families) : [];
  const header = !t ? null : tracks.length === 1 ? (
    <>
      <p className="truncate font-heading text-sm font-medium">{t.title || "–"}</p>
      {(t.artist || t.label) && <p className="truncate text-xs text-muted-foreground">{[t.artist, t.label].filter(Boolean).join(" · ")}</p>}
    </>
  ) : (
    <>
      <p className="flex items-center gap-1 font-heading text-sm font-medium">
        {fams.map((f) => <span key={f} aria-hidden style={{ color: familyColor(families[f]) }}>{families[f].symbol}</span>)}
        {tracks.length} tracks
      </p>
      {fams.length > 0 && <p className="truncate text-xs text-muted-foreground">{fams.join(", ")}</p>}
    </>
  );
  return <RowMenu header={header} groups={groups} {...row} />;
}
