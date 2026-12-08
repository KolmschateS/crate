"use client";

import { useEffect, useState } from "react";
import { ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AddToDialog, usePlaylists, warnSkipped } from "@/components/playlists";
import { send } from "@/lib/client";
import type { LibraryTrack } from "@/lib/types";

/** "Add to playlist" for library tracks `ids` (a gig's section list too): the workspace's Add to… dialog. */
export function AddToPlaylist({ ids, label = "Add to playlist", size = "sm", disabled }: { ids: string[]; label?: string; size?: "sm" | "xs"; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} variant="ghost" disabled={disabled || !ids.length} onClick={() => setOpen(true)}>
        <ListPlus /> {label}
      </Button>
      {open && <Picker ids={ids} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Loads the playlists and the tracks' Rekordbox ids only once the button is pressed. */
function Picker({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const pl = usePlaylists();
  const [rbIds, setRbIds] = useState<string[] | null>(null);
  useEffect(() => {
    // Once per opening: the caller's ids array and onClose are new on every render.
    send<{ tracks: LibraryTrack[] }>("/api/library", { ids }).then((r) => {
      const found = (r.data.tracks ?? []).flatMap((t) => (t.rbId ? [t.rbId] : []));
      warnSkipped(ids.length - found.length);
      if (!found.length) onClose();
      setRbIds(found);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <AddToDialog pl={pl} trackIds={rbIds ?? []} open={!!rbIds?.length && !!pl.view} onOpenChange={(o) => !o && onClose()} />;
}
