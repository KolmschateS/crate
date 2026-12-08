/** The track menu's items: which actions show for the selection and the view. Pure; components/track-menu draws them. */
import { familyOf } from "@/lib/rekordbox";
import type { Families } from "@/lib/types";

export type TrackAction = "play" | "playNext" | "enqueue" | "addTo" | "similar" | "remove";
export type TrackMenuItem = { action: TrackAction; label: string; keycap?: string; destructive?: boolean };

/** The groups for `tracks`: only the `actions` the view offers that apply, never a disabled item. Play needs audio (an
 * rb: row has none), Add to… and Remove a Rekordbox id, Similar one track, Remove a `playlist` (its name). `keycaps`
 * where the workspace shortcuts work. */
export function trackMenu(
  tracks: { id: string; rbId?: string }[],
  { actions, playlist, keycaps = true }: { actions: TrackAction[]; playlist?: string; keycaps?: boolean },
): TrackMenuItem[][] {
  const playable = tracks.some((t) => !t.id.startsWith("rb:"));
  const inRekordbox = tracks.some((t) => t.rbId);
  const key = (k: string) => (keycaps ? k : undefined);
  const groups: (TrackMenuItem | false)[][] = [
    [
      playable && { action: "play", label: "Play", keycap: key("Space") },
      playable && { action: "playNext", label: "Play next" },
      playable && { action: "enqueue", label: "Add to queue" },
    ],
    [
      inRekordbox && { action: "addTo", label: "Add to…", keycap: key("A") },
      playable && tracks.length === 1 && { action: "similar", label: "Similar" },
    ],
    [inRekordbox && !!playlist && { action: "remove", label: `Remove from ${playlist}`, keycap: key("Del"), destructive: true }],
  ];
  return groups.map((g) => g.filter((i): i is TrackMenuItem => !!i && actions.includes(i.action))).filter((g) => g.length);
}

/** The selection's main families (each track's first), once each, in families order. */
export function menuFamilies(tags: string[][], families: Families) {
  const mine = new Set(tags.map((t) => familyOf(t, families)));
  return Object.keys(families).filter((f) => mine.has(f));
}
