"use client";

import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, ListMusic, ListPlus, Pause, Play, RotateCcw, RotateCw, SkipForward, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Cover } from "@/components/cover";
import { TrackFingerprint } from "@/components/fingerprint";
import { LibraryTrackSheet } from "@/components/library";
import { AddToPlaylist } from "@/components/add-to-playlist";
import { useRoute } from "@/components/similar";
import { trackName } from "@/components/track-sheet";
import { CONTROLS, isTyping, useJson } from "@/lib/client";
import { HISTORY_MAX, emptyPlayer, playError, playerReducer, plotCrop, seekFraction, type PlayerState, type PlayerTrack } from "@/lib/player";
import { DEFAULT_TAG_SETS, effectiveTags } from "@/lib/rekordbox";
import type { LibraryPage, SimilarResult } from "@/lib/types";
import { cn } from "@/lib/utils";

const HISTORY = "crate.playerHistory";
const url = (t: PlayerTrack) => `/api/audio/${t.scope}/${encodeURIComponent(t.id)}`;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Elements Space belongs to: controls it activates, and open dialogs. */
const SPACE_OWNERS = `${CONTROLS},[role=dialog],[role=alertdialog]`;

type Player = {
  state: PlayerState;
  playing: boolean;
  loading: boolean;
  error: string | null;
  audio: HTMLAudioElement | null;
  isCurrent: (t: { id: string }) => boolean;
  play: (t: PlayerTrack) => void;
  toggle: () => void;
  seekBy: (s: number) => void;
  jump: (at: number) => void;
  next: () => void;
  enqueue: (t: PlayerTrack) => void;
  playNext: (t: PlayerTrack) => void;
  remove: (t: PlayerTrack) => void;
  move: (t: PlayerTrack, by: 1 | -1) => void;
  open: (t: PlayerTrack) => void;
  setOpener: (scope: PlayerTrack["scope"], fn: ((id: string) => void) | null) => void;
  dismiss: () => void;
};

const Ctx = createContext<Player | null>(null);

export function usePlayer() {
  const p = useContext(Ctx);
  if (!p) throw new Error("usePlayer needs a PlayerProvider");
  return p;
}

/** Lets a mounted page open its own sheet for a track of `scope` when the player bar's title is clicked. */
export function useOpener(scope: PlayerTrack["scope"], fn: (id: string) => void) {
  const { setOpener } = usePlayer();
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    setOpener(scope, (id) => ref.current(id));
    return () => setOpener(scope, null);
  }, [scope, setOpener]);
}

const loadHistory = (s: PlayerState): PlayerState => {
  if (typeof window === "undefined") return s;
  try {
    const h = JSON.parse(localStorage.getItem(HISTORY) ?? "[]");
    return Array.isArray(h) ? { ...s, history: h.slice(0, HISTORY_MAX) } : s;
  } catch {
    return s;
  }
};

