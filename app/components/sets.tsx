"use client";

import { useState } from "react";
import { toast } from "sonner";
import { GripVertical, Lock, LockOpen, Play, Plus, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Cover } from "@/components/cover";
import { KeyClock } from "@/components/key-clock";
import { announcePlan, Constraints, planGig } from "@/components/gig";
import { usePlayer } from "@/components/player";
import { warnSkipped, type Playlists } from "@/components/playlists";
import { useRoute } from "@/components/similar";
import { getDragged, setDragged, TRACKS, type Row } from "@/components/track-table";
import { TrackMenu } from "@/components/track-menu";
import { trackName } from "@/components/track-sheet";
import { send, useJson } from "@/lib/client";
import { regenOps, swapOps, type GigConstraints, type GigMeta, type GigPick } from "@/lib/gig";
import { addOps, removeOps, type PlNode } from "@/lib/playlists";
import { effectiveTags, familyColor } from "@/lib/rekordbox";
import { fitsStyle, flowData, hintParts, nudgeOps, rankNext, setInfo, setSections, setStyle, totalTime, trackCount, type SetInfo, type SetsPage } from "@/lib/sets";
import type { LibraryPage, SimilarResult } from "@/lib/types";
import { cn } from "@/lib/utils";

type Families = SetsPage["families"];
const fmt = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");
const nameOf = (a?: { artist?: string | null; title?: string | null }) => trackName({ artist: a?.artist ?? undefined, title: a?.title ?? undefined });

