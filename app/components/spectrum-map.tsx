"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AudioWaveform, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ALL, FilterSelect, LibraryTrackSheet } from "@/components/library";
import { useJobs } from "@/components/jobs";
import { AddToSet } from "@/components/add-to-set";
import { FamilyDot, TagChips } from "@/components/tag-editor";
import { Detail as VinylDetail } from "@/components/vinyl";
import { plural, send, useJson } from "@/lib/client";
import { DEFAULT_TAG_SETS, toggleTag, withTag } from "@/lib/rekordbox";
import { GREY, bpmScale, colourBy, colourOf, inBox, inBpm, pointInfo, nearest, toScreen, zoomAt, type View } from "@/lib/spectrum";
import type { LibraryPage, LibraryTrack, QueueEntry, SpectrumMap, SpectrumPoint, Vinyl } from "@/lib/types";
import { cn } from "@/lib/utils";

const HOME: View = { k: 1, x: 0, y: 0 };
const MODES = [["sound", "By sound"], ["tags", "By tags"]] as const;
const KINDS = [["digital", "Digital"], ["vinyl", "Vinyl"], ["", "Both"]] as const;
// Colour-by values that are not tags.
const BY_BPM = "__bpm", BY_ENERGY = "__energy";
type Corner = [number, number];

/** The map itself: dots on a retina canvas; wheel zooms, drag pans, shift+drag box-selects, click opens, hover names. */
function MapCanvas({
  points, colour, selected, view, setView, onOpen, onSelect,
}: {
  points: SpectrumPoint[];
  colour: (p: SpectrumPoint) => [string, number];
  selected: Set<string>;
  view: View;
  setView: React.Dispatch<React.SetStateAction<View>>;
  onOpen: (p: SpectrumPoint) => void;
  onSelect: (ids: string[]) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ p: SpectrumPoint; x: number; y: number } | null>(null);
  const [box, setBox] = useState<[Corner, Corner] | null>(null);
  const drag = useRef<{ start: Corner; pan: Corner; moved: boolean; shift: boolean } | null>(null);

  useEffect(() => {
    const c = ref.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(c);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      setView((v) => zoomAt(v, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.002)));
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      c.removeEventListener("wheel", onWheel);
    };
  }, [setView]);

  useEffect(() => {
    const c = ref.current;
    if (!c || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const r = Math.min(4.5, 2.25 + Math.log2(view.k) * 0.5);
    // Faint dots first, so the coloured ones sit on top.
    const drawn = points.map((p) => [p, ...colour(p)] as const).sort((a, b) => a[2] - b[2]);
    for (const [p, col, alpha] of drawn) {
      const [x, y] = toScreen(p, view, size.w, size.h);
      if (x < -r || y < -r || x > size.w + r || y > size.h + r) continue;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fill();
      if (selected.has(p.id)) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = getComputedStyle(c).color;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }
  }, [points, colour, selected, view, size]);

  const at = (e: React.PointerEvent): Corner => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const find = ([x, y]: Corner) => nearest(points, x, y, view, size.w, size.h);

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border">
      <canvas
        ref={ref}
        role="img"
        aria-label={`Map of ${plural(points.length, "track")}; scroll to zoom, drag to pan, shift-drag to select`}
        className={cn("absolute inset-0 size-full touch-none text-foreground", hover ? "cursor-pointer" : "cursor-grab")}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { start: at(e), pan: [view.x, view.y], moved: false, shift: e.shiftKey };
        }}
        onPointerMove={(e) => {
          const [x, y] = at(e);
          const d = drag.current;
          if (!d) {
            const p = find([x, y]);
            return setHover(p ? { p, x, y } : null);
          }
          d.moved ||= Math.hypot(x - d.start[0], y - d.start[1]) > 3;
          if (!d.moved) return;
          setHover(null);
          if (d.shift) setBox([d.start, [x, y]]);
          else setView((v) => ({ ...v, x: d.pan[0] + x - d.start[0], y: d.pan[1] + y - d.start[1] }));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          setBox(null);
          if (d?.shift && d.moved) onSelect(inBox(points, d.start, at(e), view, size.w, size.h).map((p) => p.id));
          else if (d && !d.moved) {
            const p = find(at(e));
            if (p) onOpen(p);
          }
        }}
        onPointerLeave={() => setHover(null)}
      />
      {box && (
        <div
          className="pointer-events-none absolute border border-dashed border-foreground/50 bg-foreground/5"
          style={{
            left: Math.min(box[0][0], box[1][0]), top: Math.min(box[0][1], box[1][1]),
            width: Math.abs(box[1][0] - box[0][0]), height: Math.abs(box[1][1] - box[0][1]),
          }}
        />
      )}
      {hover && (
        <div
          className="pointer-events-none absolute z-10 max-w-72 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm"
          style={{ left: Math.min(hover.x + 12, size.w - 200), top: hover.y + 12 }}
        >
          <span className="font-medium">{[hover.p.artist, hover.p.title].filter(Boolean).join(" – ") || hover.p.id}</span>
          {pointInfo(hover.p) && <span className="block tabular-nums">{pointInfo(hover.p)}</span>}
          {hover.p.tags.length > 0 && <span className="block text-muted-foreground">{hover.p.tags.join(", ")}</span>}
        </div>
      )}
    </div>
  );
}