/** One <audio> for the whole app, so playback survives tab navigation. Library tracks open in a sheet of their own;
 * inbox tracks in the Inbox's drawer (through its opener, or /inbox?track=<id>). */
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(playerReducer, emptyPlayer, loadHistory);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<PlayerTrack | null>(null);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const openers = useRef<Partial<Record<PlayerTrack["scope"], (id: string) => void>>>({});
  const router = useRouter();
  const sheetPage = useJson<LibraryPage>(sheet ? `/api/library?id=${encodeURIComponent(sheet.id)}&limit=1` : null);

  useEffect(() => {
    localStorage.setItem(HISTORY, JSON.stringify(state.history));
  }, [state.history]);

  const setOpener = useCallback((scope: PlayerTrack["scope"], fn: ((id: string) => void) | null) => {
    if (fn) openers.current[scope] = fn;
    else delete openers.current[scope];
  }, []);
  const open = useCallback((t: PlayerTrack) => {
    if (t.scope === "library") return setSheet(t);
    const fn = openers.current[t.scope];
    if (fn) fn(t.id);
    else router.push(`/inbox?track=${encodeURIComponent(t.id)}`);
  }, [router]);
  const a = () => audio; // the element is mutable DOM, not state; the getter keeps react-hooks/immutability quiet
  const isCurrent = (t: { id: string }) => state.current?.id === t.id;
  const load = (t: PlayerTrack) => {
    const el = a();
    if (!el) return;
    el.src = url(t);
    el.play().catch(() => {});
  };
  const seekTo = (s: number) => {
    const el = a();
    if (el && Number.isFinite(el.duration)) el.currentTime = Math.min(el.duration, Math.max(0, s));
  };
  const player: Player = {
    state, playing, loading, error, audio, isCurrent,
    play: (t) => {
      setError(null);
      const el = a();
      // the same track resumes; after an error it loads again (a retry)
      if (state.current && state.current.id === t.id && state.current.scope === t.scope && !el?.error) el?.play().catch(() => {});
      else load(t);
      dispatch({ type: "play", track: t });
    },
    toggle: () => {
      const el = a();
      if (!el || !state.current) return;
      if (el.paused) el.play().catch(() => {});
      else el.pause();
    },
    seekBy: (s) => seekTo((a()?.currentTime ?? 0) + s),
    jump: (at) => seekTo((a()?.duration ?? 0) * at),
    next: () => {
      if (!state.queue.length) return;
      load(state.queue[0]);
      dispatch({ type: "next" });
    },
    enqueue: (track) => dispatch({ type: "enqueue", track }),
    playNext: (track) => dispatch({ type: "playNext", track }),
    remove: (track) => dispatch({ type: "remove", track }),
    move: (track, by) => dispatch({ type: "move", track, by }),
    open,
    setOpener,
    dismiss: () => setError(null),
  };

  // Space plays or pauses once a track is loaded, but not in a field, on a control (Space activates it) or in a dialog;
  // pages that handle it first (another track) call preventDefault.
  const toggleRef = useRef({ toggle: player.toggle, loaded: false });
  useEffect(() => {
    toggleRef.current = { toggle: player.toggle, loaded: !!state.current };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.defaultPrevented || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || !toggleRef.current.loaded) return;
      if ((e.target as HTMLElement | null)?.closest?.(SPACE_OWNERS)) return;
      e.preventDefault();
      toggleRef.current.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const page = sheetPage.data;
  const sync = page?.rekordbox;
  return (
    <Ctx.Provider value={player}>
      {children}
      <audio
        ref={setAudio}
        preload="auto"
        className="hidden"
        onLoadStart={() => { setError(null); setLoading(true); }}
        onCanPlay={() => setLoading(false)}
        onWaiting={() => setLoading(true)}
        onPlaying={() => { setPlaying(true); setLoading(false); }}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); player.next(); }}
        onError={(e) => {
          const code = e.currentTarget.error?.code;
          if (!code || code === 1 || !state.current) return; // aborted by loading another track
          const t = state.current, src = e.currentTarget.src;
          setPlaying(false);
          setLoading(false);
          dispatch({ type: "failed", track: t });
          fetch(src, { method: "HEAD" }).then((r) => r.status, () => undefined).then((status) => {
            if (a()?.src === src) setError(playError(code, status));
          });
        }}
      />
      <LibraryTrackSheet
        track={sheet && page?.tracks[0]?.id === sheet.id ? page.tracks[0] : null}
        open={!!sheet}
        onOpenChange={(o) => !o && setSheet(null)}
        tags={sync?.tags ?? null}
        tagSets={sync?.tagSets ?? DEFAULT_TAG_SETS}
        families={sync?.families ?? {}}
        onPending={() => sheetPage.reload()}
        onOpen={(r) => r.scope !== "vinyl" && open({ id: r.id, scope: r.scope, artist: r.artist, title: r.title })}
        compass={page?.compass ?? null}
      />
    </Ctx.Provider>
  );
}

/** Play/pause for one track (loads it into the shared player first), and adding it to the queue. */
export function PlayControls({ track, children }: { track: PlayerTrack; children?: React.ReactNode }) {
  const p = usePlayer();
  const on = p.isCurrent(track) && p.playing;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button size="sm" variant="secondary" className="max-sm:h-10" onClick={() => (p.isCurrent(track) ? p.toggle() : p.play(track))}>
        {on ? <Pause /> : <Play />} {on ? "Pause" : "Play"}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => p.playNext(track)}>Play next</Button>
      <Button size="sm" variant="ghost" onClick={() => p.enqueue(track)}>Add to queue</Button>
      {children}
    </div>
  );
}

function useTime(el: HTMLAudioElement | null) {
  const [time, setTime] = useState({ at: 0, dur: 0 });
  useEffect(() => {
    if (!el) return;
    const update = () => setTime({ at: el.currentTime, dur: Number.isFinite(el.duration) ? el.duration : 0 });
    const events = ["timeupdate", "durationchange", "loadedmetadata", "emptied", "seeked"];
    events.forEach((ev) => el.addEventListener(ev, update));
    return () => events.forEach((ev) => el.removeEventListener(ev, update));
  }, [el]);
  return time;
}

