"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useJobs } from "@/components/jobs";
import { SimilarSection, SuggestionChips, useRoute } from "@/components/similar";
import { TagChips, TagEditor } from "@/components/tag-editor";
import { Section, trackName } from "@/components/track-sheet";
import { isTyping, send, useJson } from "@/lib/client";
import { DEFAULT_TAG_SETS, effectiveTags, rivals, setTags, toggleIn, vocabulary, withTag } from "@/lib/rekordbox";
import {
  LISTS, acceptTags, addTags, adoptTags, bumpToday, keyAction, neighbourSuggestions, parseVinylId, playheadLeft, queueView, smartLists, step, todayCount, withTrackTags,
  type KeyAction, type ListKey, type QueueItem, type TagCheck, type Today,
} from "@/lib/tag-studio";
import type { LibraryPage, LibraryTrack, QueueEntry, RekordboxWriteStatus, SimilarResult, TagSuggestion, Vinyl } from "@/lib/types";
import { cn } from "@/lib/utils";

// Tracks changed in this tab today live in this browser only (like the print queue).
const TODAY = "crate.tagToday";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function useToday() {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(TODAY) ?? "null", () => "null");
  const s = useMemo(() => JSON.parse(raw) as Today | null, [raw]);
  const bump = (id: string) => {
    localStorage.setItem(TODAY, JSON.stringify(bumpToday(JSON.parse(localStorage.getItem(TODAY) ?? "null"), id)));
    listeners.forEach((l) => l());
  };
  return [todayCount(s), bump] as const;
}

/** Every library track with Rekordbox data and queued edits (the route pages by 1,000). */
function useLibrary(finished: number) {
  const [page, setPage] = useState<LibraryPage | null>(null);
  useEffect(() => {
    let live = true;
    const get = (offset: number) => fetch(`/api/library?limit=1000&offset=${offset}`, { cache: "no-store" }).then((r) => r.json() as Promise<LibraryPage>);
    (async () => {
      const first = await get(0);
      let tracks = first.tracks;
      while (tracks.length < first.total) {
        const next = (await get(tracks.length)).tracks;
        if (!next.length) break;
        tracks = [...tracks, ...next];
      }
      if (live) setPage({ ...first, tracks });
    })();
    return () => { live = false; };
  }, [finished]);
  return [page, setPage] as const;
}

const SHORTCUTS = [
  ["Space", "Play / pause"], ["Q W E", "Jump to ¼ ½ ¾"], ["J K", "−15 s / +15 s"], ["1–7", "Toggle a family"],
  ["Shift 1–5", "Energy e1–e5"], ["Enter", "Accept the strong suggestions"], ["← →", "Previous / next track"],
] as const;

