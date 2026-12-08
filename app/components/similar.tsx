"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AddToPlaylist } from "@/components/add-to-playlist";
import { Section, trackName } from "@/components/track-sheet";
import { send } from "@/lib/client";
import { effectiveTags, setTags } from "@/lib/rekordbox";
import { addTags, isStrong } from "@/lib/tag-studio";
import type { LibraryTrack, QueueEntry, SimilarResult, TagSets, TagSuggestion } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The route's JSON or its error message; null while `url` loads. */
export function useRoute<T>(url: string | null) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    fetch(url, { cache: "no-store" }).then(async (r) => {
      const body = await r.json().catch(() => ({}));
      if (live) setState(r.ok ? { url, data: body } : { url, error: body.error ?? "Could not load" });
    });
    return () => { live = false; };
  }, [url]);
  return state?.url === url ? state : null;
}

type Mode = "sound" | "mix" | "tags";
const MODES: readonly (readonly [Mode, string])[] = [["sound", "Sounds like"], ["mix", "Mixes with"]];

/** Dashed tag suggestion chips (one per tag, its whys joined); tags already `on` are left out. Strong ones (see
 * isStrong) have a solid dashed border, the rest are faint. */
export function SuggestionChips({ suggestions, on, disabled, onAdd }: { suggestions: TagSuggestion[]; on: string[]; disabled?: boolean; onAdd: (tag: string) => void }) {
  const whys = new Map<string, string[]>();
  const strong = new Set(suggestions.filter(isStrong).map((s) => s.tag));
  for (const s of suggestions) if (!on.includes(s.tag)) whys.set(s.tag, [...(whys.get(s.tag) ?? []), s.why]);
  return whys.size > 0 ? (
    <div className="flex flex-wrap gap-1.5">
      {[...whys].map(([tag, why]) => (
        <Button
          key={tag} size="sm" variant="outline" disabled={disabled} title={`Add ${tag}`} onClick={() => onAdd(tag)}
          className={cn("h-auto rounded-full border-dashed py-1", strong.has(tag) ? "border-foreground/50" : "text-muted-foreground opacity-70")}
        >
          {tag}
          <span className="text-xs font-normal text-muted-foreground">{why.join(" · ")}</span>
        </Button>
      ))}
    </div>
  ) : null;
}

/** Where a result's sheet opens: its tab with ?track=. */
export const trackHref = (r: SimilarResult) => `/${r.scope}?track=${encodeURIComponent(r.id)}`;

/** Five tracks that sound like or mix with this one, and dashed tag suggestions that queue the tag when clicked.
 * A title opens that track's sheet (`onOpen`, else its tab); `onAdopt` adds a "Copy tags" button per row, off where
 * `adoptable` says the row has no tags; `suggest={false}` leaves the suggestions out. */
export function SimilarSection({
  track, sets, onPlay, onPending, onOpen, onAdopt, adoptable = () => true, modes = MODES, suggest: withSuggest = true,
}: {
  track: LibraryTrack;
  sets: TagSets;
  onPlay: (r: SimilarResult) => void;
  onPending: (pending: QueueEntry | undefined) => void;
  onOpen?: (r: SimilarResult) => void;
  onAdopt?: (r: SimilarResult) => void;
  adoptable?: (r: SimilarResult) => boolean;
  modes?: readonly (readonly [Mode, string])[];
  suggest?: boolean;
}) {
  const [mode, setMode] = useState<Mode>(modes[0][0]);
  const [busy, setBusy] = useState(false);
  const id = encodeURIComponent(track.id);
  const similar = useRoute<{ results: SimilarResult[] }>(`/api/sound/similar?id=${id}&mode=${mode}&k=5`);
  const suggest = useRoute<{ suggestions: TagSuggestion[] }>(withSuggest ? `/api/sound/suggest?id=${id}` : null);
  const synced = { myTags: track.myTags ?? [], rating: track.rating ?? 0 };
  const on = effectiveTags(synced.myTags, track.pending);

  const queue = async (tag: string) => {
    const c = setTags(synced, track.pending, addTags(on, [tag], sets)); // an energy or mood tag replaces the one there
    setBusy(true);
    const r = await send<{ error?: string }>("/api/rekordbox/queue", { [track.rbId!]: c.send });
    setBusy(false);
    if (r.ok) onPending(c.pending);
    else toast.error("Could not queue the tag", { description: r.data.error });
  };

  const results = similar?.data?.results;
  return (
    <Section title="Similar">
      <div role="group" aria-label="Similar" className="flex gap-1">
        {modes.map(([m, label]) => (
          <Button key={m} size="sm" variant={mode === m ? "secondary" : "ghost"} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {label}
          </Button>
        ))}
      </div>
      {!similar ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : similar.error || !results?.length ? (
        <p className="text-sm text-muted-foreground">{similar.error ?? "No matches."}</p>
      ) : (
        <ul className="divide-y">
          {results.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1 text-sm">
              {r.scope !== "vinyl" && (
                <Button variant="ghost" size="icon-sm" className="max-sm:size-10" aria-label={`Play ${trackName(r)}`} onClick={() => onPlay(r)}>
                  <Play />
                </Button>
              )}
              {r.scope === "vinyl" ? (
                <span className="min-w-0 flex-1 basis-40 truncate">{trackName(r)}</span>
              ) : (
                <Link
                  href={trackHref(r)}
                  className="min-w-0 flex-1 basis-40 truncate underline-offset-4 hover:underline"
                  onClick={onOpen && ((e) => { e.preventDefault(); onOpen(r); })}
                >
                  {trackName(r)}
                </Link>
              )}
              <span className="max-w-full truncate text-xs text-muted-foreground tabular-nums">{r.reason}</span>
              {r.scope === "library" && <AddToPlaylist ids={[r.id]} size="xs" />}
              {onAdopt && (
                <span className="ml-auto shrink-0" title={adoptable(r) ? undefined : "This track has no tags to copy"}>
                  <Button variant="ghost" size="xs" className="max-sm:h-10" disabled={!adoptable(r)} onClick={() => onAdopt(r)}>Copy tags</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {track.rbId && (
        <div className="pt-2">
          <SuggestionChips suggestions={suggest?.data?.suggestions ?? []} on={on} disabled={busy} onAdd={queue} />
        </div>
      )}
    </Section>
  );
}
