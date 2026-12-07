"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, GripVertical, ListMusic, Lock, LockOpen, Play, Plus, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { today } from "@/components/add-to-set";
import { Constraints, DescribeGig, buildGig } from "@/components/gig";
import { useJobs } from "@/components/jobs";
import { usePlayer } from "@/components/player";
import { useRoute } from "@/components/similar";
import { trackName } from "@/components/track-sheet";
import { plural, send, useJson } from "@/lib/client";
import { COLOR_HEX } from "@/lib/rekordbox";
import { SECTIONS, appendTracks, flowData, moveTrack, rankNext, totalTime, transition, type GigSet, type Section, type SetInfo, type SetsPage, type SetTrack } from "@/lib/sets";
import type { RekordboxWriteStatus, SimilarResult } from "@/lib/types";
import { cn } from "@/lib/utils";

type Families = SetsPage["families"];
const fmt = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");
const signed = (n: number, unit = "") => `${n > 0 ? "+" : ""}${n}${unit}`;

/** ?id=<set> opens that set; the list otherwise. */
export function SetsView() {
  const [id, setId] = useState<string | null>(null);
  const page = useJson<SetsPage>("/api/sets");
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
  const h = transition(a, b);
  return (
    <span className="tabular-nums">
      {h.bpm != null && <span className={cn(Math.abs(h.bpm) > 6 && "text-suspect")}>{signed(h.bpm, "%")}</span>}
      {h.key != null && <span className={cn("ml-2", !h.key && "text-broken")} title={h.key ? "Keys mix" : "Keys clash"}>{h.key ? "✓" : "✗"}</span>}
      {h.energy != null && h.energy !== 0 && <span className="ml-2">e{signed(h.energy)}</span>}
    </span>
  );
}

function SetEditor({ id, initial, page, onBack, onRegenerated }: { id: string; initial: GigSet; page: SetsPage; onBack: () => void; onRegenerated: () => void }) {
  const [set, setSet] = useState(initial);
  const [drag, setDrag] = useState<number | null>(null);
  const [infos, setInfos] = useState(page.tracks);
  const p = usePlayer();
  const { jobs, start, finished } = useJobs();
  const rbs = useJson<RekordboxWriteStatus>("/api/rekordbox/status", 0, [finished]);
  const info = (tid: string) => infos[tid];
  const writing = jobs.setExport?.status === "running" || jobs.rbwrite?.status === "running";

  const save = async (next: GigSet) => {
    setSet(next);
    const r = await send<{ error?: string }>("/api/sets", { id, name: next.name, date: next.date, description: next.description, tracks: next.tracks }, "PUT");
    if (!r.ok) toast.error("Could not save the set", { description: r.data.error });
  };
  const tracks = (next: SetTrack[]) => save({ ...set, tracks: next });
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
  const missing = set.tracks.filter((t) => info(t.id) && !info(t.id)!.inRekordbox).length;

  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" size="icon-sm" aria-label="All sets" onClick={onBack}><ArrowLeft /></Button>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label="Set name" className="h-9 max-w-80 text-lg font-semibold" maxLength={100} defaultValue={set.name}
              onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== set.name && save({ ...set, name: e.target.value.trim() })} />
            <Input aria-label="Date" type="date" className="h-9 w-40" defaultValue={set.date} onBlur={(e) => e.target.value && e.target.value !== set.date && save({ ...set, date: e.target.value })} />
          </div>
          <Textarea aria-label="Description" placeholder="Venue, slot, mood…" className="min-h-9 text-sm" maxLength={1000} defaultValue={set.description}
            onBlur={(e) => e.target.value !== set.description && save({ ...set, description: e.target.value })} />
          <p className="text-sm text-muted-foreground tabular-nums">
            {plural(set.tracks.length, "track")} · {totalTime(all)}
            {missing > 0 && ` · ${missing} not in Rekordbox yet — import them first`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" disabled={!set.tracks.length} onClick={playSet}><Play /> Play set</Button>
          <Button size="sm" disabled={!set.tracks.length || !rbs.data || rbs.data.running || writing} title={rbs.data?.running ? "Close Rekordbox first" : undefined}
            onClick={() => start("setExport", id)}>
            <Upload /> Export to Rekordbox
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Delete set" onClick={remove}><Trash2 /></Button>
        </div>
      </div>

      {set.constraints && (
        <details className="rounded-xl border px-4 py-2">
          <summary className="cursor-pointer text-sm font-medium">Gig constraints</summary>
          <Constraints initial={set.constraints} action="Regenerate (keeps locked tracks)"
            onSubmit={async (c) => { if (await buildGig(c, set.description, id)) onRegenerated(); }} />
        </details>
      )}

      <FlowChart infos={all} />

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <ol className="space-y-3">
          {SECTIONS.map((section) => (
            <SectionBlock key={section} section={section} set={set} infos={infos} families={page.families} drag={drag} setDrag={setDrag} onTracks={tracks} onPlay={(t) => p.play(playable(t))} />
          ))}
        </ol>
        <NextTracks set={set} infos={infos} onInfos={(more) => setInfos((i) => ({ ...more, ...i }))} onAdd={(tid) => tracks(appendTracks(set.tracks, [tid]))} onPlay={(t) => p.play(t)} />
      </div>
    </>
  );
}