/** BPM (line), energy (dashed) and key clashes (red ticks) along the set. */
function FlowChart({ infos }: { infos: (SetInfo | undefined)[] }) {
  const { bpm, points } = flowData(infos);
  if (points.length < 2) return null;
  const W = 600, H = 64, x = (i: number) => (i / (points.length - 1)) * W, y = (v: number) => H - 4 - v * (H - 8);
  const line = (k: "bpm" | "energy") => points.map((p, i) => (p[k] == null ? null : `${x(i)},${y(p[k]!)}`)).filter(Boolean).join(" ");
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-16 w-full rounded-md border bg-muted/30" role="img" aria-label="BPM and energy along the set">
        {points.map((p, i) => p.keyOk === false && <line key={i} x1={x(i)} x2={x(i)} y1={H - 8} y2={H} stroke="var(--broken)" strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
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
  return <span title={family ?? undefined} className="w-3 shrink-0 text-center text-xs" style={{ color: familyColor(f) }}>{f?.symbol ?? ""}</span>;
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

/** One row of the set: where it sits (section list and position) and its track. */
type SetRow = { list: PlNode; s: number; pos: number; cid: string; t: Row; info: SetInfo };

/** A playlist or folder as a set: the folder's lists are its sections (a list on its own is one). Edits are playlist ops:
 * drag between sections like in the workspace (⌥ moves, else copies), reorder, remove; a gig folder (gigs.json) also has
 * its constraints, Regenerate, locks and swaps. Each row has the track menu. */
export function SetView({ pl, node, track, families, onPlay, onNewGig, onAddTo, onSimilar }: {
  pl: Playlists; node: PlNode; track: (cid: string) => Row; families: Families; onPlay: (t: Row) => void; onNewGig: () => void;
  onAddTo: (rows: Row[]) => void; onSimilar: (t: Row) => void;
}) {
  const nodes = pl.view?.nodes ?? [];
  const sections = setSections(nodes, node.id);
  const rows: SetRow[] = sections.flatMap((list, s) => list.trackIds.map((cid, pos) => {
    const t = track(cid);
    return { list, s, pos, cid, t, info: setInfo(t, families) };
  }));
  const gig = useJson<{ gig: GigMeta | null }>(node.kind === "folder" ? `/api/gig?id=${encodeURIComponent(node.id)}` : null);
  const meta = gig.data?.gig ?? null;
  const [after, setAfter] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [more, setMore] = useState<Record<string, SetInfo>>({});
  const p = usePlayer();
  const infos: Record<string, SetInfo> = { ...more, ...Object.fromEntries(rows.map((r) => [r.t.id, r.info])) };

  const saveGig = async (patch: Pick<GigMeta, "locked" | "excluded" | "picks">) => {
    const r = await send<{ error?: string }>("/api/gig", { id: node.id, ...patch }, "PUT");
    if (!r.ok) toast.error("Could not save the gig", { description: r.data.error });
    gig.reload();
  };
  const regenerate = async (c: GigConstraints) => {
    setPlanning(true);
    const b = await planGig(c, undefined, node.id);
    if (b && (await pl.apply(regenOps(pl.view?.nodes ?? [], node.id, b.rows, meta?.locked ?? [])))) announcePlan(b);
    gig.reload();
    setPlanning(false);
  };
  /** The alternative in the row's place; the old track becomes one of its alternatives and Regenerate leaves it out. */
  const swap = async (r: SetRow, alt: GigPick) => {
    const pick = meta?.picks?.[r.cid];
    if (!alt.rbId || !(await pl.apply(swapOps(r.list, r.pos, alt.rbId)))) return;
    const old = { id: r.t.id, rbId: r.cid, artist: r.info.artist ?? undefined, title: r.info.title ?? undefined, why: pick?.why ?? "" };
    saveGig({
      excluded: [...new Set([...(meta?.excluded ?? []), r.t.id])],
      picks: { [alt.rbId]: { why: alt.why, alts: [old, ...(pick?.alts ?? []).filter((a) => a.rbId !== alt.rbId)] } },
    });
  };
  const toggleLock = (r: SetRow) => {
    const locked = meta?.locked ?? [];
    saveGig({ locked: locked.includes(r.cid) ? locked.filter((c) => c !== r.cid) : [...locked, r.cid] });
  };
  const nudge = (r: SetRow, dir: -1 | 1) => {
    const ops = nudgeOps(sections, r.s, r.pos, dir);
    if (!ops) return;
    const within = r.pos + dir >= 0 && r.pos + dir < r.list.trackIds.length;
    const to = within ? `${r.list.id}:${r.pos + dir}` : `${sections[r.s + dir].id}:${dir > 0 ? 0 : sections[r.s + dir].trackIds.length}`;
    pl.apply(ops);
    setTimeout(() => document.querySelector<HTMLElement>(`[data-grip="${CSS.escape(to)}"]`)?.focus());
  };
  /** Dropped on list `list` before position `pos` (the end when undefined). */
  const drop = (list: PlNode, pos?: number) => (e: React.DragEvent) => {
    const d = getDragged();
    setOver(null);
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    pl.drop(list.id, d, pos ?? list.trackIds.length, e.altKey);
  };
  const allow = (key: string) => (e: React.DragEvent) => {
    if (!getDragged()) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = e.altKey ? "move" : "copy";
    setOver(key);
  };
  const playSet = () => {
    const playable = rows.filter((r) => !r.t.id.startsWith("rb:"));
    if (!playable.length) return;
    onPlay(playable[0].t);
    playable.slice(1).forEach((r) => p.enqueue({ id: r.t.id, scope: "library", artist: r.t.artist, title: r.t.title }));
  };
  const at = after != null && after < rows.length ? after : rows.length - 1;

  return (
    <div className="@container min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 text-sm text-muted-foreground tabular-nums">{trackCount(rows.map((r) => r.cid))} · {totalTime(rows.map((r) => r.info))}</p>
        <Button size="xs" variant="secondary" disabled={!rows.length} onClick={playSet}><Play /> Play set</Button>
        {meta?.constraints && (
          <Button size="xs" variant="secondary" disabled={planning} onClick={() => regenerate(meta.constraints!)} title="Plan again from the gig constraints: locked tracks stay, swapped-out tracks are left out">
            <RefreshCw className={cn(planning && "animate-spin")} /> {planning ? "Planning…" : "Regenerate"}
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={onNewGig}><Sparkles /> New playlist from description</Button>
      </div>
      {meta?.constraints && (
        <details className="rounded-lg border px-3 py-1.5">
          <summary className="cursor-pointer text-sm font-medium">Gig constraints</summary>
          <Constraints initial={meta.constraints} action="Regenerate (keeps locked tracks)" onSubmit={regenerate} />
        </details>
      )}
      <FlowChart infos={rows.map((r) => r.info)} />
      {!sections.length && <p className="text-sm text-muted-foreground">This folder has no playlists yet: each playlist in it is a section of the set.</p>}

      <div className="grid gap-4 @3xl:grid-cols-[1fr_16rem]">
        <ol className="min-w-0 space-y-3">
          {sections.map((list) => {
            const mine = rows.map((r, i) => [r, i] as const).filter(([r]) => r.list === list);
            return (
              <li key={list.id} onDragOver={allow(`${list.id}:end`)} onDragLeave={() => setOver(null)} onDrop={drop(list)}
                className={cn("rounded-lg border border-transparent", over === `${list.id}:end` && "border-dashed border-primary/60")}>
                <h3 className="flex items-baseline gap-2 px-1 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {list.name}
                  <span className="font-normal normal-case tabular-nums">{mine.length ? `${mine.length} · ${totalTime(mine.map(([r]) => r.info))}` : "drop tracks here"}</span>
                </h3>
                <ul>
                  {mine.map(([r, i]) => {
                    const name = nameOf(r.info);
                    const pick = meta?.picks?.[r.cid];
                    const alts = (pick?.alts ?? []).filter((a) => a.rbId);
                    const locked = !!meta?.locked?.includes(r.cid);
                    const key = `${list.id}:${r.pos}`;
                    const remove = () => pl.apply(removeOps(list.id, list.trackIds, [r.pos]));
                    return (
                      <li key={key}>
                        <TrackMenu tracks={[{ ...r.t, tags: effectiveTags(r.t.myTags ?? [], r.t.pending) }]} scope="library" families={families} label={name} playlist={list.name} keycaps={false}
                          on={{ addTo: () => onAddTo([r.t]), similar: () => onSimilar(r.t), remove }}>
                          {(button) => <div draggable onDragStart={(e) => { setDragged({ trackIds: [r.cid], listId: list.id, positions: [r.pos] }); e.dataTransfer.setData(TRACKS, "1"); e.dataTransfer.effectAllowed = "copyMove"; }}
                            onDragEnd={() => { setDragged(null); setOver(null); }} onDragOver={allow(key)} onDrop={drop(list, r.pos)}
                            className={cn("group/row relative flex items-center gap-1 rounded-md @sm:gap-2 border bg-background px-1.5 py-1 text-sm", after === i && "border-primary")}>
                            {over === key && <span aria-hidden className="pointer-events-none absolute inset-x-0 -top-px h-0.5 bg-primary" />}
                            <button type="button" data-grip={key} className="cursor-grab rounded p-0.5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-label={`Move ${name}: arrow up or down`} title="Drag (⌥ to move between sections), or focus and press arrow up or down"
                              onKeyDown={(e) => { const dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0; if (dir) { e.preventDefault(); nudge(r, dir); } }}>
                              <GripVertical className="size-4" />
                            </button>
                            <Button variant="ghost" size="icon-xs" aria-label={`Play ${name}`} disabled={r.t.id.startsWith("rb:")} onClick={() => onPlay(r.t)}><Play /></Button>
                            <Glyph family={r.info.family} families={families} />
                            {!r.t.id.startsWith("rb:") && <Cover scope="library" id={r.t.id} size={24} className="@max-sm:hidden" />}
                            <button type="button" className={cn("min-w-0 flex-1 truncate text-left", after === i && "font-medium text-primary")} aria-pressed={after === i}
                              title="Suggest the next track after this one" onClick={() => setAfter(after === i ? null : i)}>
                              {name}
                            </button>
                            <span className="flex shrink-0 gap-1.5 text-xs @sm:gap-3 text-muted-foreground tabular-nums">
                              <span className="w-9 text-right">{r.info.bpm ? r.info.bpm.toFixed(1).replace(/\.0$/, "") : "–"}</span>
                              <span className="w-11"><KeyClock code={r.info.key} size={16} /></span>
                              <span className="w-5 @max-sm:hidden">{r.info.energy ? `e${r.info.energy}` : ""}</span>
                              <span className="w-9 text-right @max-sm:hidden">{fmt(r.info.duration)}</span>
                            </span>
                            {alts.length > 0 && (
                              <select aria-label={`Swap ${name}`} title="Swap for an alternative; Regenerate then leaves this track out" className="h-6 w-6 rounded-md border bg-background text-xs" value=""
                                onChange={(e) => swap(r, alts.find((a) => a.rbId === e.target.value)!)}>
                                <option value="" disabled>⇄</option>
                                {alts.map((a) => <option key={a.rbId} value={a.rbId!}>{nameOf(a)} — {a.why}</option>)}
                              </select>
                            )}
                            {pick && (
                              <Button variant="ghost" size="icon-xs" aria-label={`${locked ? "Unlock" : "Lock"} ${name}`} aria-pressed={locked} title={locked ? "Locked: stays on Regenerate" : "Lock: keep on Regenerate"}
                                onClick={() => toggleLock(r)}>
                                {locked ? <Lock /> : <LockOpen className="opacity-50" />}
                              </Button>
                            )}
                            <Button variant="ghost" size="icon-xs" aria-label={`Remove ${name}`} onClick={remove}><X /></Button>
                            {button}
                          </div>}
                        </TrackMenu>
                        {(rows[i + 1] || pick?.why) && (
                          <div className="ml-4 flex min-w-0 flex-wrap items-center gap-x-3 border-l-2 border-dotted py-1 pl-3 text-xs text-muted-foreground">
                            {rows[i + 1] && <Hint a={r.info} b={rows[i + 1].info} />}
                            {pick?.why && <span className="min-w-0 truncate" title={pick.why}>{pick.why}</span>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ol>
        <div className="min-w-0 space-y-6">
          <NextTracks ids={rows.map((r) => r.t.id)} infos={infos} upTo={at} chosen={after != null} constraints={meta?.constraints}
            onReset={() => setAfter(null)} onInfos={(m) => setMore((x) => ({ ...m, ...x }))} onPlay={(t) => p.play(t)}
            onAdd={(id) => {
              const rbId = infos[id]?.rbId;
              const r = rows[at];
              if (!rbId) return warnSkipped(1);
              const list = r?.list ?? sections[0];
              if (list) pl.apply(addOps(list.id, [rbId], r ? r.pos + 1 : list.trackIds.length)).then((ok) => ok && setAfter(at + 1));
            }} />
          {sections.length > 0 && <AddTracks sections={sections} inSet={new Set(rows.map((r) => r.cid))} onAdd={(rbId, list) => pl.apply(addOps(list.id, [rbId], list.trackIds.length))} />}
        </div>
      </div>
    </div>
  );
}

/** Tracks that mix with the chosen row (the last one by default; BPM ±6 %, Camelot) in the set's style, nearest first to
 * where the energy is heading. `ids`: the set's library ids in play order. */
function NextTracks({ ids, infos, upTo, chosen, constraints, onReset, onInfos, onAdd, onPlay }: {
  ids: string[]; infos: Record<string, SetInfo>; upTo: number; chosen: boolean; constraints?: GigConstraints; onReset: () => void;
  onInfos: (more: Record<string, SetInfo>) => void; onAdd: (id: string) => void; onPlay: (t: { id: string; scope: "library"; artist?: string; title?: string }) => void;
}) {
  const from = ids[upTo] && !ids[upTo].startsWith("rb:") ? ids[upTo] : undefined;
  const similar = useRoute<{ results: SimilarResult[] }>(from ? `/api/sound/similar?id=${encodeURIComponent(from)}&mode=mix&k=40` : null);
  const results = (similar?.data?.results ?? []).filter((r) => r.scope === "library");
  const more = useJson<SetsPage>(results.length ? `/api/sets?ids=${results.map((r) => encodeURIComponent(r.id)).join(",")}` : null).data?.tracks;
  const known = { ...more, ...infos };
  const style = setStyle(constraints, ids, infos);
  const fitting = results.filter((r) => fitsStyle(known[r.id], style));
  const ranked = rankNext(fitting, known, ids.slice(0, upTo + 1).map((i) => infos[i]), ids).slice(0, 8);
  return (
    <aside className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Next track</h3>
      {from && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">After {chosen ? nameOf(infos[from]) : "the last track"}{style.families.length ? ` · ${style.families.join(", ")}` : ""}</span>
          {chosen && <Button variant="ghost" size="icon-xs" aria-label="Suggest after the last track" onClick={onReset}><X /></Button>}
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
            return (
              <li key={r.id} className="flex items-center gap-1 py-1 text-sm">
                <Button variant="ghost" size="icon-xs" aria-label={`Play ${trackName(r)}`} onClick={() => onPlay({ id: r.id, scope: "library", artist: r.artist, title: r.title })}><Play /></Button>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{trackName(r)}</span>
                  <span className="block truncate text-xs text-muted-foreground tabular-nums">
                    {[a?.bpm && Math.round(a.bpm), a?.key, a?.energy && `e${a.energy}`, a?.family].filter(Boolean).join(" · ")}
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

/** Search the library (text and a tag) and add tracks to a chosen section. */
function AddTracks({ sections, inSet, onAdd }: { sections: PlNode[]; inSet: Set<string>; onAdd: (rbId: string, list: PlNode) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [to, setTo] = useState("");
  const list = sections.find((s) => s.id === to) ?? sections.at(-1)!;
  const facets = useJson<LibraryPage>("/api/library?limit=0").data?.facets?.tags ?? {};
  const sp = new URLSearchParams({ limit: "25", sort: "artist", dir: "asc" });
  if (q) sp.set("q", q);
  if (tag) sp.append("tag", tag);
  const found = useJson<LibraryPage>(q || tag ? `/api/library?${sp}` : null);
  const select = "h-8 min-w-0 rounded-md border bg-background px-1 text-sm";
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Add tracks</h3>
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
        <select aria-label="Add to section" className={select} value={list.id} onChange={(e) => setTo(e.target.value)}>
          {sections.map((s) => <option key={s.id} value={s.id}>to {s.name}</option>)}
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
                <Button variant="ghost" size="icon-xs" disabled={!t.rbId || inSet.has(t.rbId)} title={t.rbId ? undefined : "Not in Rekordbox yet"}
                  aria-label={`Add ${trackName(t)} to ${list.name}`} onClick={() => onAdd(t.rbId!, list)}><Plus /></Button>
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}
