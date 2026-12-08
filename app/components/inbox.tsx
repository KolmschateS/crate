"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronRight, ExternalLink, MoreHorizontal, Radar, Search, ShieldAlert, SkipForward, Star } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TrackMenu } from "@/components/track-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Section, TrackSheet, VerdictDot, trackName } from "@/components/track-sheet";
import { ImportSheet } from "@/components/import-sheet";
import { useJobs } from "@/components/jobs";
import { useOpener, usePlayer } from "@/components/player";
import { SuggestionChips, useRoute } from "@/components/similar";
import { TagChips } from "@/components/tag-editor";
import { CONTROLS, isTyping, send, useJson } from "@/lib/client";
import { plural, safeUrl } from "@/lib/utils";
import {
  ANSWER_LABEL, FILTERS, STATUS_LABEL, applyPrompt, approvedPairs, byOrder, downloadedDay, isAnswered, isApproved, isDone, isDuplicate, isUnmatched, isWaiting, needsLookup, needsReview, nextId,
  releaseInfo,
  type Filter,
} from "@/lib/inbox";
import type { Settings } from "@/lib/server/config";
import { Cover } from "@/components/cover";
import { rivals, toggleIn, vocabulary, withTag } from "@/lib/rekordbox";
import type { CrateState, InboxTrack, LibraryPage, Question, RekordboxWriteStatus, TagSuggestion } from "@/lib/types";
import { cn } from "@/lib/utils";

type Bulk = "approve" | "quarantine" | "skip";
const BULK_DONE: Record<Bulk, string> = { approve: "Approved", quarantine: "Marked for quarantine", skip: "Skipped" };

async function post<T = object>(body: object) {
  const r = await send<T & { error?: string }>("/api/answer", body);
  if (!r.ok) toast.error("Could not save your answer", { description: r.data.error });
  return r.ok ? r.data : null;
}

const Chip = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("inline-flex h-5 max-w-full items-center truncate rounded-full bg-muted px-2 text-xs text-foreground", className)}>{children}</span>
);

function StatusCell({ t }: { t: InboxTrack }) {
  const label = t.error ? "Apply failed" : t.status && STATUS_LABEL[t.status] ? STATUS_LABEL[t.status] : t.answer ? ANSWER_LABEL[t.answer] ?? t.answer : null;
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      {label && <span className={cn("shrink-0", t.error && "text-broken")}>{label}</span>}
      {t.chosenGenre && <Chip>{t.chosenGenre}</Chip>}
      {isWaiting(t) && <Chip className="text-muted-foreground">Waiting for Rekordbox import</Chip>}
    </span>
  );
}

function Quality({ t }: { t: InboxTrack }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <VerdictDot verdict={t.verdict} />
      {t.cutoffKhz != null ? `${t.cutoffKhz} kHz` : "–"}
    </span>
  );
}

function QuestionCard({ q, about, onSaved }: { q: Question; about?: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(q.note ?? "");
  const [busy, setBusy] = useState(false);
  const options = Array.isArray(q.options) ? q.options : [];
  const pick = async (o: string) => {
    setBusy(true);
    if (await post({ kind: "question", id: q.id, answer: o, ...(note.trim() ? { note: note.trim() } : {}) })) setOpen(false);
    setBusy(false);
    onSaved();
  };
  if (isAnswered(q) && !open) {
    return (
      <div className="flex items-center justify-between gap-4 rounded-lg bg-muted/40 px-3 py-2.5">
        <p className="min-w-0 text-sm">
          <span className="text-muted-foreground">{q.title}</span> <span>{q.answer}</span>
        </p>
        <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>Change</Button>
      </div>
    );
  }
  return (
    <div className="space-y-2.5 rounded-lg bg-muted/40 p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{q.title}</p>
        {about && <p className="truncate text-xs text-muted-foreground">{about}</p>}
        {q.body && <p className="mt-1 line-clamp-3 text-xs whitespace-pre-wrap text-muted-foreground">{q.body}</p>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o, i) => (
          <Button key={o} size="xs" variant="outline" disabled={busy} aria-pressed={q.answer === o} onClick={() => pick(o)}>
            {o}
            {i === 0 && <span className="font-normal text-muted-foreground">suggested</span>}
          </Button>
        ))}
      </div>
      <Label htmlFor={`qn-${q.id}`} className="sr-only">Note for Claude</Label>
      <Input id={`qn-${q.id}`} className="h-7 text-xs" placeholder="Optional note for Claude" value={note} onChange={(e) => setNote(e.target.value)} />
    </div>
  );
}

