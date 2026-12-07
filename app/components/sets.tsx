"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, GripVertical, ListMusic, Lock, LockOpen, Play, Plus, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { today } from "@/components/add-to-set";
import { Cover } from "@/components/cover";
import { Constraints, DescribeGig, buildGig } from "@/components/gig";
import { useJobs } from "@/components/jobs";
import { usePlayer } from "@/components/player";
import { useRoute } from "@/components/similar";
import { trackName } from "@/components/track-sheet";
import { plural, send, useJson } from "@/lib/client";
import { COLOR_HEX } from "@/lib/rekordbox";
import {
  SECTIONS, appendTracks, fitsStyle, flowData, hintParts, moveTrack, nudge, rankNext, setStyle, totalTime, type GigSet, type Section, type SetInfo, type SetsPage, type SetTrack,
} from "@/lib/sets";
import type { LibraryPage, RekordboxWriteStatus, SimilarResult } from "@/lib/types";
import { cn } from "@/lib/utils";

type Families = SetsPage["families"];
const fmt = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");

/** ?id=<set> opens that set; the list otherwise. */
export function SetsView() {
  const [id, setId] = useState<string | null>(null);
  const { finished } = useJobs();
  const page = useJson<SetsPage>("/api/sets", 0, [finished]); // a set export changes which sets are exported
  useEffect(() => {
    // The id lives in the URL so a set can be linked; read once on arrival.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setId(new URLSearchParams(location.search).get("id"));
  }, []);
  const open = (next: string | null) => {
    history.replaceState(null, "", next ? `/sets?id=${next}` : "/sets");
    setId(next);
    page.reload();
  };
  const set = id ? page.data?.sets[id] : undefined;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-10 md:py-10">
      {!page.data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : set ? (
        <SetEditor key={`${id}:${set.updatedAt}`} id={id!} initial={set} page={page.data} onBack={() => open(null)} onRegenerated={page.reload} />
      ) : (
        <SetList page={page.data} onOpen={open} />
      )}
    </div>
  );
}

