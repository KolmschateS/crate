"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Section, trackName } from "@/components/track-sheet";
import { send } from "@/lib/client";
import { effectiveTags, toggleTag } from "@/lib/rekordbox";
import type { LibraryTrack, QueueEntry, SimilarResult, TagSuggestion } from "@/lib/types";

/** The route's JSON or its error message; null while `url` loads. */
function useRoute<T>(url: string) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(url, { cache: "no-store" }).then(async (r) => {
      const body = await r.json().catch(() => ({}));
      if (live) setState(r.ok ? { url, data: body } : { url, error: body.error ?? "Could not load" });
    });
    return () => { live = false; };
  }, [url]);
  return state?.url === url ? state : null;
}

const MODES = [["sound", "Klinkt als"], ["mix", "Mixt met"]] as const;

/** Five tracks that sound like or mix with this one, and dashed tag suggestions that queue the tag when clicked. */
export function SimilarSection({
  track, onPlay, onPending,
}: {
  track: LibraryTrack;
  onPlay: (r: SimilarResult) => void;
  onPending: (pending: QueueEntry | undefined) => void;
}) {
  const [mode, setMode] = useState<"sound" | "mix">("sound");
  const [busy, setBusy] = useState(false);
  const id = encodeURIComponent(track.id);
  const similar = useRoute<{ results: SimilarResult[] }>(`/api/sound/similar?id=${id}&mode=${mode}&k=5`);
  const suggest = useRoute<{ suggestions: TagSuggestion[] }>(`/api/sound/suggest?id=${id}`);
  const synced = { myTags: track.myTags ?? [], rating: track.rating ?? 0 };
  const on = effectiveTags(synced.myTags, track.pending);
  const whys = new Map<string, string[]>();
  for (const s of suggest?.data?.suggestions ?? []) if (!on.includes(s.tag)) whys.set(s.tag, [...(whys.get(s.tag) ?? []), s.why]);

  const queue = async (tag: string) => {
    const c = toggleTag(synced, track.pending, tag);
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
        {MODES.map(([m, label]) => (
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
            <li key={r.id} className="flex items-center gap-2 py-1 text-sm">
              <Button variant="ghost" size="icon-sm" aria-label={`Play ${trackName(r)}`} onClick={() => onPlay(r)}>
                <Play />
              </Button>
              <span className="min-w-0 flex-1 truncate">{trackName(r)}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{r.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {track.rbId && whys.size > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-2">
          {[...whys].map(([tag, why]) => (
            <Button
              key={tag}
              size="sm"
              variant="outline"
              className="h-auto rounded-full border-dashed py-1"
              disabled={busy}
              title={`Add ${tag} (queued for Rekordbox)`}
              onClick={() => queue(tag)}
            >
              {tag}
              <span className="text-xs font-normal text-muted-foreground">{why.join(" · ")}</span>
            </Button>
          ))}
        </div>
      )}
    </Section>
  );
}