function SectionBlock({
  section, set, infos, families, drag, setDrag, onTracks, onPlay,
}: {
  section: Section; set: GigSet; infos: Record<string, SetInfo>; families: Families; drag: number | null; setDrag: (i: number | null) => void;
  onTracks: (t: SetTrack[]) => void; onPlay: (t: SetTrack) => void;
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
            const n = set.tracks.length;
            if (e.key === "ArrowUp" && i > 0) onTracks(moveTrack(set.tracks, i, set.tracks[i - 1].section, i - 1));
            else if (e.key === "ArrowDown" && i < n - 1) onTracks(moveTrack(set.tracks, i, set.tracks[i + 1].section, i + 2 < n ? i + 2 : undefined));
            else return;
            e.preventDefault();
          };
          return (
            <li key={`${t.id}:${i}`}>
              <div draggable onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)} onDragOver={allow} onDrop={drop(i)}
                className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border bg-background px-1.5 py-1 text-sm", drag === i && "opacity-50")}>
                <button type="button" className="cursor-grab rounded p-0.5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Move ${name} (arrow keys)`} onKeyDown={key}>
                  <GripVertical className="size-4" />
                </button>
                <Button variant="ghost" size="icon-xs" aria-label={`Play ${name}`} onClick={() => onPlay(t)}><Play /></Button>
                <Glyph family={a?.family ?? null} families={families} />
                <span className="min-w-0 flex-1 basis-40 truncate">{name}</span>
                <span className="flex shrink-0 gap-3 text-xs text-muted-foreground tabular-nums">
                  <span className="w-12 text-right">{a?.bpm ? a.bpm.toFixed(1).replace(/\.0$/, "") : "–"}</span>
                  <span className="w-7">{a?.key ?? "–"}</span>
                  <span className="w-5">{a?.energy ? `e${a.energy}` : ""}</span>
                  <span className="w-9 text-right">{fmt(a?.duration ?? null)}</span>
                </span>
                {t.alts?.length ? (
                  <select aria-label={`Swap ${name}`} title="Swap for an alternative" className="h-6 w-6 rounded-md border bg-background text-xs" value=""
                    onChange={(e) => onTracks(set.tracks.map((x, j) => (j === i ? swap(x, e.target.value) : x)))}>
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
              <div className="flex items-center gap-3 py-0.5 pl-9 text-xs text-muted-foreground">
                {next && <Hint a={a} b={infos[next.id]} />}
                {t.why && <span className="truncate" title={t.why}>{t.why}</span>}
                <input aria-label={`Note for ${name}`} placeholder="note" maxLength={300} defaultValue={t.note}
                  className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/50 focus:text-foreground"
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

/** Tracks that mix with the set's last one (BPM ±6 %, Camelot), nearest first to where the energy is heading. */
function NextTracks({
  set, infos, onInfos, onAdd, onPlay,
}: {
  set: GigSet; infos: Record<string, SetInfo>; onInfos: (more: Record<string, SetInfo>) => void; onAdd: (id: string) => void;
  onPlay: (t: { id: string; scope: "library"; artist?: string; title?: string }) => void;
}) {
  const last = set.tracks.at(-1)?.id;
  const similar = useRoute<{ results: SimilarResult[] }>(last ? `/api/sound/similar?id=${encodeURIComponent(last)}&mode=mix&k=20` : null);
  const results = (similar?.data?.results ?? []).filter((r) => r.scope === "library");
  const more = useJson<SetsPage>(results.length ? `/api/sets?ids=${results.map((r) => encodeURIComponent(r.id)).join(",")}` : null).data?.tracks;
  const known = { ...more, ...infos };
  const ranked = rankNext(results, known, set.tracks.map((t) => infos[t.id]), set.tracks.map((t) => t.id)).slice(0, 8);
  return (
    <aside className="space-y-2">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Next track</h2>
      {!last ? (
        <p className="text-sm text-muted-foreground">Add a track to get suggestions.</p>
      ) : !similar ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : similar.error || !ranked.length ? (
        <p className="text-sm text-muted-foreground">{similar.error ?? "No matches."}</p>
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
                    {[a?.bpm && Math.round(a.bpm), a?.key, a?.energy && `e${a.energy}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <Button variant="ghost" size="icon-xs" aria-label={`Add ${trackName(r)} to the set`} onClick={() => { if (more) onInfos(more); onAdd(r.id); }}><Plus /></Button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
