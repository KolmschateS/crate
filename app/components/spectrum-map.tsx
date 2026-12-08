"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AudioWaveform, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ALL, FilterSelect, LibraryTrackSheet } from "@/components/library";
import { useJobs } from "@/components/jobs";
import { AddToPlaylist } from "@/components/add-to-playlist";
import { FamilyDot, TagChips } from "@/components/tag-editor";
import { Detail as VinylDetail } from "@/components/vinyl";
import { send, useJson } from "@/lib/client";
import { plural } from "@/lib/utils";
import { COLOR_HEX, toggleTag, withTag } from "@/lib/rekordbox";
import { GREY, bpmScale, colourBy, colourOf, fitCam, inBox, inBpm, pick, pointInfo, nearest, project, projectAll, setLine, spreadLabels, toScreen, zOf, zTicks, zoomAt, type Cam, type View, type ZBy } from "@/lib/spectrum";
import type { SetsPage } from "@/lib/sets";
import type { LibraryPage, LibraryTrack, QueueEntry, SpectrumMap, SpectrumPoint, Vinyl } from "@/lib/types";
import { cn } from "@/lib/utils";

const HOME: View = { k: 1, x: 0, y: 0 };
const CAM: Cam = { yaw: -0.6, pitch: 1, k: 1 };
const HEIGHTS = { [ALL]: "Height: BPM", energy: "Height: energy", rating: "Height: rating" };
const MODES = [["sound", "By sound"], ["tags", "By tags"]] as const;
const KINDS = [["digital", "Digital"], ["vinyl", "Vinyl"], ["", "Both"]] as const;
// Colour-by values that are not tags.
const BY_BPM = "__bpm", BY_ENERGY = "__energy";
type Corner = [number, number];

/** The map itself: dots on a retina canvas; wheel zooms, drag pans, shift+drag box-selects, click opens, hover names.
 * With a camera (3D) drag turns and tilts, height comes from `z`, and box-select is off. A set's line runs on top. */