export function SpectrumView() {
  const { jobs, start, finished } = useJobs();
  const [mode, setMode] = useState<SpectrumMap["mode"]>("sound");
  const [kind, setKind] = useState<"" | "digital" | "vinyl">("");
  const [highlight, setHighlight] = useState("");
  const [bpmMin, setBpmMin] = useState("");
  const [bpmMax, setBpmMax] = useState("");
  const [view, setView] = useState<View>(HOME);
  const [ids, setIds] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<{ track: LibraryTrack; scope: "library" | "inbox" } | null>(null);
  const [release, setRelease] = useState<string | null>(null);
  const map = useJson<SpectrumMap>(`/api/sound/map?mode=${mode}`, 0, [finished]);
  const vinyl = useJson<Vinyl>("/api/vinyl", 0, [finished]);
  const data = map.data?.mode === mode ? map.data : null;

  // Lay out each mode once per visit; the engine only recomputes when its inputs changed.
  const asked = useRef(new Set<string>());
  const mapping = jobs.map?.status === "running";
  useEffect(() => {
    if (mapping || asked.current.has(mode)) return;
    asked.current.add(mode);
    start("map", mode);
  }, [mode, mapping, start]);

  const points = useMemo(() => (data?.points ?? []).filter((p) => (!kind || p.kind === kind) && inBpm(p, bpmMin, bpmMax)), [data, kind, bpmMin, bpmMax]);
  const families = useMemo(() => data?.families ?? {}, [data]);
  const scale = bpmScale(bpmMin, bpmMax);
  const [lo, hi] = scale;
  const colour = useMemo(
    () => (p: SpectrumPoint) => (highlight === BY_BPM ? colourBy(p, "bpm", [lo, hi]) : highlight === BY_ENERGY ? colourBy(p, "energy") : colourOf(p, families, highlight || null)),
    [families, highlight, lo, hi],
  );
  const selectedIds = useMemo(() => new Set(ids), [ids]);
  const selected = useMemo(() => points.filter((p) => selectedIds.has(p.id)), [points, selectedIds]);
  const allTags = Object.values(data?.tags ?? {}).flat();
  const item = vinyl.data?.items.find((i) => i.id === release) ?? null;

  const open = async (p: SpectrumPoint) => {
    if (p.kind === "vinyl") return setRelease(p.release!);
    const full = p.scope === "library" ? ((await (await fetch(`/api/library?id=${encodeURIComponent(p.id)}&limit=1`)).json()) as LibraryPage).tracks[0] : null;
    const { artist, title, bpm, key, rbId, myTags, rating, pending } = p;
    setSheet({ track: full ?? { id: p.id, artist: artist ?? undefined, title: title ?? undefined, bpm: Number(bpm) || null, key, rbId, myTags, rating, pending }, scope: p.scope === "inbox" ? "inbox" : "library" });
  };
  const onPending = (id: string, pending: QueueEntry | undefined) => {
    setSheet((s) => (s?.track.id === id ? { ...s, track: { ...s.track, pending } } : s));
    map.reload();
  };

  // Digital tracks go to the Rekordbox queue, vinyl tracks into their record's note; tracks that have the tag already are left alone.
  const addTag = async (tag: string, rivals: string[]) => {
    const todo = selected.filter((p) => !p.tags.includes(tag));
    const digital = todo.filter((p) => p.rbId);
    const skipped = todo.filter((p) => p.kind === "digital" && !p.rbId).length;
    const changes = digital.map((p) => [p.rbId!, toggleTag({ myTags: p.myTags ?? [], rating: p.rating ?? 0 }, p.pending, tag, rivals).send] as const);
    const records = Map.groupBy(todo.filter((p) => p.kind === "vinyl"), (p) => p.release!);
    setBusy(true);
    const failed: string[] = [];
    for (let i = 0; i < changes.length; i += 1000) {
      const r = await send<{ error?: string }>("/api/rekordbox/queue", Object.fromEntries(changes.slice(i, i + 1000)));
      if (!r.ok) failed.push(r.data.error ?? "Could not queue");
    }
    for (const [rid, pts] of records) {
      const note = vinyl.data?.items.find((x) => x.id === rid)?.note ?? {};
      const tracks = { ...note.tracks };
      for (const p of pts) tracks[p.position!] = { ...tracks[p.position!], tags: withTag(tracks[p.position!]?.tags ?? [], tag, rivals) };
      const r = await send<{ error?: string }>("/api/vinyl/note", { id: rid, note: { ...note, tracks } }, "PUT");
      if (!r.ok) failed.push(r.data.error ?? "Could not save");
    }
    setBusy(false);
    map.reload();
    vinyl.reload();
    if (failed.length) return toast.error(`Could not add ${tag} everywhere`, { description: failed.slice(0, 3).join("\n") });
    const done = digital.length + [...records.values()].flat().length;
    toast.success(`${tag} added to ${plural(done, "track")}`, {
      description: [digital.length ? "Digital tracks are queued for Rekordbox" : "", skipped ? `${skipped} not in Rekordbox, skipped` : ""].filter(Boolean).join(" · ") || undefined,
    });
  };

  return (
    <div className="mx-auto flex h-[calc(100dvh-48px)] max-w-6xl flex-col gap-4 px-4 py-6 max-md:h-[calc(100dvh-104px-env(safe-area-inset-bottom))] md:px-10 md:py-10">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Spectrum</h1>
        <p className="text-sm text-muted-foreground tabular-nums">
          {data ? `${plural(points.length, "track")} ${mode === "sound" ? "by sound" : "by tags"}` : "Loading…"}
          {mapping && " · updating map…"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Map by" className="flex gap-1">
          {MODES.map(([m, label]) => (
            <Button key={m} size="sm" variant={mode === m ? "secondary" : "ghost"} aria-pressed={mode === m} onClick={() => { setMode(m); setIds([]); setView(HOME); }}>
              {label}
            </Button>
          ))}
        </div>
        <div role="group" aria-label="Show" className="flex gap-1">
          {KINDS.map(([k, label]) => (
            <Button key={label} size="sm" variant={kind === k ? "secondary" : "ghost"} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {label}
            </Button>
          ))}
        </div>
        <FilterSelect label="Colour" value={highlight} onChange={setHighlight} items={{ [ALL]: "Colour by family", [BY_BPM]: "Colour by BPM", [BY_ENERGY]: "Colour by energy", ...Object.fromEntries(allTags.map((t) => [t, t])) }} />
        <div role="group" aria-label="BPM range" className="flex items-center gap-1 text-sm text-muted-foreground">
          <Input type="number" inputMode="decimal" min={60} max={200} aria-label="Lowest BPM" placeholder="BPM" className="h-8 w-20" value={bpmMin} onChange={(e) => setBpmMin(e.target.value)} />
          –
          <Input type="number" inputMode="decimal" min={60} max={200} aria-label="Highest BPM" placeholder="BPM" className="h-8 w-20" value={bpmMax} onChange={(e) => setBpmMax(e.target.value)} />
        </div>
        <Button variant="ghost" size="sm" className="ml-auto" disabled={view === HOME} onClick={() => setView(HOME)}>
          <RotateCcw /> Reset zoom
        </Button>
      </div>

      {data && !data.points.length ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
          <AudioWaveform className="size-8 text-muted-foreground" />
          {mode === "sound" ? (
            <>
              <div>
                <p className="font-medium">Nothing analysed yet</p>
                <p className="text-sm text-muted-foreground">
                  Run <code className="font-mono text-[13px]">make audio</code> once, then Analyse to place your tracks by how they sound.
                </p>
              </div>
              <Button disabled={jobs.analyze?.status === "running"} onClick={() => start("analyze")}>Analyse</Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No tagged tracks yet. Tag tracks in the Library or on Vinyl to place them by their tags.</p>
          )}
        </div>
      ) : (
        <MapCanvas points={points} colour={colour} selected={selectedIds} view={view} setView={setView} onOpen={open} onSelect={(s) => { setIds(s); setAdding(false); }} />
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {highlight === BY_BPM || highlight === BY_ENERGY ? (
          <span className="inline-flex items-center gap-1.5">
            {highlight === BY_BPM ? scale[0] : "e1"}
            <span className="inline-block h-1.5 w-16 rounded-full" style={{ background: "linear-gradient(to right, hsl(220 80% 55%), hsl(110 80% 55%), hsl(0 80% 55%))" }} />
            {highlight === BY_BPM ? `${scale[1]} BPM` : "e5"}
          </span>
        ) : (
          <>
            {Object.entries(families).map(([f, { color }]) => (
              <span key={f} className="inline-flex items-center gap-1.5"><FamilyDot color={color} label={f} />{f}</span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-1.5 rounded-full" style={{ backgroundColor: GREY }} />no family
            </span>
          </>
        )}
        <span className="ml-auto max-sm:hidden">Scroll to zoom · drag to pan · shift-drag to select</span>
      </div>

      {selected.length > 0 && (
        <div className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-xl space-y-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur md:bottom-6">
          <div className="flex items-center gap-2 text-sm">
            <span className="tabular-nums">{selected.length} selected</span>
            <span className="text-muted-foreground">·</span>
            <Button size="sm" variant="ghost" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add tag…</Button>
            <AddToSet ids={selected.filter((p) => p.scope === "library").map((p) => p.id)} />
            <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label="Clear selection" onClick={() => setIds([])}>
              <X />
            </Button>
          </div>
          {adding && <TagChips compact vocab={data?.tags ?? {}} sets={data?.tagSets ?? DEFAULT_TAG_SETS} on={[]} families={families} disabled={busy} onToggle={addTag} />}
        </div>
      )}

      <LibraryTrackSheet
        track={sheet?.track ?? null}
        scope={sheet?.scope}
        open={!!sheet}
        onOpenChange={(o) => !o && setSheet(null)}
        tags={data?.tags ?? null}
        tagSets={data?.tagSets ?? DEFAULT_TAG_SETS}
        families={families}
        onPending={onPending}
      />
      <Sheet open={!!item} onOpenChange={(o) => !o && setRelease(null)}>
        <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl" initialFocus={false}>
          {item && <VinylDetail key={item.id} item={item} tags={vinyl.data?.tags ?? {}} sets={vinyl.data?.tagSets ?? DEFAULT_TAG_SETS} reload={() => { vinyl.reload(); map.reload(); }} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