/** The track's spectrogram (plot area only) as the seek bar; click or drag to seek, arrows ±5 s. */
function SeekBar({ track, at, dur }: { track: PlayerTrack; at: number; dur: number }) {
  const p = usePlayer();
  const [img, setImg] = useState<{ w: number } | null | "none">(null);
  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dur) p.jump(seekFraction(e.clientX, e.currentTarget.getBoundingClientRect()));
  };
  const pos = dur ? at / dur : 0;
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(dur)}
      aria-valuenow={Math.round(at)}
      aria-valuetext={`${fmt(at)} of ${fmt(dur)}`}
      className="relative h-9 min-w-0 flex-1 cursor-pointer touch-none overflow-hidden rounded-md border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && seek(e)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation(); // not Tag-studio's previous/next track
        p.seekBy(e.key === "ArrowLeft" ? -5 : 5);
      }}
    >
      {img !== "none" && (
        // eslint-disable-next-line @next/next/no-img-element -- local API image, no optimisation wanted
        <img
          src={`/api/spectrogram/${track.scope}/${encodeURIComponent(track.id)}`}
          alt=""
          draggable={false}
          className={cn("pointer-events-none absolute max-w-none", !img && "invisible")}
          style={img ? plotCrop(img.w) : undefined}
          onLoad={(e) => setImg({ w: e.currentTarget.naturalWidth })}
          onError={() => setImg("none")}
        />
      )}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-background/45" style={{ left: `${pos * 100}%` }} />
      {dur > 0 && <div aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-primary" style={{ left: `${pos * 100}%` }} />}
    </div>
  );
}