function MapCanvas({
  points, colour, selected, view, setView, cam, setCam, z, ticks, line, onOpen, onSelect,
}: {
  points: SpectrumPoint[];
  colour: (p: SpectrumPoint) => [string, number];
  selected: Set<string>;
  view: View;
  setView: React.Dispatch<React.SetStateAction<View>>;
  cam: Cam | null;
  setCam: React.Dispatch<React.SetStateAction<Cam | null>>;
  z: (p: SpectrumPoint) => number | null;
  ticks: [number, string][];
  line: { n: number; p: SpectrumPoint }[];
  onOpen: (p: SpectrumPoint) => void;
  onSelect: (ids: string[]) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ p: SpectrumPoint; x: number; y: number } | null>(null);
  const [box, setBox] = useState<[Corner, Corner] | null>(null);
  const drag = useRef<{ start: Corner; pan: Corner; moved: boolean; shift: boolean; cam: Cam | null } | null>(null);
  const is3d = !!cam;
  const projected = useMemo(() => (cam && size.w ? projectAll(points, z, cam, size.w, size.h) : []), [points, z, cam, size]);
  // Entering 3D (or resetting it): zoom so the cloud fills the canvas.
  useEffect(() => {
    if (cam === CAM && size.w) setCam(fitCam(points, z, CAM, size.w, size.h));
  }, [cam, size, points, z, setCam]);
  const stops = useMemo(
    () => spreadLabels(line.map(({ n, p }) => {
      const [x, y] = cam ? project(p, z(p) ?? 0, cam, size.w, size.h) : toScreen(p, view, size.w, size.h);
      return { n, p, x, y };
    }), 9), // 8 px circles, 2 px apart
    [line, z, cam, view, size],
  );

  useEffect(() => {
    const c = ref.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(c);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const f = Math.exp(-e.deltaY * 0.002);
      if (is3d) setCam((v) => v && { ...v, k: Math.min(8, Math.max(0.5, v.k * f)) });
      else setView((v) => zoomAt(v, e.clientX - r.left, e.clientY - r.top, f));
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      c.removeEventListener("wheel", onWheel);
    };
  }, [setView, setCam, is3d]);

  useEffect(() => {
    const c = ref.current;
    if (!c || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const fg = getComputedStyle(c).color;
    const dot = (x: number, y: number, r: number, col: string, alpha: number, sel: boolean) => {
      if (x < -r || y < -r || x > size.w + r || y > size.h + r) return;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fill();
      if (sel) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = fg;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    };
    if (cam) {
      // Floor grid and the height axis with its labels, faint.
      const seg = (a: [number, number, number], b: [number, number, number]) => {
        const [x0, y0] = project({ x: a[0], y: a[1] }, a[2], cam, size.w, size.h);
        const [x1, y1] = project({ x: b[0], y: b[1] }, b[2], cam, size.w, size.h);
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
      };
      ctx.globalAlpha = 0.12;
      ctx.strokeStyle = fg;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        seg([t, 0, 0], [t, 1, 0]);
        seg([0, t, 0], [1, t, 0]);
      }
      ctx.stroke();
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      seg([0, 0, 0], [0, 0, 1]);
      ctx.stroke();
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = fg;
      ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
      ctx.textBaseline = "middle";
      for (const [t, label] of ticks) {
        const [x, y] = project({ x: 0, y: 0 }, t, cam, size.w, size.h);
        ctx.fillRect(x - 2, y, 4, 1);
        ctx.fillText(label, x + 5, y);
      }
      // Far to near; nearer dots larger and stronger, tracks without a height grey on the floor.
      const [d0, d1] = [projected[0]?.d ?? 0, projected.at(-1)?.d ?? 0];
      const r = Math.min(4.5, 2.25 + Math.log2(cam.k) * 0.5);
      for (const { p, x, y, d, f } of projected) {
        const [col, alpha] = z(p) == null ? [GREY, 0.15] : colour(p);
        dot(x, y, Math.max(1, r * f), col, alpha * (0.4 + (0.6 * (d - d0)) / (d1 - d0 || 1)), selected.has(p.id));
      }
    } else {
      const r = Math.min(4.5, 2.25 + Math.log2(view.k) * 0.5);
      // Faint dots first, so the coloured ones sit on top.
      const drawn = points.map((p) => [p, ...colour(p)] as const).sort((a, b) => a[2] - b[2]);
      for (const [p, col, alpha] of drawn) {
        const [x, y] = toScreen(p, view, size.w, size.h);
        dot(x, y, r, col, alpha, selected.has(p.id));
      }
    }
    if (stops.length) {
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = fg;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.beginPath();
      stops.forEach(({ x, y }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.font = "600 10px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const bg = getComputedStyle(document.body).backgroundColor;
      for (const { n, x, y, lx, ly } of stops) {
        ctx.fillStyle = fg;
        if (lx !== x || ly !== y) {
          // A label moved off a crowded spot: a leader to its stop.
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(lx, ly);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 2.5, 0, 2 * Math.PI);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(lx, ly, 8, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillStyle = bg;
        ctx.fillText(String(n), lx, ly + 0.5);
      }
    }
  }, [points, colour, selected, view, size, cam, projected, z, ticks, stops]);

  const at = (e: React.PointerEvent): Corner => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  // A set's numbers first, then the dot under the cursor.
  const find = ([x, y]: Corner) => pick(stops.map((s) => ({ ...s, x: s.lx, y: s.ly })), x, y, 9)?.p ?? (cam ? (pick(projected, x, y)?.p ?? null) : nearest(points, x, y, view, size.w, size.h));

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border">
      <canvas
        ref={ref}
        role="img"
        aria-label={`Map of ${plural(points.length, "track")}; ${cam ? "scroll to zoom, drag to turn" : "scroll to zoom, drag to pan, shift-drag to select"}`}
        className={cn("absolute inset-0 size-full touch-none text-foreground", hover ? "cursor-pointer" : "cursor-grab")}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { start: at(e), pan: [view.x, view.y], moved: false, shift: e.shiftKey && !cam, cam };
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
          if (d.cam) {
            const { yaw, pitch } = d.cam;
            setCam({ ...d.cam, yaw: yaw + (x - d.start[0]) * 0.01, pitch: Math.min(Math.PI / 2, Math.max(0, pitch - (y - d.start[1]) * 0.01)) });
          } else if (d.shift) setBox([d.start, [x, y]]);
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
  const [cam, setCam] = useState<Cam | null>(null);
  const [zBy, setZBy] = useState<ZBy>("bpm");
  const [setId, setSetId] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<{ track: LibraryTrack; scope: "library" | "inbox" } | null>(null);
  const [release, setRelease] = useState<string | null>(null);
  const map = useJson<SpectrumMap>(`/api/sound/map?mode=${mode}`, 0, [finished]);
  const vinyl = useJson<Vinyl>("/api/vinyl", 0, [finished]);
  const sets = useJson<SetsPage>("/api/sets");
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
  const z = useMemo(() => (p: SpectrumPoint) => zOf(p, zBy, [lo, hi]), [zBy, lo, hi]);
  const ticks = useMemo(() => zTicks(zBy, [lo, hi]), [zBy, lo, hi]);
  const gig = sets.data?.sets[setId];
  const line = useMemo(() => (gig ? setLine(gig.tracks, points) : { stops: [], skipped: [] }), [gig, points]);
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
        <FilterSelect label="Show set" value={setId} onChange={setSetId} items={{ [ALL]: "No set", ...Object.fromEntries(Object.entries(sets.data?.sets ?? {}).map(([id, s]) => [id, s.name])) }} />
        <div role="group" aria-label="View" className="ml-auto flex gap-1">
          <Button size="sm" variant={cam ? "ghost" : "secondary"} aria-pressed={!cam} onClick={() => setCam(null)}>2D</Button>
          <Button size="sm" variant={cam ? "secondary" : "ghost"} aria-pressed={!!cam} onClick={() => setCam((c) => c ?? CAM)}>3D</Button>
        </div>
        {cam && <FilterSelect label="Height" value={zBy === "bpm" ? "" : zBy} onChange={(v) => setZBy((v || "bpm") as ZBy)} items={HEIGHTS} />}
        <Button variant="ghost" size="sm" disabled={cam ? cam === CAM : view === HOME} onClick={() => (cam ? setCam(CAM) : setView(HOME))}>
          <RotateCcw /> {cam ? "Reset view" : "Reset zoom"}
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
        <MapCanvas points={points} colour={colour} selected={selectedIds} view={view} setView={setView} cam={cam} setCam={setCam} z={z} ticks={ticks} line={line.stops} onOpen={open} onSelect={(s) => { setIds(s); setAdding(false); }} />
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
              <span key={f} className="inline-flex items-center gap-1.5"><FamilyDot color={COLOR_HEX[color]} label={f} />{f}</span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-1.5 rounded-full" style={{ backgroundColor: GREY }} />no family
            </span>
          </>
        )}
        <span className="ml-auto max-sm:hidden">{cam ? "Scroll to zoom · drag to turn · select in 2D" : "Scroll to zoom · drag to pan · shift-drag to select"}</span>
      </div>
      {line.skipped.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Not on the map:{" "}
          {line.skipped.map(({ n, id }) => {
            const t = sets.data?.tracks[id];
            return `${n} ${[t?.artist, t?.title].filter(Boolean).join(" – ") || id}`;
          }).join(" · ")}
        </p>
      )}

      {selected.length > 0 && (
        <div className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-xl space-y-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur md:bottom-6">
          <div className="flex items-center gap-2 text-sm">
            <span className="tabular-nums">{selected.length} selected</span>
            <span className="text-muted-foreground">·</span>
            <Button size="sm" variant="ghost" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add tag…</Button>
            <AddToPlaylist ids={selected.filter((p) => p.scope === "library").map((p) => p.id)} />
            <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label="Clear selection" onClick={() => setIds([])}>
              <X />
            </Button>
          </div>
          {adding && <TagChips compact vocab={data?.tags ?? {}} sets={data?.tagSets ?? {}} on={[]} families={families} disabled={busy} onToggle={addTag} />}
        </div>
      )}

      <LibraryTrackSheet
        track={sheet?.track ?? null}
        scope={sheet?.scope}
        open={!!sheet}
        onOpenChange={(o) => !o && setSheet(null)}
        tags={data?.tags ?? null}
        tagSets={data?.tagSets ?? {}}
        families={families}
        onPending={onPending}
      />
      <Sheet open={!!item} onOpenChange={(o) => !o && setRelease(null)}>
        <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl" initialFocus={false}>
          {item && <VinylDetail key={item.id} item={item} tags={vinyl.data?.tags ?? {}} sets={vinyl.data?.tagSets ?? {}} families={vinyl.data?.families ?? []} keys={vinyl.data?.keys ?? {}} reload={() => { vinyl.reload(); map.reload(); }} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
