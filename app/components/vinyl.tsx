"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Printer, RefreshCw, Search, Star, Tags } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Section } from "@/components/track-sheet";
import { ago } from "@/components/library";
import { useTracklist } from "@/components/wantlist";
import { useJobs } from "@/components/jobs";
import { plural, safeUrl, send, useJson } from "@/lib/client";
import { TagChips } from "@/components/tag-editor";
import { Fingerprint, FingerprintLegend } from "@/components/fingerprint";
import { describeGlyph, type Compass } from "@/lib/fingerprint";
import { recordTags, sides, vinylGlyph, withoutLegacy } from "@/lib/labels";
import { usePrintQueue } from "@/lib/print-queue";
import { DEFAULT_TAG_SETS, toggleIn, withTag } from "@/lib/rekordbox";
import type { TagSets, TrackNote, Vinyl, VinylItem, VinylNote } from "@/lib/types";
import { cn } from "@/lib/utils";

const RPMS = [33, 45];

export function Detail({ item, tags, sets, compass = null, reload }: { item: VinylItem; tags: Record<string, string[]>; sets: TagSets; compass?: Compass | null; reload: () => void }) {
  const [note, setNote] = useState<VinylNote>(item.note);
  const [openTrack, setOpenTrack] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const loading = useTracklist(item.id, !item.tracks, reload);
  const dirty = useRef(false);
  // Once the tracklist arrives the engine has moved the old family/styles onto the tracks: take its track tags.
  const [hadTracks, setHadTracks] = useState(!!item.tracks);
  if (!hadTracks && item.tracks) {
    setHadTracks(true);
    setNote((n) => ({ ...withoutLegacy(n, item.tracks), tracks: item.note.tracks }));
  }

  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(async () => {
      const r = await send("/api/vinyl/note", { id: item.id, note }, "PUT");
      if (r.ok) reload();
      else toast.error("Could not save", { description: (r.data as { error?: string }).error });
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note]);

  const change = (patch: Partial<VinylNote>) => {
    dirty.current = true;
    setNote((n) => ({ ...withoutLegacy(n, item.tracks), ...patch }));
  };
  const setTrack = (pos: string, patch: Partial<TrackNote>) => change({ tracks: { ...note.tracks, [pos]: { ...note.tracks?.[pos], ...patch } } });
  const trackTags = (pos: string) => note.tracks?.[pos]?.tags ?? [];
  const positions = [...new Set((item.tracks ?? []).map((t) => t.position))];
  const onAll = recordTags(note).filter((n) => positions.length && positions.every((p) => trackTags(p).includes(n)));
  const applyAll = (tag: string, rv: string[]) =>
    change({ tracks: { ...note.tracks, ...Object.fromEntries(positions.map((p) => [p, { ...note.tracks?.[p], tags: withTag(trackTags(p), tag, rv) }])) } });
  const groups = sides(item.tracks ?? []);
  const sideNames = groups.length && groups[0][0] ? groups.map(([s]) => s) : groups.length ? [] : ["A", "B"];
  const glyph = vinylGlyph(note);

  return (
    <>
      <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
        <SheetTitle className="text-base leading-snug">{item.artist} – {item.title}</SheetTitle>
        <SheetDescription className="text-xs">{[item.label, item.catno, item.year, item.folder].filter(Boolean).join(" · ")}</SheetDescription>
        {safeUrl(item.uri) && (
          <a href={item.uri} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            Discogs <ExternalLink className="size-3" />
          </a>
        )}
      </SheetHeader>
      <div className="space-y-6 px-5 py-5">
        {compass && recordTags(note).length > 0 && (
          <Section title="Fingerprint">
            <div className="flex items-center gap-4">
              <Fingerprint glyph={glyph} compass={compass} size={120} />
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">{describeGlyph(glyph, compass)}</p>
              <FingerprintLegend />
            </div>
          </Section>
        )}
        {(item.condition || item.discogsNotes) && (
          <Section title="Condition">
            {item.condition && (
              <p className="text-sm">
                {[item.condition.media && `Media ${item.condition.media}`, item.condition.sleeve && `Sleeve ${item.condition.sleeve}`].filter(Boolean).join(" · ")}
              </p>
            )}
            {item.discogsNotes && <p className="text-sm whitespace-pre-line text-muted-foreground">{item.discogsNotes}</p>}
          </Section>
        )}
        {sideNames.length > 0 && (
          <Section title="RPM">
            <div className="flex flex-wrap gap-4">
              {sideNames.map((s) => (
                <div key={s} className="flex items-center gap-1">
                  <span className="w-5 text-xs text-muted-foreground">{s}</span>
                  {RPMS.map((r) => {
                    const on = note.rpm?.[s] === r;
                    return (
                      <Button key={r} size="sm" variant={on ? "secondary" : "ghost"} aria-pressed={on} aria-label={`Side ${s} ${r} RPM`}
                        onClick={() => {
                          const rpm = { ...note.rpm };
                          if (on) delete rpm[s];
                          else rpm[s] = r;
                          change({ rpm });
                        }}>{r}</Button>
                    );
                  })}
                </div>
              ))}
            </div>
          </Section>
        )}
        <Section title="Tracks">
          {loading && <p className="text-sm text-muted-foreground">Loading tracklist…</p>}
          {item.tracks?.length === 0 && <p className="text-sm text-muted-foreground">No tracklist on Discogs.</p>}
          {item.styles.length > 0 && <p className="text-xs text-muted-foreground">Discogs: {item.styles.join(" · ")}</p>}
          {positions.length > 0 && (
            <div className="space-y-2">
              <Button variant="ghost" size="sm" aria-expanded={applying} onClick={() => setApplying(!applying)}>
                <Tags /> Apply to all tracks
              </Button>
              {applying && <TagChips compact vocab={tags} sets={sets} on={onAll} families={{}} onToggle={applyAll} />}
            </div>
          )}
          <ul className="space-y-1">
            {item.tracks?.map((t, i) => {
              const tn = note.tracks?.[t.position] ?? {};
              const key = `${t.position}-${i}`;
              const mine = tn.tags ?? [];
              return (
                <li key={key} className="space-y-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="w-8 shrink-0 text-xs text-muted-foreground tabular-nums">{t.position}</span>
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    <Input aria-label={`BPM of ${t.position}`} placeholder="BPM" className="h-7 w-16 text-xs tabular-nums" maxLength={7} inputMode="decimal"
                      value={tn.bpm ?? ""} onChange={(e) => setTrack(t.position, { bpm: e.target.value })} />
                    <Input aria-label={`Key of ${t.position}`} placeholder="Key" className="h-7 w-14 text-xs" maxLength={4}
                      value={tn.key ?? ""} onChange={(e) => setTrack(t.position, { key: e.target.value })} />
                    <Button variant="ghost" size="icon-sm" aria-label={`Best track ${t.position}`} aria-pressed={!!tn.star}
                      onClick={() => setTrack(t.position, { star: !tn.star })}>
                      <Star className={cn(tn.star ? "fill-current" : "text-muted-foreground")} />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Tags of ${t.position}`} aria-expanded={openTrack === key}
                      onClick={() => setOpenTrack(openTrack === key ? null : key)}>
                      <Tags className={cn(!mine.length && "text-muted-foreground")} />
                    </Button>
                  </div>
                  {mine.length > 0 && <p className="pl-10 text-xs text-muted-foreground">{mine.join(" · ")}</p>}
                  {openTrack === key && (
                    <div className="pb-2 pl-10">
                      <TagChips compact vocab={tags} sets={sets} on={mine} families={{}} onToggle={(n, rv) => setTrack(t.position, { tags: toggleIn(mine, n, rv) })} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>
        <Section title="Note">
          <Textarea aria-label="Note" maxLength={300} value={note.note ?? ""} onChange={(e) => change({ note: e.target.value })} />
        </Section>
      </div>
    </>
  );
}

export function VinylView() {
  const { jobs, start, finished } = useJobs();
  const { data, reload } = useJson<Vinyl>("/api/vinyl", 0, [finished]);
  const [queue, setQueue] = usePrintQueue();
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const syncing = jobs.vinyl?.status === "running";
  const items = useMemo(() => data?.items ?? [], [data]);
  const compass = data?.compass ?? null;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? items.filter((i) => [i.artist, i.title, i.label, i.catno].some((v) => (v ?? "").toLowerCase().includes(needle))) : items;
  }, [items, q]);
  const selected = items.find((i) => i.id === openId) ?? null;
  const queued = queue.filter((id) => items.some((i) => i.id === id)).length;

  if (data && !data.updatedAt) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-6 md:px-10 md:py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Vinyl</h1>
        <div className="mt-8 flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
          <p className="text-sm text-muted-foreground">Read your Discogs collection once to label your records.</p>
          <Button disabled={syncing} onClick={() => start("vinyl")}>Sync collection</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-10 md:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Vinyl</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {data ? `${plural(items.length, "record")}${data.updatedAt ? ` · synced ${ago(data.updatedAt)}` : ""}` : "Loading…"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/vinyl/print" aria-disabled={!queued} className={cn(buttonVariants({ variant: "ghost" }), !queued && "pointer-events-none opacity-50")}>
            <Printer /> Print labels <span className="text-muted-foreground tabular-nums">{queued}</span>
          </Link>
          <Button variant="secondary" disabled={syncing} onClick={() => start("vinyl")}>
            <RefreshCw className={cn(syncing && "animate-spin")} /> Sync
          </Button>
        </div>
      </div>
      <div className="relative w-full sm:w-72">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label="Search records" placeholder="Search artist, title, label, catno" className="border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul>
        {data && shown.length === 0 && <li className="py-10 text-center text-sm text-muted-foreground">No records match.</li>}
        {shown.map((i) => {
          const inQueue = queue.includes(i.id);
          return (
            <li key={i.id} className="flex items-center gap-2 border-b border-border/40 py-1.5 [content-visibility:auto]">
              <input type="checkbox" className="size-4 shrink-0 accent-foreground" aria-label={`Print a label for ${i.artist} – ${i.title}`} checked={inQueue}
                onChange={() => setQueue(inQueue ? queue.filter((x) => x !== i.id) : [...queue, i.id])} />
              <button onClick={() => setOpenId(i.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-muted/50">
                <span className="flex size-7 shrink-0 items-center justify-center">
                  {compass && recordTags(i.note).length > 0 && <Fingerprint glyph={vinylGlyph(i.note)} compass={compass} size={28} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{i.artist} – {i.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[i.label, i.catno, i.year, i.folder].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Sheet open={!!selected} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl" initialFocus={false}>
          {selected && <Detail key={selected.id} item={selected} tags={data?.tags ?? {}} sets={data?.tagSets ?? DEFAULT_TAG_SETS} compass={compass} reload={reload} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