function Row({ t, children, onPlay }: { t: PlayerTrack; children?: React.ReactNode; onPlay: () => void }) {
  return (
    <li className="flex items-center gap-1 py-0.5 text-sm">
      <Button variant="ghost" size="icon-sm" aria-label={`Play ${trackName(t)}`} onClick={onPlay}>
        <Play />
      </Button>
      <span className="min-w-0 flex-1 truncate">{trackName(t)}</span>
      {children}
    </li>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-4 text-center text-sm text-muted-foreground">{children}</p>;

function Recommended({ track }: { track: PlayerTrack }) {
  const p = usePlayer();
  const [mode, setMode] = useState<"sound" | "mix">("sound");
  const r = useRoute<{ results: SimilarResult[] }>(`/api/sound/similar?id=${encodeURIComponent(track.id)}&mode=${mode}&k=10`);
  const rows = (r?.data?.results ?? []).filter((x): x is SimilarResult & PlayerTrack => x.scope !== "vinyl");
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Recommended" className="flex gap-1">
        {([["sound", "Sounds like"], ["mix", "Mixes with"]] as const).map(([m, label]) => (
          <Button key={m} size="xs" variant={mode === m ? "secondary" : "ghost"} aria-pressed={mode === m} onClick={() => setMode(m)}>{label}</Button>
        ))}
      </div>
      {!r ? <Empty>Loading…</Empty> : r.error || !rows.length ? <Empty>{r.error ?? "No matches."}</Empty> : (
        <ul>
          {rows.map((x) => {
            const t: PlayerTrack = { id: x.id, scope: x.scope, artist: x.artist, title: x.title };
            return (
              <Row key={`${x.scope}:${x.id}`} t={t} onPlay={() => p.play(t)}>
                <span className="max-w-40 truncate text-xs text-muted-foreground tabular-nums max-sm:hidden">{x.reason}</span>
                <Button variant="ghost" size="icon-sm" aria-label={`Add ${trackName(t)} to queue`} onClick={() => p.enqueue(t)}><ListPlus /></Button>
                <Button variant="ghost" size="xs" onClick={() => p.open(t)}>Open</Button>
              </Row>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const TABS = [["queue", "Up next"], ["history", "History"], ["recommended", "Recommended"]] as const;

function Panel({ current }: { current: PlayerTrack }) {
  const p = usePlayer();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("queue");
  const { queue, history } = p.state;
  return (
    <div className="space-y-2 border-b px-4 py-3">
      <div className="inline-flex rounded-lg bg-muted p-0.5" role="group" aria-label="Player panel">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => setTab(k)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            {label}
            {k === "queue" && queue.length > 0 && <span className="text-xs tabular-nums opacity-70">{queue.length}</span>}
          </button>
        ))}
      </div>
      <div className="max-h-[40dvh] overflow-y-auto">
        {tab === "queue" && (queue.length ? (
          <>
          <AddToPlaylist ids={queue.filter((t) => t.scope === "library").map((t) => t.id)} label="Add queue to playlist" size="xs" />
          <ul>
            {queue.map((t, i) => (
              <Row key={`${t.scope}:${t.id}`} t={t} onPlay={() => p.play(t)}>
                <Button variant="ghost" size="icon-sm" aria-label="Move up" disabled={i === 0} onClick={() => p.move(t, -1)}><ChevronUp /></Button>
                <Button variant="ghost" size="icon-sm" aria-label="Move down" disabled={i === queue.length - 1} onClick={() => p.move(t, 1)}><ChevronDown /></Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${trackName(t)} from queue`} onClick={() => p.remove(t)}><X /></Button>
              </Row>
            ))}
          </ul>
          </>
        ) : <Empty>Nothing queued. Add tracks from a track&apos;s sheet or from Recommended.</Empty>)}
        {tab === "history" && (history.length ? (
          <ul>
            {history.map((t) => (
              <Row key={`${t.scope}:${t.id}`} t={t} onPlay={() => p.play(t)}>
                <Button variant="ghost" size="icon-sm" aria-label={`Add ${trackName(t)} to queue`} onClick={() => p.enqueue(t)}><ListPlus /></Button>
              </Row>
            ))}
          </ul>
        ) : <Empty>Nothing played yet.</Empty>)}
        {tab === "recommended" && <Recommended key={`${current.scope}:${current.id}`} track={current} />}
      </div>
    </div>
  );
}

/** Fixed at the bottom (above the mobile nav) once something was played. */
export function PlayerBar() {
  const p = usePlayer();
  const { at, dur } = useTime(p.audio);
  const [expanded, setExpanded] = useState(false);
  const t = p.state.current;
  const lib = useJson<LibraryPage>(t?.scope === "library" ? `/api/library?id=${encodeURIComponent(t.id)}&limit=1` : null).data;
  const bar = useRef<HTMLDivElement>(null);
  // Sheets end above the bar (--player-h), so the bar stays visible and usable over everything.
  useEffect(() => {
    const el = bar.current, root = document.documentElement;
    if (!el) {
      root.style.removeProperty("--player-h");
      return;
    }
    const set = () => root.style.setProperty("--player-h", `${Math.max(0, window.innerHeight - el.getBoundingClientRect().top)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener("resize", set);
    return () => { ro.disconnect(); window.removeEventListener("resize", set); root.style.removeProperty("--player-h"); };
  }, [t?.id, expanded]);
  if (!t) return null;
  const info = lib?.tracks[0]?.id === t.id ? lib.tracks[0] : null;
  const meta = [info?.bpm && `${Math.round(info.bpm)} BPM`, info?.key].filter(Boolean).join(" · ");
  return (
    <div ref={bar} className="print:hidden fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-[60] border-t bg-background/95 backdrop-blur md:bottom-0 md:left-56">
      {expanded && <Panel current={t} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" className="max-sm:size-10" aria-label="Back 15 seconds" onClick={() => p.seekBy(-15)}><RotateCcw /></Button>
          <Button size="icon" className="rounded-full max-sm:size-10" aria-label={p.playing ? "Pause" : "Play"} onClick={p.toggle}>
            {p.playing ? <Pause /> : <Play />}
          </Button>
          <Button variant="ghost" size="icon-sm" className="max-sm:size-10" aria-label="Forward 15 seconds" onClick={() => p.seekBy(15)}><RotateCw /></Button>
          {p.state.queue.length > 0 && (
            <Button variant="ghost" size="icon-sm" aria-label="Next in queue" onClick={p.next}><SkipForward /></Button>
          )}
        </div>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left md:w-64 md:flex-none" title="Open track" onClick={() => p.open(t)}>
          <Cover scope={t.scope} id={t.id} size={40} fallback={info && <TrackFingerprint tags={effectiveTags(info.myTags ?? [], info.pending)} bpm={info.bpm} compass={lib?.compass} size={28} />} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{t.title || t.file || "Untitled"}</span>
            <span className="block truncate text-xs text-muted-foreground tabular-nums">
              {[t.artist, meta].filter(Boolean).join(" · ") || " "}
            </span>
          </span>
        </button>
        {p.error ? (
          <div className="flex min-w-0 flex-1 items-center gap-1 max-md:order-first max-md:basis-full">
            <p role="alert" className="min-w-0 flex-1 text-sm text-broken">{p.error}</p>
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={p.dismiss}><X /></Button>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2 max-md:order-first max-md:basis-full">
            <SeekBar key={`${t.scope}:${t.id}`} track={t} at={at} dur={dur} />
            <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              {p.loading && !dur ? "Loading…" : `${fmt(at)} / ${fmt(dur)}`}
            </span>
          </div>
        )}
        <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <ListMusic />
          <span className="tabular-nums">{p.state.queue.length || ""}</span>
          {expanded ? <ChevronDown /> : <ChevronUp />}
        </Button>
      </div>
    </div>
  );
}