function Questions({ questions, tracks, onSaved }: { questions: Question[]; tracks: InboxTrack[]; onSaved: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [showAnswered, setShowAnswered] = useState(false);
  const open = questions.filter((q) => !isAnswered(q));
  const answered = questions.length - open.length;
  const shown = showAnswered ? questions : open;
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
          className="inline-flex items-center gap-1.5 text-sm font-medium hover:text-foreground"
        >
          <ChevronRight className={cn("size-4 text-muted-foreground transition-transform", expanded && "rotate-90")} />
          {open.length ? plural(open.length, "question") + " open" : "No open questions"}
        </button>
        {expanded && answered > 0 && (
          <button type="button" className="text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={() => setShowAnswered((s) => !s)}>
            {showAnswered ? "hide answered" : `show answered (${answered})`}
          </button>
        )}
      </div>
      {expanded && shown.length > 0 && (
        <div className="grid items-start gap-2 lg:grid-cols-2">
          {shown.map((x) => {
            const t = x.trackId ? tracks.find((t) => t.id === x.trackId) : undefined;
            return <QuestionCard key={x.id} q={x} about={t ? trackName(t) : undefined} onSaved={onSaved} />;
          })}
        </div>
      )}
    </section>
  );
}

function ReleaseBlock({ t }: { t: InboxTrack }) {
  const r = releaseInfo(t);
  if (r.kind === "none") return <p className="text-sm text-muted-foreground">No release info yet.</p>;
  if (r.kind === "research") {
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">From research{r.confidence ? ` · ${r.confidence}` : ""}</p>
        <p className="text-sm">{[r.label, r.year].filter((x) => x !== undefined && x !== "").join(" · ") || "–"}</p>
        {r.sources.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {r.sources.map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                {s.label || new URL(s.url).hostname}
                <ExternalLink className="size-3" />
              </a>
            ))}
          </div>
        )}
      </div>
    );
  }
  const d = r.discogs;
  const styles = Array.isArray(d.styles) ? d.styles : [];
  const possible = r.kind === "possible";
  return (
    <div className={cn("space-y-2", possible && "text-muted-foreground")}>
      {possible && <p className="text-xs">Possible match · Not confirmed — not used for tags</p>}
      {safeUrl(d.url) ? (
        <a href={d.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline">
          {d.title || "Release on Discogs"}
          <ExternalLink className="size-3.5 text-muted-foreground" />
        </a>
      ) : (
        <p className="text-sm font-medium">{d.title}</p>
      )}
      <p className="text-sm text-muted-foreground">{[d.label, d.catno, d.year].filter((x) => x !== undefined && x !== "" && x !== null).join(" · ") || "–"}</p>
      {!possible && styles.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {styles.map((s) => <Chip key={s} className="text-muted-foreground">{s}</Chip>)}
        </div>
      )}
    </div>
  );
}

/** The DJ's My Tags and rating for an inbox track, carried into Rekordbox once it imported the applied file. */
function InboxIntake({ t, lib, onSaved }: { t: InboxTrack; lib?: LibraryPage | null; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const myTags = t.intake?.myTags ?? [];
  const rating = t.intake?.rating ?? 0;
  const carried = !!t.intake?.carried;
  const sets = lib?.tagSets ?? {};
  const suggest = useRoute<{ suggestions: TagSuggestion[] }>(`/api/sound/suggest?id=${encodeURIComponent(t.id)}`);
  const save = async (next: { myTags: string[]; rating: number }) => {
    setBusy(true);
    await post({ kind: "intake", id: t.id, ...next });
    setBusy(false);
    onSaved();
  };
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Rating" className="flex items-center">
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            variant="ghost"
            size="icon-sm"
            disabled={busy || carried}
            aria-label={`${n} star${n === 1 ? "" : "s"}`}
            aria-pressed={n === rating}
            onClick={() => save({ myTags, rating: n === rating ? 0 : n })}
          >
            <Star className={cn(n <= rating ? "fill-foreground text-foreground" : "text-muted-foreground/40")} />
          </Button>
        ))}
      </div>
      <TagChips
        vocab={vocabulary(lib?.rekordbox?.tags ?? {}, sets)}
        sets={sets}
        on={myTags}
        families={lib?.families ?? {}}
        disabled={busy || carried}
        onToggle={(n, r) => save({ myTags: toggleIn(myTags, n, r), rating })}
      />
      <SuggestionChips
        suggestions={suggest?.data?.suggestions ?? []}
        on={myTags}
        disabled={busy || carried}
        onAdd={(n) => save({ myTags: withTag(myTags, n, rivals(sets, n)), rating })}
      />
      {carried && <p className="text-xs text-muted-foreground">Carried to Rekordbox · edit them there</p>}
    </div>
  );
}

