"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { send } from "@/lib/client";
import { COLOR_HEX, effectiveTags, isPendingTag, rivals, setRating, toggleTag, vocabulary, type Change } from "@/lib/rekordbox";
import type { Families, LibraryTrack, QueueEntry, TagSets } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Muted dot on a change that is queued but not written to Rekordbox yet. */
export function PendingDot() {
  return (
    <span title="Not written to Rekordbox yet" className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground/60">
      <span className="sr-only">(not written yet)</span>
    </span>
  );
}

export function FamilyDot({ color, label }: { color?: string; label: string }) {
  if (!color || !COLOR_HEX[color]) return null;
  return <span title={label} className="inline-block size-1.5 shrink-0 rounded-full" style={{ backgroundColor: COLOR_HEX[color] }} />;
}

/** My Tags as toggle chips per group plus a 0–5 star rating; every change is queued for rekordbox-write. */
export function TagEditor({
  track, tags, sets, families, onPending,
}: {
  track: LibraryTrack;
  tags: Record<string, string[]>;
  sets: TagSets;
  families: Families;
  onPending: (pending: QueueEntry | undefined) => void;
}) {
  const [busy, setBusy] = useState(false);
  const synced = { myTags: track.myTags ?? [], rating: track.rating ?? 0 };
  const p = track.pending;
  const on = effectiveTags(synced.myTags, p);
  const rating = p?.rating ?? synced.rating;

  const submit = async (c: Change) => {
    setBusy(true);
    const r = await send<{ error?: string }>("/api/rekordbox/queue", { [track.rbId!]: c.send });
    setBusy(false);
    if (r.ok) onPending(c.pending);
    else toast.error("Could not queue the change", { description: r.data.error });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div role="group" aria-label="Rating" className="flex items-center">
          {[1, 2, 3, 4, 5].map((n) => (
            <Button
              key={n}
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              aria-label={`${n} star${n === 1 ? "" : "s"}`}
              aria-pressed={n === rating}
              onClick={() => submit(setRating(synced, p, n === rating ? 0 : n))}
            >
              <Star className={cn(n <= rating ? "fill-foreground text-foreground" : "text-muted-foreground/40")} />
            </Button>
          ))}
        </div>
        {p?.rating !== undefined && p.rating !== synced.rating && <PendingDot />}
      </div>
      <TagChips
        vocab={vocabulary(tags, sets)}
        sets={sets}
        on={on}
        families={families}
        disabled={busy}
        pending={(n) => isPendingTag(synced.myTags, p, n)}
        onToggle={(n, rivals) => submit(toggleTag(synced, p, n, rivals))}
      />
    </div>
  );
}

/** Toggle chips per row; a tag of a one-of tag set (energy, mood) passes its set's tags as `rivals`. */
export function TagChips({
  vocab, sets, on, families, onToggle, disabled, pending, compact,
}: {
  vocab: Record<string, string[]>;
  sets: TagSets;
  on: string[];
  families: Families;
  onToggle: (tag: string, rivals: string[]) => void;
  disabled?: boolean;
  pending?: (tag: string) => boolean;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "space-y-2" : "space-y-4"}>
      {Object.entries(vocab).map(([group, names]) =>
        names.length ? (
          <div key={group} className={compact ? "space-y-1" : "space-y-1.5"}>
            <p className="text-xs text-muted-foreground">{group}</p>
            <div className={cn("flex flex-wrap", compact ? "gap-1" : "gap-1.5")}>
              {names.map((n) => (
                <Button
                  key={n}
                  size={compact ? "xs" : "sm"}
                  variant={on.includes(n) ? "default" : "outline"}
                  className="rounded-full max-sm:h-8"
                  disabled={disabled}
                  aria-pressed={on.includes(n)}
                  onClick={() => onToggle(n, rivals(sets, n))}
                >
                  {group === "family" && <FamilyDot color={families[n]?.color} label={n} />}
                  {n}
                  {pending?.(n) && <PendingDot />}
                </Button>
              ))}
            </div>
          </div>
        ) : null,
      )}
    </div>
  );
}
