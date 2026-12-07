"use client";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SpectrumChart } from "@/components/spectrum-chart";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PlayControls, usePlayer } from "@/components/player";
import { AddToPlaylist } from "@/components/add-to-playlist";
import { Cover } from "@/components/cover";
import { camelot } from "@/lib/browse";
import { downloadedDay } from "@/lib/inbox";
import { cn } from "@/lib/utils";
import type { Spectrum } from "@/lib/types";

const VERDICTS: Record<string, string> = { ok: "OK", suspect: "Suspect", broken: "Broken" };

export function VerdictBadge({ verdict, className }: { verdict?: string; className?: string }) {
  const v = verdict && VERDICTS[verdict] ? verdict : "broken";
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-xs font-medium",
        v === "ok" && "border-ok/25 bg-ok/10 text-ok",
        v === "suspect" && "border-suspect/25 bg-suspect/10 text-suspect",
        v === "broken" && "border-broken/25 bg-broken/10 text-broken",
        className,
      )}
    >
      {VERDICTS[v]}
    </span>
  );
}

const DOT: Record<string, string> = { ok: "bg-ok", suspect: "bg-suspect", broken: "bg-broken" };

/** Small coloured dot for a verdict; the label is for screen readers and hover. */
export function VerdictDot({ verdict }: { verdict?: string }) {
  const v = verdict && VERDICTS[verdict] ? verdict : "broken";
  return (
    <span title={VERDICTS[v]} className={cn("inline-block size-1.5 shrink-0 rounded-full", DOT[v])}>
      <span className="sr-only">{VERDICTS[v]}</span>
    </span>
  );
}

export const trackName = (t: { artist?: string; title?: string; file?: string }) =>
  t.artist || t.title ? `${t.artist || "Unknown artist"} – ${t.title || "Untitled"}` : t.file || "Unknown track";

export type SheetTrack = {
  id: string;
  artist?: string;
  title?: string;
  file?: string;
  format?: string;
  cutoffKhz?: number | null;
  verdict?: string;
  reason?: string;
  spectrum?: Spectrum;
  hasSpectrogram?: boolean;
  hasAudio?: boolean;
  bpm?: number | string | null;
  key?: string | null;
  downloadedAt?: string;
};

export function Section({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("space-y-2", className)}>
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** Right-side panel for one track: spectrogram, play controls for the shared player, spectrum chart, then `children`. */
export function TrackSheet({
  track, scope, open, onOpenChange, children,
}: {
  track: SheetTrack | null;
  scope: "inbox" | "library";
  open: boolean;
  onOpenChange: (o: boolean) => void;
  children?: React.ReactNode;
}) {
  const t = track;
  const name = t ? trackName(t) : "";
  const p = usePlayer();
  const on = !!t && p.isCurrent(t) && p.playing;
  const bpmKey = t ? [Number(t.bpm) ? `${Math.round(Number(t.bpm))} BPM` : "", t.key ? camelot(t.key) ?? t.key : ""].filter(Boolean).join(" · ") : "";
  return (
    <Sheet open={open && !!t} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl" initialFocus={false}>
        {t && (
          <>
            <SheetHeader className="gap-1.5 border-b px-5 py-4 pr-12">
              <div className="flex items-start gap-2">
                <Cover scope={scope} id={t.id} size={120} className="mr-2 rounded-md" />
                <SheetTitle className="min-w-0 flex-1 text-base leading-snug">{name}</SheetTitle>
                {scope === "inbox" && t.hasAudio !== false && (
                  <Button
                    size="sm" className="shrink-0"
                    onClick={() => (p.isCurrent(t) ? p.toggle() : p.play({ id: t.id, scope, artist: t.artist, title: t.title, file: t.file }))}
                  >
                    {on ? <Pause /> : <Play />} {on ? "Pause" : "Play"}
                  </Button>
                )}
              </div>
              <SheetDescription className="break-all text-xs">{t.file}</SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground tabular-nums">
                <VerdictBadge verdict={t.verdict} />
                {t.format && <span>{t.format}</span>}
                {t.cutoffKhz != null && <span>· cutoff {t.cutoffKhz} kHz</span>}
                {scope === "inbox" && bpmKey && <span className="font-medium text-foreground">· {bpmKey}</span>}
                {scope === "inbox" && t.downloadedAt && <span>· downloaded {downloadedDay(t)}</span>}
                {scope === "library" && <span className="ml-auto"><AddToPlaylist ids={[t.id]} /></span>}
              </div>
              {t.reason && <p className="text-sm text-muted-foreground">{t.reason}</p>}
            </SheetHeader>
            <div className="space-y-6 px-5 py-5">
              <Section title="Spectrogram">
                {t.hasSpectrogram ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local API image, no optimisation wanted
                  <img
                    key={t.id}
                    src={`/api/spectrogram/${scope}/${encodeURIComponent(t.id)}`}
                    alt={`Spectrogram of ${name}`}
                    className="block h-auto w-full rounded-md border bg-muted"
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">No spectrogram for this track.</p>
                )}
                {t.hasAudio !== false && (
                  <div className="pt-1">
                    <PlayControls track={{ id: t.id, scope, artist: t.artist, title: t.title, file: t.file }} />
                  </div>
                )}
              </Section>
              <Section title="Average spectrum · dB by kHz">
                {t.spectrum ? (
                  <SpectrumChart key={t.id} spectrum={t.spectrum} cutoffKhz={t.cutoffKhz} label={name} />
                ) : (
                  <p className="text-sm text-muted-foreground">No spectrum for this track.</p>
                )}
              </Section>
              {children}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