function Shortcuts() {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label="Keyboard shortcuts" />}>?</PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {SHORTCUTS.map(([k, what]) => (
            <div key={k} className="contents">
              <dt className="text-xs text-muted-foreground tabular-nums">{k}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">Off while you type in a field.</p>
      </PopoverContent>
    </Popover>
  );
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function Player({ track, audioRef }: { track: LibraryTrack; audioRef: React.RefObject<HTMLAudioElement | null> }) {
  const [time, setTime] = useState({ at: 0, dur: 0 });
  const [imgW, setImgW] = useState(0);
  const seek = (to: number) => {
    const a = audioRef.current;
    if (a && Number.isFinite(a.duration)) a.currentTime = Math.min(a.duration, Math.max(0, to));
  };
  const id = encodeURIComponent(track.id);
  return (
    <div className="space-y-3">
      {track.hasSpectrogram ? (
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element -- local API image, no optimisation wanted */}
          <img src={`/api/spectrogram/library/${id}`} alt={`Spectrogram of ${trackName(track)}`} className="block h-auto w-full rounded-md border bg-muted"
            onLoad={(e) => setImgW(e.currentTarget.naturalWidth)} />
          {time.dur > 0 && imgW > 1024 && (
            <div aria-hidden className="pointer-events-none absolute inset-y-[12.5%] w-px bg-primary" style={{ left: `${playheadLeft(imgW, time.at / time.dur)}%` }} />
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No spectrogram for this track.</p>
      )}
      <audio
        ref={audioRef}
        controls
        preload="metadata"
        src={`/api/audio/library/${id}`}
        aria-label={`Play ${trackName(track)}`}
        className="h-10 w-full"
        onLoadedMetadata={(e) => setTime({ at: 0, dur: e.currentTarget.duration })}
        onTimeUpdate={(e) => setTime({ at: e.currentTarget.currentTime, dur: e.currentTarget.duration })}
      />
      <div className="flex flex-wrap items-center gap-1">
        {[0.25, 0.5, 0.75].map((f, i) => (
          <Button key={f} variant="ghost" size="sm" onClick={() => seek(time.dur * f)} aria-label={`Jump to ${f * 100}%`}>{["¼", "½", "¾"][i]}</Button>
        ))}
        <Button variant="ghost" size="sm" onClick={() => seek(time.at - 15)}>−15 s</Button>
        <Button variant="ghost" size="sm" onClick={() => seek(time.at + 15)}>+15 s</Button>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{time.dur ? `${fmt(time.at)} / ${fmt(time.dur)}` : ""}</span>
      </div>
    </div>
  );
}

export function TagStudio() {
  const { jobs, start, finished } = useJobs();
  const [page, setPage] = useLibrary(finished);
  const check = useJson<TagCheck>("/api/sound/tagcheck", 0, [finished]);
  const vinylData = useJson<Vinyl>("/api/vinyl", 0, [finished]);
  const rbs = useJson<RekordboxWriteStatus>("/api/rekordbox/status", 0, [finished]);
  const [today, bumpToday] = useToday();
  const [list, setList] = useState<ListKey | null>(null);
  // A chosen list is frozen so tagging a track does not shift the queue under you; reselect to refresh.
  const [frozen, setFrozen] = useState<QueueItem[] | null>(null);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [vinylTags, setVinylTags] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false); // below xl the queue folds away above the track
  const audio = useRef<HTMLAudioElement>(null);

  const sync = page?.rekordbox;
  const tracks = useMemo(() => page?.tracks ?? [], [page]);
  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const vinyl = vinylData.data;
  const lists = useMemo(
    () => smartLists({ tracks, families: sync?.families ?? {}, check: check.data, vinyl, vinylTags }),
    [tracks, sync, check.data, vinyl, vinylTags],
  );
  const shown = list ?? LISTS.find((l) => lists[l.key].length)?.key ?? "five";
  const items = queueView(frozen, lists[shown], currentKey);
  const current = items.find((i) => i.key === currentKey) ?? items[0] ?? null;
  const vid = current ? parseVinylId(current.id) : null;
  const record = vid ? vinyl?.items.find((r) => r.id === vid.rid) : undefined;
  const track = current && !vid ? byId.get(current.id) : undefined;
  const sets = sync?.tagSets ?? vinyl?.tagSets ?? DEFAULT_TAG_SETS;
  const vocab = useMemo(() => vocabulary(sync?.tags ?? {}, sets), [sync, sets]);
  const vinylOf = (id: string) => {
    const v = parseVinylId(id);
    return vinylTags[id] ?? (v && vinyl?.items.find((r) => r.id === v.rid)?.note.tracks?.[v.pos]?.tags) ?? [];
  };
  const tagsOf = (id: string) => (parseVinylId(id) ? vinylOf(id) : effectiveTags(byId.get(id)?.myTags ?? [], byId.get(id)?.pending));
  const on = current ? tagsOf(current.id) : [];

  const suggestRoute = useRoute<{ suggestions: TagSuggestion[] }>(track?.rbId ? `/api/sound/suggest?id=${encodeURIComponent(track.id)}` : null);
  const tagNeighbours = useRoute<{ results: SimilarResult[] }>(vid ? `/api/sound/similar?id=${encodeURIComponent(current!.id)}&mode=tags&k=10` : null);
  const suggestions = vid
    ? neighbourSuggestions((tagNeighbours?.data?.results ?? []).map((r) => tagsOf(r.id)), on)
    : suggestRoute?.data?.suggestions ?? [];

  const touched = (id: string) => {
    bumpToday(id);
    if (!frozen) setFrozen(items);
    if (current) setCurrentKey(current.key); // keeps the track on screen, marked done, when it leaves the list
  };
  const onPending = (id: string, pending: QueueEntry | undefined) => {
    setPage((p) => p && { ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, pending } : t)) });
    touched(id);
    rbs.reload();
  };

  /** Turns the current track's tags into `next`: digital through the Rekordbox queue, vinyl into its record note. */
  const applyTags = async (next: string[]) => {
    if (!current || busy || (next.length === on.length && next.every((t) => on.includes(t)))) return;
    setBusy(true);
    if (vid && record) {
      const overrides = { ...vinylTags, [current.id]: next };
      const note = Object.entries(overrides)
        .filter(([id]) => parseVinylId(id)?.rid === vid.rid)
        .reduce((n, [id, tags]) => withTrackTags(n, parseVinylId(id)!.pos, tags), record.note);
      const r = await send<{ error?: string }>("/api/vinyl/note", { id: vid.rid, note }, "PUT");
      if (r.ok) {
        setVinylTags(overrides);
        touched(current.id);
      } else toast.error("Could not save", { description: r.data.error });
    } else if (track?.rbId) {
      const c = setTags({ myTags: track.myTags ?? [], rating: track.rating ?? 0 }, track.pending, next);
      const r = await send<{ error?: string }>("/api/rekordbox/queue", { [track.rbId]: c.send });
      if (r.ok) onPending(track.id, c.pending);
      else toast.error("Could not queue the change", { description: r.data.error });
    }
    setBusy(false);
  };

  const adopt = (r: SimilarResult) => {
    const theirs = tagsOf(r.id);
    if (!theirs.length) return toast("This track has no tags");
    applyTags(adoptTags(on, theirs, vinyl && vid ? vinyl.tags : vocab, sets));
  };
  const families = (vid ? vinyl?.tags : vocab)?.family ?? [];
  const accepted = acceptTags(on, suggestions, families, sets);
  const acceptAll = () => applyTags(accepted);
  const next = () => setCurrentKey(step(items, current?.key ?? null, 1));
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [current?.key]);
  const ignore = async () => {
    if (!current?.check) return;
    const r = await send<{ error?: string }>("/api/sound/tagcheck", { id: current.id, ...current.check });
    if (!r.ok) return toast.error("Could not ignore", { description: r.data.error });
    setCurrentKey(step(items, current.key, items[items.length - 1]?.key === current.key ? -1 : 1));
    setFrozen(items.filter((i) => i.key !== current.key));
    check.reload();
  };
  const play = (r: SimilarResult) => {
    if (!audio.current) return;
    audio.current.src = `/api/audio/${r.scope}/${encodeURIComponent(r.id)}`;
    audio.current.play().catch(() => {});
  };

  const act = (a: KeyAction) => {
    const el = audio.current;
    const v = vid ? vinyl?.tags ?? {} : vocab;
    if (a.type === "play" && el) {
      if (el.paused) el.play().catch(() => {});
      else el.pause();
    }
    if (a.type === "jump" && el && Number.isFinite(el.duration)) el.currentTime = el.duration * a.at;
    if (a.type === "seek" && el && Number.isFinite(el.duration)) el.currentTime = Math.min(el.duration, Math.max(0, el.currentTime + a.by));
    if (a.type === "family" && v.family?.[a.index]) applyTags(toggleIn(on, v.family[a.index], []));
    const energy = a.type === "energy" ? sets.energy?.tags[a.index] : undefined;
    if (energy) applyTags(withTag(on, energy, rivals(sets, energy)));
    if (a.type === "accept") acceptAll();
    if (a.type === "next") next();
    if (a.type === "prev") setCurrentKey(step(items, current?.key ?? null, -1));
  };
  const actRef = useRef(act);
  useEffect(() => {
    actRef.current = act;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const a = keyAction(e);
      if (!a) return;
      e.preventDefault();
      actRef.current(a);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const inRb = tracks.filter((t) => t.rbId).length;
  const queued = rbs.data?.queued ?? 0;
  const vinylTrack = record?.tracks?.find((t) => t.position === vid?.pos);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 md:px-10 md:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Tag</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {page ? `${(inRb - lists.inbox.length).toLocaleString("en")} tagged of ${inRb.toLocaleString("en")} in Rekordbox · today ${today}` : "Loading…"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {rbs.data?.running && <span className="text-xs text-muted-foreground">Close Rekordbox first</span>}
          <Button variant="secondary" disabled={!rbs.data || rbs.data.running || jobs.rbwrite?.status === "running"} onClick={() => start("rbwrite")}>
            Write to Rekordbox <span className="text-muted-foreground tabular-nums">({queued})</span>
          </Button>
          <Shortcuts />
        </div>
      </div>

      {/* Three columns only from xl (1280 px): narrower, the middle column squeezed and its rows overlapped. */}
      <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[15rem_minmax(0,1fr)_20rem]">
        <nav aria-label="Queue" className="space-y-4 md:col-span-2 xl:sticky xl:top-16 xl:col-span-1 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto">
          <div className="flex flex-col gap-0.5 max-xl:flex-row max-xl:flex-wrap">
            {LISTS.map((l) => (
              <button
                key={l.key}
                aria-current={shown === l.key ? "true" : undefined}
                onClick={() => { setList(l.key); setFrozen(lists[l.key]); setCurrentKey(null); }}
                className={cn("flex h-8 items-center rounded-md px-2 text-left text-sm text-muted-foreground hover:bg-muted/50 hover:text-foreground", shown === l.key && "bg-muted font-medium text-foreground")}
              >
                <span className="flex-1">{l.label}</span>
                <span className="text-xs tabular-nums max-xl:ml-2">{lists[l.key].length.toLocaleString("en")}</span>
              </button>
            ))}
            <Button variant="ghost" size="sm" className="xl:hidden" aria-expanded={queueOpen} onClick={() => setQueueOpen(!queueOpen)}>
              {queueOpen ? "Hide list" : `Show list (${items.length.toLocaleString("en")})`}
            </Button>
          </div>
          <ul className={cn("border-t pt-2 max-xl:max-h-64 max-xl:overflow-y-auto", !queueOpen && "max-xl:hidden")}>
            {page && !items.length && <li className="px-2 py-6 text-center text-sm text-muted-foreground">Nothing to tag here.</li>}
            {items.map((i) => (
              <li key={i.key}>
                <button
                  onClick={() => setCurrentKey(i.key)}
                  aria-current={current?.key === i.key ? "true" : undefined}
                  className={cn("w-full rounded-md px-2 py-1.5 text-left hover:bg-muted/50", current?.key === i.key && "bg-muted")}
                >
                  <span className="block truncate text-sm">{trackName(i)}</span>
                  {i.reason && <span className="block truncate text-xs text-muted-foreground">{i.reason}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <section aria-label="Current track" className="min-w-0 space-y-6">
          {!current ? (
            <p className="text-sm text-muted-foreground">{page ? "Pick a list on the left." : "Loading…"}</p>
          ) : (
            <>
              <div className="space-y-1">
                <h2 className="text-lg leading-snug font-medium">{trackName(current)}</h2>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {vid
                    ? [record?.artist && `${record.artist} – ${record.title}`, record?.label, record?.catno, vinylTrack && `side ${vid.pos}`].filter(Boolean).join(" · ")
                    : [track?.bpm && `${Math.round(track.bpm)} BPM`, track?.key, track?.format].filter(Boolean).join(" · ")}
                </p>
                {current.done ? (
                  <div className="flex items-center gap-3 pt-1">
                    <p className="flex items-center gap-1.5 text-sm text-ok"><Check className="size-4" /> Done</p>
                    {items.length > 1 && <Button size="sm" variant="secondary" onClick={next}>Next →</Button>}
                  </div>
                ) : (
                  current.reason && <p className="text-sm text-muted-foreground">{current.reason}</p>
                )}
              </div>
              {track && <Player key={`player-${track.id}`} track={track} audioRef={audio} />}
              <SimilarSection
                key={current.id}
                track={track ?? { id: current.id }}
                sets={sets}
                onPlay={play}
                onPending={() => {}}
                onAdopt={adopt}
                adoptable={(r) => tagsOf(r.id).length > 0}
                suggest={false}
                modes={vid ? [["tags", "Same tags"]] : undefined}
              />
            </>
          )}
        </section>

        <aside aria-label="Tags" className="min-w-0 space-y-6">
          {current && track?.rbId && sync && (
            <Section title="Tags">
              <TagEditor key={track.id} track={track} tags={sync.tags} sets={sets} families={sync.families} onPending={(p) => onPending(track.id, p)} />
            </Section>
          )}
          {current && vid && (
            <Section title="Tags">
              <TagChips vocab={vinyl?.tags ?? {}} sets={sets} on={on} families={sync?.families ?? {}} disabled={busy} onToggle={(n, rv) => applyTags(toggleIn(on, n, rv))} />
            </Section>
          )}
          {current && (
            <Section title="Suggestions">
              <SuggestionChips suggestions={suggestions} on={on} disabled={busy} onAdd={(t) => applyTags(addTags(on, [t], sets))} />
              {suggestions.some((s) => !on.includes(s.tag)) && <p className="text-xs text-muted-foreground">Solid: strong, taken by Enter. Faint: add by hand.</p>}
              {vid && record?.styles.length ? <p className="text-xs text-muted-foreground">Discogs: {record.styles.join(" · ")}</p> : null}
              {suggestions.some((s) => !on.includes(s.tag)) ? (
                <Button variant="secondary" size="sm" disabled={busy || accepted.length === on.length && accepted.every((t) => on.includes(t))} onClick={acceptAll}>Accept suggestions</Button>
              ) : (
                !vid && <p className="text-sm text-muted-foreground">{suggestRoute?.error ?? (suggestRoute ? "No suggestions." : "Loading…")}</p>
              )}
            </Section>
          )}
          {current?.check && (
            <Button variant="ghost" size="sm" onClick={ignore}>Ignore</Button>
          )}
        </aside>
      </div>
    </div>
  );
}