const COMPARE: [string, (t: InboxTrack) => React.ReactNode][] = [
  ["Format", (t) => t.format || "–"],
  ["Cutoff", (t) => (t.cutoffKhz != null ? `${t.cutoffKhz} kHz` : "–")],
  ["Size", (t) => (t.size ? `${(t.size / 1e6).toFixed(1)} MB` : "–")],
  ["File", (t) => [t.sourceName, t.file].filter(Boolean).join(" / ") || "–"],
];

/** A duplicate next to the inbox track it repeats; keeping one skips the other. */
function DuplicatePair({ t, twin, onDrop }: { t: InboxTrack; twin: InboxTrack; onDrop: (drop: InboxTrack) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {[twin, t].map((x) => (
        <div key={x.id} className="min-w-0 space-y-2 rounded-lg bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">{x === t ? "This copy" : "Other copy"}</p>
          <dl className="space-y-1 text-sm tabular-nums">
            {COMPARE.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="break-all">{value(x)}</dd>
              </div>
            ))}
          </dl>
          <Button size="xs" variant="outline" disabled={isDone(x === t ? twin : t)} onClick={() => onDrop(x === t ? twin : t)}>Keep this one</Button>
        </div>
      ))}
    </div>
  );
}

function InboxDetail({ t, twin, lib, onAnswer, onDrop, onSaved }: {
  t: InboxTrack; twin?: InboxTrack; lib?: LibraryPage | null; onAnswer: (a: Bulk) => void; onDrop: (drop: InboxTrack) => void; onSaved: () => void;
}) {
  const done = isDone(t);
  return (
    <>
      {t.duplicate_of && (
        <Section title="Duplicate">
          {twin ? <DuplicatePair t={t} twin={twin} onDrop={onDrop} /> : <p className="text-sm text-muted-foreground">Possible duplicate of {t.duplicate_of}</p>}
        </Section>
      )}
      <Section title="Release">
        <ReleaseBlock t={t} />
        {t.error && <p className="text-sm text-broken">Apply failed: {t.error}</p>}
      </Section>
      <Section title="Tags">
        <InboxIntake t={t} lib={lib} onSaved={onSaved} />
      </Section>
      <div className="sticky bottom-0 -mx-5 space-y-2 border-t bg-popover px-5 py-4">
        <div className="flex flex-wrap gap-2">
          <Button disabled={done} aria-pressed={t.answer === "approve"} onClick={() => onAnswer("approve")}>
            <Check /> Approve <kbd className="ml-1 text-[13px] opacity-60 max-md:hidden">A</kbd>
          </Button>
          <Button variant="secondary" disabled={done} aria-pressed={t.answer === "quarantine"} onClick={() => onAnswer("quarantine")}>
            <ShieldAlert /> Quarantine <kbd className="ml-1 text-[13px] opacity-60 max-md:hidden">Q</kbd>
          </Button>
          <Button variant="ghost" disabled={done} aria-pressed={t.answer === "skip"} onClick={() => onAnswer("skip")}>
            <SkipForward /> Skip <kbd className="ml-1 text-[13px] opacity-60 max-md:hidden">S</kbd>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          <StatusLine t={t} />
          <span className="max-md:hidden"> · j/k next/previous · space play/pause</span>
        </p>
      </div>
    </>
  );
}

const StatusLine = ({ t }: { t: InboxTrack }) =>
  t.error ? "Apply failed" : t.status && STATUS_LABEL[t.status] ? STATUS_LABEL[t.status] : t.answer ? ANSWER_LABEL[t.answer] ?? t.answer : "Waiting for your decision";