function SetList({ page, onOpen }: { page: SetsPage; onOpen: (id: string) => void }) {
  const [name, setName] = useState("");
  const [date, setDate] = useState(today);
  const sets = Object.entries(page.sets).sort(([, a], [, b]) => b.date.localeCompare(a.date));
  const create = async () => {
    const r = await send<{ id?: string; error?: string }>("/api/sets", { name: name.trim(), date, description: "", tracks: [] }, "PUT");
    if (r.ok && r.data.id) onOpen(r.data.id);
    else toast.error("Could not create the set", { description: r.data.error });
  };
  return (
    <>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Sets</h1>
        <p className="text-sm text-muted-foreground">Build a set for a gig, then export it to Rekordbox as 02 Gigs/&lt;date&gt; &lt;name&gt;.</p>
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create(); }}>
        <Input aria-label="Set name" placeholder="New set, e.g. Paradiso" className="h-8 max-w-64" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <Input aria-label="Date" type="date" className="h-8 w-40" value={date} onChange={(e) => setDate(e.target.value)} />
        <Button type="submit" size="sm" disabled={!name.trim() || !date}><Plus /> New set</Button>
      </form>
      <DescribeGig onBuilt={onOpen} />
      {sets.length ? (
        <ul className="divide-y rounded-xl border">
          {sets.map(([id, s]) => (
            <li key={id}>
              <button type="button" onClick={() => onOpen(id)} className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-3 text-left hover:bg-muted/50">
                <span className="w-24 shrink-0 text-sm text-muted-foreground tabular-nums">{s.date}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {plural(s.tracks.length, "track")} · {totalTime(s.tracks.map((t) => page.tracks[t.id]))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-16 text-center">
          <ListMusic className="size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">No sets yet. Make one here, or use Add to set on a track.</p>
        </div>
      )}
    </>
  );
}

/** BPM (line), energy (dashed) and key clashes (red ticks) along the set. */
function FlowChart({ infos }: { infos: (SetInfo | undefined)[] }) {
  const { bpm, points } = flowData(infos);
  if (points.length < 2) return null;
  const W = 600, H = 64, x = (i: number) => (i / (points.length - 1)) * W, y = (v: number) => H - 4 - v * (H - 8);
  const line = (k: "bpm" | "energy") => points.map((p, i) => (p[k] == null ? null : `${x(i)},${y(p[k]!)}`)).filter(Boolean).join(" ");
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-16 w-full rounded-md border bg-muted/30" role="img" aria-label="BPM and energy along the set">
        {points.map((p, i) => p.keyOk === false && <line key={i} x1={x(i)} x2={x(i)} y1={0} y2={H} stroke="var(--broken)" strokeOpacity={0.5} strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
        <polyline points={line("energy")} fill="none" stroke="currentColor" strokeOpacity={0.45} strokeDasharray="4 3" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        <polyline points={line("bpm")} fill="none" stroke="var(--primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="flex flex-wrap gap-x-4 text-xs text-muted-foreground tabular-nums">
        <span><span className="text-primary">—</span> BPM {bpm[0] ? `${Math.round(bpm[0])}–${Math.round(bpm[1])}` : "unknown"}</span>
        <span>- - energy e1–e5</span>
        <span><span className="text-broken">|</span> key clash</span>
      </figcaption>
    </figure>
  );
}

function Glyph({ family, families }: { family: string | null; families: Families }) {
  const f = family ? families[family] : undefined;
  return <span title={family ?? undefined} className="w-3 shrink-0 text-center text-xs" style={{ color: f ? COLOR_HEX[f.color] : undefined }}>{f?.symbol ?? ""}</span>;
}

function Hint({ a, b }: { a?: SetInfo; b?: SetInfo }) {
  if (!a || !b) return null;
  return (
    <span className="shrink-0 tabular-nums">
      {hintParts(a, b).map((h, n) => (
        <span key={h.label} title={h.title} className={cn(h.warn && (h.label.startsWith("key") ? "text-broken" : "text-suspect"))}>
          {n > 0 && " · "}{h.label}
        </span>
      ))}
    </span>
  );
}

const putSet = (id: string, s: GigSet) =>
  send<{ error?: string }>("/api/sets", { id, name: s.name, date: s.date, description: s.description, tracks: s.tracks, ...(s.excluded ? { excluded: s.excluded } : {}) }, "PUT");

function SetEditor({ id, initial, page, onBack, onRegenerated }: { id: string; initial: GigSet; page: SetsPage; onBack: () => void; onRegenerated: () => void }) {
  const [set, setSet] = useState(initial);
  const [drag, setDrag] = useState<number | null>(null);
  const [after, setAfter] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [infos, setInfos] = useState(page.tracks);
  const p = usePlayer();
  const { jobs, start, finished } = useJobs();
  const rbs = useJson<RekordboxWriteStatus>("/api/rekordbox/status", 0, [finished]);
  const info = (tid: string) => infos[tid];
  const writing = jobs.setExport?.status === "running" || jobs.rbwrite?.status === "running";
  // Name and description save on blur; text still being typed when the editor closes is saved then.
  const latest = useRef(set);
  const draft = useRef<Partial<Pick<GigSet, "name" | "description">>>({});
  useEffect(() => {
    latest.current = set;
  }, [set]);
  useEffect(() => () => {
    if (Object.keys(draft.current).length) void putSet(id, { ...latest.current, ...draft.current });
  }, [id]);

  const save = async (next: GigSet) => {
    setSet(next);
    const r = await putSet(id, next);
    if (!r.ok) toast.error("Could not save the set", { description: r.data.error });
  };
  const field = (k: "name" | "description", v: string) => {
    delete draft.current[k];
    if (v !== set[k] && (k === "description" || v)) save({ ...set, [k]: v });
  };
  /** New tracks; `swappedOut` is remembered so Regenerate leaves it out. */
  const tracks = (next: SetTrack[], swappedOut?: string) =>
    save({ ...set, tracks: next, ...(swappedOut ? { excluded: [...new Set([...(set.excluded ?? []), swappedOut])] } : {}) });
  const loadInfos = async (ids: string[]) => {
    const r = await fetch(`/api/sets?ids=${ids.map(encodeURIComponent).join(",")}`, { cache: "no-store" });
    const more = r.ok ? ((await r.json()) as SetsPage).tracks : {};
    setInfos((i) => ({ ...more, ...i }));
  };
  const regenerate = async () => {
    setPlanning(true);
    if (await buildGig(set.constraints!, set.description, id)) onRegenerated();
    setPlanning(false);
  };
  const remove = async () => {
    if (!confirm(`Delete ${set.name}? Its Rekordbox copy goes on the next write.`)) return;
    const r = await send<{ error?: string }>("/api/sets", { id }, "DELETE");
    if (r.ok) onBack();
    else toast.error("Could not delete the set", { description: r.data.error });
  };
  const playable = (t: SetTrack) => ({ id: t.id, scope: "library" as const, artist: info(t.id)?.artist ?? undefined, title: info(t.id)?.title ?? undefined });
  const playSet = () => {
    if (!set.tracks.length) return;
    p.play(playable(set.tracks[0]));
    set.tracks.slice(1).forEach((t) => p.enqueue(playable(t)));
  };
  const all = set.tracks.map((t) => info(t.id));
  const missing = set.tracks.filter((t) => info(t.id) && !info(t.id)!.inRekordbox);
  const folder = `02 Gigs/${set.date} ${set.name}`;
  const nameOf = (tid: string) => (info(tid) ? trackName({ artist: info(tid)!.artist ?? undefined, title: info(tid)!.title ?? undefined }) : tid);

  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" size="icon-sm" aria-label="All sets" onClick={onBack}><ArrowLeft /></Button>
        <div className="min-w-0 flex-1 basis-64 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label="Set name" className="h-9 min-w-48 flex-1 text-lg font-semibold sm:max-w-80" maxLength={100} defaultValue={set.name}
              onChange={(e) => (draft.current.name = e.target.value.trim())} onBlur={(e) => field("name", e.target.value.trim())} />
            <Input aria-label="Date" type="date" className="h-9 w-40 shrink-0" defaultValue={set.date}
              onChange={(e) => e.target.value && e.target.value !== set.date && save({ ...set, date: e.target.value })} />
            {set.constraints && (
              <Button variant="secondary" size="sm" disabled={planning} onClick={regenerate} title="Plan again from the gig constraints: locked tracks stay, swapped-out tracks are left out">
                <RefreshCw className={cn(planning && "animate-spin")} /> {planning ? "Planning…" : "Regenerate"}
              </Button>
            )}
          </div>
          <Textarea aria-label="Description" placeholder="Venue, slot, mood…" className="min-h-9 text-sm break-words" maxLength={1000} defaultValue={set.description}
            onChange={(e) => (draft.current.description = e.target.value)} onBlur={(e) => field("description", e.target.value)} />
          <p className="text-sm text-muted-foreground tabular-nums">
            {plural(set.tracks.length, "track")} · {totalTime(all)}
            {missing.length > 0 && ` · ${missing.length} not in Rekordbox yet — import them first`}
          </p>
          {page.exported.includes(id) && (
            <p className="text-xs text-muted-foreground">Exported to Rekordbox as {folder}. Edits made in Rekordbox to this folder are replaced on the next export.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" disabled={!set.tracks.length} onClick={playSet}><Play /> Play set</Button>
          <Button size="sm" disabled={!set.tracks.length || !rbs.data || rbs.data.running || writing} title={rbs.data?.running ? "Close Rekordbox first" : undefined}
            onClick={() => setPreview(true)}>
            <Upload /> Export to Rekordbox
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Delete set" onClick={remove}><Trash2 /></Button>
        </div>
      </div>

      <AlertDialog open={preview} onOpenChange={setPreview}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Export {set.name} to Rekordbox?</AlertDialogTitle>
            <AlertDialogDescription>
              After a backup, Crate writes only this set: the folder {folder} with a list per section. Nothing else in Rekordbox changes. Edits made in Rekordbox to this folder are replaced on the next export.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {missing.length > 0 && (
            <div className="space-y-1 text-sm">
              <p className="font-medium">{plural(missing.length, "track")} not in Rekordbox yet, left out:</p>
              <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-muted-foreground">
                {missing.map((t) => <li key={t.id}>{nameOf(t.id)}</li>)}
              </ul>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setPreview(false); start("setExport", id); }}>Export</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {set.constraints && (
        <details className="rounded-xl border px-4 py-2">
          <summary className="cursor-pointer text-sm font-medium">Gig constraints</summary>
          <Constraints initial={set.constraints} action="Regenerate (keeps locked tracks)"
            onSubmit={async (c) => { if (await buildGig(c, set.description, id)) onRegenerated(); }} />
        </details>
      )}

      <FlowChart infos={all} />

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <ol className="min-w-0 space-y-3">
          {SECTIONS.map((section) => (
            <SectionBlock key={section} section={section} set={set} infos={infos} families={page.families} drag={drag} setDrag={setDrag} onTracks={tracks}
              after={after} onAfter={setAfter} onPlay={(t) => p.play(playable(t))} />
          ))}
        </ol>
        <div className="min-w-0 space-y-6">
          <NextTracks set={set} infos={infos} after={after} onAfter={setAfter} onInfos={(more) => setInfos((i) => ({ ...more, ...i }))}
            onAdd={(tid, at) => { tracks(appendTracks(set.tracks, [tid], undefined, at)); setAfter(at + 1); }} onPlay={(t) => p.play(t)} />
          <AddTracks set={set} onAdd={(ids, section) => { tracks(appendTracks(set.tracks, ids, section)); loadInfos(ids); }} />
        </div>
      </div>
    </>
  );
}

function SectionBlock({
  section, set, infos, families, drag, setDrag, onTracks, after, onAfter, onPlay,
}: {
  section: Section; set: GigSet; infos: Record<string, SetInfo>; families: Families; drag: number | null; setDrag: (i: number | null) => void;
  onTracks: (t: SetTrack[], swappedOut?: string) => void; after: number | null; onAfter: (i: number | null) => void; onPlay: (t: SetTrack) => void;
}) {
  const [over, setOver] = useState(false);
  const rows = set.tracks.map((t, i) => [t, i] as const).filter(([t]) => t.section === section);
  const drop = (before?: number) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    if (drag != null) onTracks(moveTrack(set.tracks, drag, section, before));
    setDrag(null);
  };
  const allow = (e: React.DragEvent) => drag != null && e.preventDefault();
  return (
    <li onDragOver={(e) => { allow(e); setOver(drag != null); }} onDragLeave={() => setOver(false)} onDrop={drop()}
      className={cn("rounded-lg border border-transparent", over && "border-dashed border-primary/60")}>
      <h2 className="flex items-baseline gap-2 px-1 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {section}
        <span className="font-normal normal-case tabular-nums">{rows.length ? `${rows.length} · ${totalTime(rows.map(([t]) => infos[t.id]))}` : "drop tracks here"}</span>
      </h2>
      <ul>
        {rows.map(([t, i]) => {
          const a = infos[t.id];
          const name = a ? trackName({ artist: a.artist ?? undefined, title: a.title ?? undefined }) : t.id;
          const next = set.tracks[i + 1];
          const key = (e: React.KeyboardEvent) => {
            const dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
            if (!dir) return;
            e.preventDefault();
            const m = nudge(set.tracks, i, dir);
            if (!m) return;
            onTracks(m.tracks);
            setTimeout(() => document.querySelector<HTMLElement>(`[data-grip="${m.at}"]`)?.focus());
          };
          return (
            <li key={`${t.id}:${i}`}>
              <div draggable onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)} onDragOver={allow} onDrop={drop(i)}
                className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border bg-background px-1.5 py-1 text-sm", drag === i && "opacity-50", after === i && "border-primary")}>
                <button type="button" data-grip={i} className="cursor-grab rounded p-0.5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Move ${name}: arrow up or down`} title="Drag, or focus and press arrow up or down" onKeyDown={key}>
                  <GripVertical className="size-4" />
                </button>
                <Button variant="ghost" size="icon-xs" aria-label={`Play ${name}`} onClick={() => onPlay(t)}><Play /></Button>
                <Glyph family={a?.family ?? null} families={families} />
                <Cover scope="library" id={t.id} size={24} />
                <button type="button" className={cn("min-w-0 flex-1 basis-40 truncate text-left", after === i && "font-medium text-primary")} aria-pressed={after === i}
                  title="Suggest the next track after this one" onClick={() => onAfter(after === i ? null : i)}>
                  {name}
                </button>
                {a && !a.inRekordbox && <span className="shrink-0 text-xs text-suspect" title="Import it into Rekordbox before exporting; the export leaves it out">not in Rekordbox</span>}
                <span className="flex shrink-0 gap-3 text-xs text-muted-foreground tabular-nums">
                  <span className="w-12 text-right">{a?.bpm ? a.bpm.toFixed(1).replace(/\.0$/, "") : "–"}</span>
                  <span className="w-7">{a?.key ?? "–"}</span>
                  <span className="w-5">{a?.energy ? `e${a.energy}` : ""}</span>
                  <span className="w-9 text-right">{fmt(a?.duration ?? null)}</span>
                </span>
                {t.alts?.length ? (
                  <select aria-label={`Swap ${name}`} title="Swap for an alternative; Regenerate then leaves this track out" className="h-6 w-6 rounded-md border bg-background text-xs" value=""
                    onChange={(e) => onTracks(set.tracks.map((x, j) => (j === i ? swap(x, e.target.value) : x)), t.id)}>
                    <option value="" disabled>⇄</option>
                    {t.alts.map((o) => <option key={o.id} value={o.id}>{infos[o.id] ? trackName({ artist: infos[o.id].artist ?? undefined, title: infos[o.id].title ?? undefined }) : o.id} — {o.why}</option>)}
                  </select>
                ) : null}
                {t.why !== undefined && (
                  <Button variant="ghost" size="icon-xs" aria-label={`${t.locked ? "Unlock" : "Lock"} ${name}`} aria-pressed={!!t.locked} title={t.locked ? "Locked: stays on Regenerate" : "Lock: keep on Regenerate"}
                    onClick={() => onTracks(set.tracks.map((x, j) => (j === i ? { ...x, locked: !x.locked } : x)))}>
                    {t.locked ? <Lock /> : <LockOpen className="opacity-50" />}
                  </Button>
                )}
                <Button variant="ghost" size="icon-xs" aria-label={`Remove ${name}`} onClick={() => onTracks(set.tracks.filter((_, j) => j !== i))}><X /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 py-0.5 pl-9 text-xs text-muted-foreground">
                {next && <Hint a={a} b={infos[next.id]} />}
                {t.why && <span className="min-w-0 truncate" title={t.why}>{t.why}</span>}
                <input aria-label={`Note for ${name}`} placeholder="note" maxLength={300} defaultValue={t.note}
                  className="min-w-24 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/50 focus:text-foreground"
                  onBlur={(e) => e.target.value !== t.note && onTracks(set.tracks.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
              </div>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

/** The row with alternative `alt` in its place; the old track becomes an alternative. */
const swap = (t: SetTrack, alt: string): SetTrack => {
  const pick = t.alts!.find((a) => a.id === alt)!;
  return { ...t, id: pick.id, why: pick.why, alts: [{ id: t.id, why: t.why ?? "" }, ...t.alts!.filter((a) => a.id !== alt)] };
};

/** Tracks that mix with the chosen row (the last one by default; BPM ±6 %, Camelot) in the set's style, nearest first to
 * where the energy is heading. */
function NextTracks({
  set, infos, after, onAfter, onInfos, onAdd, onPlay,
}: {
  set: GigSet; infos: Record<string, SetInfo>; after: number | null; onAfter: (i: number | null) => void; onInfos: (more: Record<string, SetInfo>) => void;
  onAdd: (id: string, at: number) => void; onPlay: (t: { id: string; scope: "library"; artist?: string; title?: string }) => void;
}) {
  const at = after != null && after < set.tracks.length ? after : set.tracks.length - 1;
  const from = set.tracks[at]?.id;
  const similar = useRoute<{ results: SimilarResult[] }>(from ? `/api/sound/similar?id=${encodeURIComponent(from)}&mode=mix&k=40` : null);
  const results = (similar?.data?.results ?? []).filter((r) => r.scope === "library");
  const more = useJson<SetsPage>(results.length ? `/api/sets?ids=${results.map((r) => encodeURIComponent(r.id)).join(",")}` : null).data?.tracks;
  const known = { ...more, ...infos };
  const style = setStyle(set, infos);
  const fitting = results.filter((r) => fitsStyle(known[r.id], style));
  const ranked = rankNext(fitting, known, set.tracks.slice(0, at + 1).map((t) => infos[t.id]), set.tracks.map((t) => t.id)).slice(0, 8);
  const fromName = from && infos[from] ? trackName({ artist: infos[from].artist ?? undefined, title: infos[from].title ?? undefined }) : null;
  return (
    <aside className="space-y-2">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Next track</h2>
      {from && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">After {after != null ? fromName ?? from : "the last track"}{style.families.length ? ` · ${style.families.join(", ")}` : ""}</span>
          {after != null && <Button variant="ghost" size="icon-xs" aria-label="Suggest after the last track" onClick={() => onAfter(null)}><X /></Button>}
        </p>
      )}
      {!from ? (
        <p className="text-sm text-muted-foreground">Add a track to get suggestions. Click a track&apos;s name to get suggestions after it.</p>
      ) : !similar || (results.length > 0 && !more) ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : similar.error || !ranked.length ? (
        <p className="text-sm text-muted-foreground">{similar.error ?? "No matches in the set's style."}</p>
      ) : (
        <ul className="divide-y">
          {ranked.map((r) => {
            const a = known[r.id];
            const t = { id: r.id, scope: "library" as const, artist: r.artist, title: r.title };
            return (
              <li key={r.id} className="flex items-center gap-1 py-1 text-sm">
                <Button variant="ghost" size="icon-xs" aria-label={`Play ${trackName(r)}`} onClick={() => onPlay(t)}><Play /></Button>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{trackName(r)}</span>
                  <span className="block truncate text-xs text-muted-foreground tabular-nums">
                    {[a?.bpm && Math.round(a.bpm), a?.key, a?.energy && `e${a.energy}`, a?.family].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <Button variant="ghost" size="icon-xs" aria-label={`Add ${trackName(r)} to the set`} onClick={() => { if (more) onInfos(more); onAdd(r.id, at); }}><Plus /></Button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

/** Search the library (text and a tag) and add tracks to a chosen section. */
function AddTracks({ set, onAdd }: { set: GigSet; onAdd: (ids: string[], section: Section) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [section, setSection] = useState<Section>(set.tracks.at(-1)?.section ?? "opener");
  const facets = useJson<LibraryPage>("/api/library?limit=0").data?.facets?.tags ?? {};
  const sp = new URLSearchParams({ limit: "25", sort: "artist", dir: "asc" });
  if (q) sp.set("q", q);
  if (tag) sp.append("tag", tag);
  const found = useJson<LibraryPage>(q || tag ? `/api/library?${sp}` : null);
  const inSet = new Set(set.tracks.map((t) => t.id));
  const select = "h-8 min-w-0 rounded-md border bg-background px-1 text-sm";
  return (
    <section className="space-y-2">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Add tracks</h2>
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); setQ(text.trim()); }}>
        <Input aria-label="Search the library" placeholder="Artist or title" className="h-8 min-w-0 flex-1" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="icon-sm" variant="secondary" aria-label="Search"><Search /></Button>
      </form>
      <div className="flex gap-1.5">
        <select aria-label="Filter by tag" className={cn(select, "flex-1")} value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">Any tag</option>
          {Object.entries(facets).map(([g, tags]) => (
            <optgroup key={g} label={g}>
              {Object.keys(tags).map((t) => <option key={t} value={`${g}:${t}`}>{t}</option>)}
            </optgroup>
          ))}
        </select>
        <select aria-label="Add to section" className={select} value={section} onChange={(e) => setSection(e.target.value as Section)}>
          {SECTIONS.map((s) => <option key={s} value={s}>to {s}</option>)}
        </select>
      </div>
      {(q || tag) && (
        !found.data ? <p className="text-sm text-muted-foreground">Loading…</p>
        : !found.data.tracks.length ? <p className="text-sm text-muted-foreground">No tracks found.</p>
        : (
          <ul className="max-h-96 divide-y overflow-y-auto">
            {found.data.tracks.map((t) => (
              <li key={t.id} className="flex items-center gap-1 py-1 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{trackName(t)}</span>
                  <span className="block truncate text-xs text-muted-foreground tabular-nums">{[t.bpm && Math.round(Number(t.bpm)), t.key].filter(Boolean).join(" · ")}</span>
                </span>
                <Button variant="ghost" size="icon-xs" disabled={inSet.has(t.id)} aria-label={`Add ${trackName(t)} to ${section}`} onClick={() => onAdd([t.id], section)}><Plus /></Button>
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}
