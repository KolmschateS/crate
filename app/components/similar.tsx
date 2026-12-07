"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Section, trackName } from "@/components/track-sheet";
import { send } from "@/lib/client";
import { effectiveTags, setTags } from "@/lib/rekordbox";
import { addTags } from "@/lib/tag-studio";
import type { LibraryTrack, QueueEntry, SimilarResult, TagSets, TagSuggestion } from "@/lib/types";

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
const MODES: readonly (readonly [Mode, string])[] = [["sound", "Klinkt als"], ["mix", "Mixt met"]];

/** Dashed tag suggestion chips (one per tag, its whys joined); tags already `on` are left out. */
export function SuggestionChips({ suggestions, on, disabled, onAdd }: { suggestions: TagSuggestion[]; on: string[]; disabled?: boolean; onAdd: (tag: string) => void }) {
  const whys = new Map<string, string[]>();
  for (const s of suggestions) if (!on.includes(s.tag)) whys.set(s.tag, [...(whys.get(s.tag) ?? []), s.why]);
  return whys.size > 0 ? (
    <div className="flex flex-wrap gap-1.5">
      {[...whys].map(([tag, why]) => (
        <Button key={tag} size="sm" variant="outline" className="h-auto rounded-full border-dashed py-1" disabled={disabled} title={`Add ${tag}`} onClick={() => onAdd(tag)}>
          {tag}
          <span className="text-xs font-normal text-muted-foreground">{why.join(" · ")}</span>
        </Button>
      ))}
    </div>
  ) : null;
}

/** Five tracks that sound like or mix with this one, and dashed tag suggestions that queue the tag when clicked.
 * `onAdopt` adds a "Tags overnemen" button per row; `suggest={false}` leaves the suggestions out. */
export function SimilarSection({
  track, sets, onPlay, onPending, onAdopt, modes = MODES, suggest: withSuggest = true,
}: {
  track: LibraryTrack;
  sets: TagSets;
  onPlay: (r: SimilarResult) => void;
  onPending: (pending: QueueEntry | undefined) => void;
  onAdopt?: (r: SimilarResult) => void;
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
    <Section title="Lijkt op">
      <div role="group" aria-label="Lijkt op" className="flex gap-1">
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
                <Button variant="ghost" size="icon-sm" aria-label={`Play ${trackName(r)}`} onClick={() => onPlay(r)}>
                  <Play />
                </Button>
              )}
              <span className="min-w-0 flex-1 basis-40 truncate">{trackName(r)}</span>
              <span className="max-w-full truncate text-xs text-muted-foreground tabular-nums">{r.reason}</span>
              {onAdopt && (
                <Button variant="ghost" size="xs" className="ml-auto shrink-0" onClick={() => onAdopt(r)}>Tags overnemen</Button>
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