export function InboxView() {
  const { jobs, start, finished } = useJobs();
  const { data, reload } = useJson<CrateState>("/api/state", 3000, [finished]);
  const lib = useJson<LibraryPage>("/api/library?limit=0", 0, [finished]).data;
  const settings = useJson<Settings>("/api/settings").data;
  const toImport = useJson<RekordboxWriteStatus>("/api/rekordbox/status", 0, [finished]).data?.importPlaylist.count ?? 0;
  const libraryDir = settings?.library;
  const [confirmApply, setConfirmApply] = useState(false);
  const [importing, setImporting] = useState(false);
  const [filter, setFilterState] = useState<Filter>("review");
  const [q, setQ] = useState("");
  const [selected, setCurrent] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busyBulk, setBusyBulk] = useState(false);
  const player = usePlayer();
  const show = (id: string) => {
    setCurrent(id);
    setOpen(true);
  };
  useOpener("inbox", show);
  // The player bar or a Similar title opens an inbox track from another tab with /inbox?track=<id>.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("track");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the URL once on mount
    if (id) show(id);
  }, []);

  const tracks = useMemo(() => byOrder(data?.tracks) as InboxTrack[], [data]);
  const questions = useMemo(() => byOrder(data?.questions) as Question[], [data]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rank: Record<string, number> = { suspect: 0, broken: 1, ok: 2 };
    return tracks
      .filter(FILTERS[filter].test)
      .filter((t) => !needle || [t.artist, t.title, t.file, t.sourceName, t.chosenGenre].some((x) => String(x ?? "").toLowerCase().includes(needle)))
      .sort((a, b) => (rank[a.verdict ?? "broken"] ?? 1) - (rank[b.verdict ?? "broken"] ?? 1));
  }, [tracks, filter, q]);
  const current = tracks.find((t) => t.id === selected) ?? null;
  const approved = tracks.filter(isApproved).length;
  const deleteBytes = settings?.deleteOriginals === false ? undefined : tracks.filter(isApproved).reduce((n, t) => n + (t.size ?? 0), 0);
  const toLookUp = tracks.filter(needsLookup).length;
  const unmatched = tracks.filter(isUnmatched).length;
  const suspects = tracks.filter((t) => t.verdict === "suspect" && needsReview(t));
  const dupes = tracks.filter(isDuplicate);
  const pairs = approvedPairs(tracks).length;
  const toQuarantine = tracks.filter((t) => t.answer === "quarantine" && !isDone(t)).length;
  const visiblePicked = list.filter((t) => picked.has(t.id));
  const pickedIds = visiblePicked.map((t) => t.id);
  const reviewCount = tracks.filter(needsReview).length;

  const setFilter = (f: Filter) => {
    setFilterState(f);
    setPicked(new Set());
  };
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const allPicked = list.length > 0 && visiblePicked.length === list.length;

  /** Answers `t`, then moves to the next track of the list. */
  const respond = async (t: InboxTrack, a: Bulk) => {
    if (isDone(t)) return;
    const ok = await post({ kind: "track", id: t.id, answer: a });
    reload();
    if (!ok) return;
    toast.success(`${BULK_DONE[a]}: ${trackName(t)}`);
    const next = current && nextId(list, current.id);
    if (!next) return;
    setCurrent(next);
    document.getElementById(`row-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const revealImport = async () => {
    const r = await send<{ error?: string }>("/api/rekordbox/reveal-import", {});
    if (r.ok) toast.success("In Rekordbox: File › Import › Import Playlist, pick this file");
    else toast.error("Could not show the import playlist", { description: r.data.error });
  };
  const bulk = async (ids: string[], a: Bulk) => {
    if (!ids.length) return;
    setBusyBulk(true);
    const r = await post<{ count?: number }>({ kind: "bulk", ids, answer: a });
    setBusyBulk(false);
    if (r) {
      toast.success(`${BULK_DONE[a]}: ${plural(r.count ?? ids.length, "track")}`);
      setPicked(new Set());
    }
    reload();
  };

  // Keyboard: j/k move, a/q/s answer, space plays or pauses the open track; nothing while another dialog (Apply) is open.
  const keys = useRef({ list, current, open, respond, player });
  useEffect(() => {
    keys.current = { list, current, open, respond, player };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const { list, current, respond, open, player } = keys.current;
      if (document.querySelectorAll("[role=dialog],[role=alertdialog]").length > (open ? 1 : 0)) return;
      const i = current ? list.findIndex((t) => t.id === current.id) : -1;
      if (e.key === "j" || e.key === "k") {
        const next = list[Math.min(list.length - 1, Math.max(0, i + (e.key === "j" ? 1 : -1)))];
        if (next) {
          setCurrent(next.id);
          document.getElementById(`row-${next.id}`)?.scrollIntoView({ block: "nearest" });
        }
      } else if (current && e.key === "a") respond(current, "approve");
      else if (current && e.key === "q") respond(current, "quarantine");
      else if (current && e.key === "s") respond(current, "skip");
      else if (e.key === " " && open && current && !(e.target as HTMLElement).closest?.(CONTROLS)) {
        e.preventDefault(); // in the drawer (a dialog) the player's own Space handler stays out
        if (player.isCurrent(current)) player.toggle();
        else player.play({ id: current.id, scope: "inbox", artist: current.artist, title: current.title, file: current.file });
      } else if (e.key === "Enter" && current) setOpen(true);
      else return;
    };
    document.addEventListener("keydown", onKey); // before the player's window listener
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const busy = (t: "scan" | "apply" | "research" | "lookup" | "index") => jobs[t]?.status === "running";
  // Counted here so it matches the tabs; Claude's research summary (written once) stays in the tooltip.
  const summary = data ? `${plural(reviewCount, "track")} to review${dupes.length ? ` · ${plural(dupes.length, "duplicate")}` : ""}` : "";

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-6 md:px-10 md:py-10">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{data?.meta.title || "Inbox"}</h1>
          <p className="truncate text-sm text-muted-foreground" title={data?.meta.summary || summary}>{summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={busy("lookup")} onClick={() => start("lookup")}>
            Look up on Discogs
            {toLookUp > 0 && <span className="text-xs text-muted-foreground tabular-nums">{toLookUp}</span>}
          </Button>
          <Button variant="secondary" disabled={!approved || busy("apply")} onClick={() => setConfirmApply(true)}>
            Apply <span className="text-xs text-muted-foreground tabular-nums">{approved}</span>
          </Button>
          {toImport > 0 && (
            <Button variant="secondary" onClick={revealImport}>
              Import into Rekordbox ({toImport})
            </Button>
          )}
          <Button variant="secondary" onClick={() => setImporting(true)}>Import</Button>
          <Button disabled={busy("scan")} onClick={() => start("scan")}>Scan</Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More actions" />}>
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-56">
              {unmatched > 0 && (
                <DropdownMenuItem disabled={busy("research")} onClick={() => start("research")}>
                  Ask Claude about {unmatched} unmatched
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={busy("index")} onClick={() => start("index")}>Reindex library</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {questions.length > 0 && <Questions questions={questions} tracks={tracks} onSaved={reload} />}

      {data && tracks.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
          <Radar className="size-8 text-muted-foreground" />
          <div>
            <p className="font-medium">Your inbox is empty</p>
            <p className="text-sm text-muted-foreground">Scan your download folders to check new tracks.</p>
          </div>
        </div>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="-mx-4 max-w-[100vw] overflow-x-auto px-4 md:mx-0 md:px-0">
              <div className="inline-flex rounded-lg bg-muted p-0.5" role="group" aria-label="Filter tracks">
                {(Object.keys(FILTERS) as Filter[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={filter === k}
                    onClick={() => setFilter(k)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
                  >
                    {FILTERS[k].label}
                    <span className="text-xs tabular-nums opacity-70">{tracks.filter(FILTERS[k].test).length}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="relative ml-auto w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="Search tracks" placeholder="Search" className="border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>

          {filter === "duplicates" && pairs > 0 && (
            <p role="status" className="text-sm text-suspect">{plural(pairs, "duplicate pair")} both approved — keep one?</p>
          )}

          {(suspects.length > 0 || dupes.length > 0) && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {suspects.length > 0 && (
                <Button variant="link" className="h-auto p-0 text-muted-foreground hover:text-foreground" disabled={busyBulk} onClick={() => bulk(suspects.map((t) => t.id), "quarantine")}>
                  {suspects.length === 1 ? "Quarantine the suspect track" : `Quarantine all ${suspects.length} suspect`}
                </Button>
              )}
              {dupes.length > 0 && (
                <Button variant="link" className="h-auto p-0 text-muted-foreground hover:text-foreground" disabled={busyBulk} onClick={() => bulk(dupes.map((t) => t.id), "skip")}>
                  {dupes.length === 1 ? "Skip the duplicate" : `Skip all ${dupes.length} duplicates`}
                </Button>
              )}
            </div>
          )}

          <Table className="table-fixed">
            <TableHeader>
              <TableRow className="border-border/60 hover:bg-transparent">
                <TableHead className="w-9 pr-0 pl-1">
                  <input
                    type="checkbox"
                    aria-label="Select all visible tracks"
                    className="size-4 accent-primary align-middle"
                    checked={allPicked}
                    ref={(el) => { if (el) el.indeterminate = visiblePicked.length > 0 && !allPicked; }}
                    onChange={() => setPicked(allPicked ? new Set() : new Set(list.map((t) => t.id)))}
                  />
                </TableHead>
                <TableHead className="text-xs font-normal text-muted-foreground">Track</TableHead>
                <TableHead className="w-28 text-xs font-normal text-muted-foreground max-sm:hidden">Quality</TableHead>
                <TableHead className="w-44 pr-1 text-xs font-normal text-muted-foreground max-sm:hidden">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((t) => {
                const sub = [t.sourceName, t.format, downloadedDay(t)].filter(Boolean).join(" · ");
                const menuRows = picked.has(t.id) ? visiblePicked : [t];
                const answer = (a: Bulk) => (menuRows.length === 1 ? respond(t, a) : bulk(menuRows.map((x) => x.id), a));
                return (
                  <TrackMenu key={t.id} tracks={menuRows.map((x) => ({ ...x, tags: x.intake?.myTags ?? [] }))} scope="inbox" families={lib?.families ?? {}}
                    play={["play", "enqueue"]} keycaps={false} label={trackName(t)} onOpen={() => { if (!picked.has(t.id)) setCurrent(t.id); }}
                    extra={menuRows.length === 1 && isDone(t) ? [] : [
                      { label: "Approve", onClick: () => answer("approve") },
                      { label: "Quarantine", onClick: () => answer("quarantine") },
                      { label: "Skip", onClick: () => answer("skip") },
                    ]}>
                    {(button) => <TableRow
                      id={`row-${t.id}`}
                      data-state={t.id === selected || picked.has(t.id) ? "selected" : undefined}
                      className={cn("group/row cursor-pointer border-border/40", isDone(t) && "opacity-55")}
                      onClick={() => { setCurrent(t.id); setOpen(true); }}
                    >
                      <TableCell className="py-3 pr-0 pl-1 align-top sm:align-middle" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${trackName(t)}`}
                          className="size-4 accent-primary align-middle"
                          checked={picked.has(t.id)}
                          onChange={() => togglePick(t.id)}
                        />
                      </TableCell>
                      <TableCell className="py-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <Cover scope="inbox" id={t.id} size={32} />
                          <div className="min-w-0">
                            <div className="truncate font-medium">{trackName(t)}</div>
                            <div className="truncate text-xs text-muted-foreground">{sub || t.file}</div>
                          </div>
                          <span className="ml-auto">{button}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-3 sm:hidden">
                          <Quality t={t} />
                          <StatusCell t={t} />
                        </div>
                      </TableCell>
                      <TableCell className="py-3 max-sm:hidden"><Quality t={t} /></TableCell>
                      <TableCell className="py-3 pr-1 max-sm:hidden"><StatusCell t={t} /></TableCell>
                    </TableRow>}
                  </TrackMenu>
                );
              })}
              {list.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={4} className="py-16 text-center text-muted-foreground">Nothing here.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          {visiblePicked.length > 0 && (
            <div
              role="toolbar"
              aria-label="Selected tracks"
              className="sticky bottom-4 z-20 mx-auto flex w-fit max-w-full items-center gap-0.5 rounded-xl border bg-popover p-1.5 pl-3 shadow-lg max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
            >
              <span className="mr-2 text-sm whitespace-nowrap tabular-nums">{visiblePicked.length} selected</span>
              <Button size="sm" disabled={busyBulk} onClick={() => bulk(pickedIds, "approve")}>Approve</Button>
              <Button size="sm" variant="ghost" disabled={busyBulk} onClick={() => bulk(pickedIds, "quarantine")}>Quarantine</Button>
              <Button size="sm" variant="ghost" disabled={busyBulk} onClick={() => bulk(pickedIds, "skip")}>Skip</Button>
              <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setPicked(new Set())}>Clear</Button>
            </div>
          )}
        </section>
      )}

      <AlertDialog open={confirmApply} onOpenChange={setConfirmApply}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apply your decisions?</AlertDialogTitle>
            <AlertDialogDescription>{applyPrompt(approved, toQuarantine, libraryDir ?? "the DJ folder", pairs, deleteBytes)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmApply(false); start("apply"); }}>Move files</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ImportSheet open={importing} onOpenChange={setImporting} />

      <TrackSheet track={current} scope="inbox" open={open} onOpenChange={setOpen}>
        {current && (
          <InboxDetail
            key={current.id} t={current} twin={tracks.find((x) => x.id === current.duplicateId)} lib={lib}
            onAnswer={(a) => respond(current, a)} onDrop={(drop) => respond(drop, "skip")} onSaved={reload}
          />
        )}
      </TrackSheet>
    </div>
  );
}
