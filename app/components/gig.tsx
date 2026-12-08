"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useJobs } from "@/components/jobs";
import type { Playlists } from "@/components/playlists";
import { send } from "@/lib/client";
import { plural } from "@/lib/utils";
import { formatCurve, gigOps, parseCurve, sectionsFor, type GigConstraints, type GigRow } from "@/lib/gig";
import { tmpId } from "@/lib/playlists";
import { SECTIONS } from "@/lib/sets";

export type GigBuilt = { ok?: boolean; id: string; rows: GigRow[]; name: string; date: string; note?: string; error?: string };

/** Plans the gig for playlist folder `id` with the engine (an existing folder: again around its locked tracks). */
export async function planGig(constraints: GigConstraints, description: string | undefined, id: string) {
  const r = await send<GigBuilt>("/api/gig", { constraints, id, ...(description !== undefined ? { description } : {}) });
  if (!r.ok) toast.error("Could not plan the gig", { description: r.data.error });
  return r.ok ? r.data : null;
}

/** After the ops are queued: how many tracks, and those Rekordbox does not have yet (left out). */
export function announcePlan(b: GigBuilt) {
  const skipped = b.rows.filter((r) => !r.rbId);
  toast.success(`Planned ${plural(b.rows.length - skipped.length, "track")}`, { description: b.note || undefined });
  if (skipped.length) {
    const names = skipped.slice(0, 5).map((r) => [r.artist, r.title].filter(Boolean).join(" – ") || r.id);
    toast.warning(`${plural(skipped.length, "track")} not in Rekordbox yet, skipped`, { description: names.join("; "), duration: 12000 });
  }
}

/** "New playlist from description" (the tree and the set view): plans the gig into a new `02 Gigs/<date> <name>`. */
export function NewGigSheet({ pl, open, onOpenChange, onCreated }: {
  pl: Playlists; open: boolean; onOpenChange: (o: boolean) => void; onCreated: (folderId: string) => void;
}) {
  const plan = async (c: GigConstraints, description: string) => {
    const id = tmpId();
    const b = await planGig(c, description, id);
    if (!b || !(await pl.apply(gigOps(pl.view?.nodes ?? [], b, b.rows, id).ops))) return false;
    announcePlan(b);
    onOpenChange(false);
    onCreated(id);
    return true;
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>New playlist from description</SheetTitle>
        </SheetHeader>
        <div className="px-4 pb-6"><DescribeGig onPlan={plan} /></div>
      </SheetContent>
    </Sheet>
  );
}

/** The description form: Claude turns it into constraints the DJ checks before the gig is planned. */
export function DescribeGig({ onPlan }: { onPlan: (c: GigConstraints, description: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [closed, setClosed] = useState<string | null>(null);
  const { jobs, start } = useJobs();
  const job = jobs.gigparse;
  const result = job?.status === "done" && job.id !== closed ? (job.result as { constraints?: GigConstraints; given?: string[] }) : undefined;
  const parsed = result?.constraints;
  return (
    <section className="space-y-2">
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) start("gigparse", text.trim()); }}>
        <Textarea aria-label="Gig description" placeholder="e.g. 1h15 opening at Spatkauf on 20 December, deep and dubby from 122 to 127, no vocals, like my last Spatkauf gig"
          className="min-h-16 text-sm" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={!text.trim() || job?.status === "running"}><Sparkles /> {job?.status === "running" ? "Reading…" : "Read with Claude"}</Button>
          <p className="text-xs text-muted-foreground">Claude gets this text, your tag names, your BPM range and past gig names and dates; no track names or files.</p>
        </div>
      </form>
      {job?.status === "running" && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Claude is reading your description; this takes 10–30 seconds.
        </p>
      )}
      {parsed && (
        <Constraints key={job!.id} initial={parsed} given={result.given ?? []} action="Plan playlist" icon={<Sparkles />}
          onSubmit={async (c) => { if (await onPlan(c, text.trim())) setClosed(job!.id); }} />
      )}
    </section>
  );
}

const list = (s: string) => s.split(",").map((t) => t.trim()).filter(Boolean);
/** "house:1, techno:0.5" -> {house: 1, techno: 0.5}; a bare tag weighs 1. */
const weights = (s: string) => Object.fromEntries(list(s).map((p) => [p.split(":")[0].trim(), Number(p.split(":")[1] ?? 1)]));

/** Edits planner constraints; the engine checks them and drops unknown tags again on build. `given`: the fields Claude read
 * from the description, marked as such. */
export function Constraints({ initial, given, action, icon, onSubmit }: {
  initial: GigConstraints; given?: string[]; action: string; icon?: React.ReactNode; onSubmit: (c: GigConstraints) => Promise<void>;
}) {
  const [c, setC] = useState(initial);
  const [bpmCurve, setBpmCurve] = useState(formatCurve(initial.bpm.curve));
  const [energyCurve, setEnergyCurve] = useState(formatCurve(initial.energy.curve));
  const [families, setFamilies] = useState(Object.entries(initial.families).map(([t, w]) => `${t}:${w}`).join(", "));
  const [include, setInclude] = useState(initial.styles.include.join(", "));
  const [avoid, setAvoid] = useState(initial.styles.avoid.join(", "));
  const [busy, setBusy] = useState(false);
  const [bc, ec] = [parseCurve(bpmCurve), parseCurve(energyCurve)];
  const num = (v: string) => Number(v) || 0;
  const submit = async () => {
    setBusy(true);
    const bpm = { start: c.bpm.start, end: c.bpm.end };
    await onSubmit({
      ...c, bpm: bc?.length ? { ...bpm, curve: bc } : bpm, energy: { curve: ec ?? [] }, families: weights(families),
      styles: { include: list(include), avoid: list(avoid) },
    });
    setBusy(false);
  };
  const field = "flex min-w-0 flex-col gap-1 text-xs text-muted-foreground";
  const ph = "h-8 placeholder:italic placeholder:text-muted-foreground/60";
  const label = (text: string, key: string) => (
    <span>{text}{given?.includes(key) && <span className="ml-1 text-primary">· from your description</span>}</span>
  );
  return (
    <form className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label className={field}>{label("Name", "name")}<Input className="h-8" maxLength={100} value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
      <label className={field}>{label("Date", "date")}<Input className="h-8" type="date" value={c.date ?? ""} onChange={(e) => setC({ ...c, date: e.target.value || undefined })} /></label>
      <label className={field}>{label("Minutes", "durationMin")}<Input className="h-8" type="number" min={10} max={360} value={c.durationMin}
        onChange={(e) => setC({ ...c, durationMin: num(e.target.value), sections: sectionsFor(num(e.target.value), c.sections) })} /></label>
      <label className={field}>{label("Sounds like (past gig)", "reference")}<Input className={ph} placeholder="e.g. Spatkauf" maxLength={100} value={c.reference ?? ""} onChange={(e) => setC({ ...c, reference: e.target.value || undefined })} /></label>
      <label className={field}>{label("BPM start", "bpm")}<Input className="h-8" type="number" value={c.bpm.start} onChange={(e) => setC({ ...c, bpm: { ...c.bpm, start: num(e.target.value) } })} /></label>
      <label className={field}>{label("BPM end", "bpm")}<Input className="h-8" type="number" value={c.bpm.end} onChange={(e) => setC({ ...c, bpm: { ...c.bpm, end: num(e.target.value) } })} /></label>
      <label className={field}>{label("BPM curve (position:BPM)", "bpm")}<Input className={ph} aria-invalid={!bc} placeholder="e.g. 0:122, 0.5:124, 1:128" value={bpmCurve} onChange={(e) => setBpmCurve(e.target.value)} /></label>
      <label className={field}>{label("Energy curve (position:1–5)", "energy")}<Input className={ph} aria-invalid={!ec} placeholder="e.g. 0:2, 0.7:4, 1:3" value={energyCurve} onChange={(e) => setEnergyCurve(e.target.value)} /></label>
      <label className={field}>{label("Families (tag:weight)", "families")}<Input className={ph} placeholder="e.g. techno:1, house:0.5" value={families} onChange={(e) => setFamilies(e.target.value)} /></label>
      <label className={field}>{label("Styles to include", "styles")}<Input className={ph} placeholder="e.g. deep, dub" value={include} onChange={(e) => setInclude(e.target.value)} /></label>
      <label className={field}>{label("Styles to avoid", "styles")}<Input className={ph} placeholder="e.g. peak" value={avoid} onChange={(e) => setAvoid(e.target.value)} /></label>
      <label className="flex items-center gap-2 self-end pb-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={c.avoidVocals} onChange={(e) => setC({ ...c, avoidVocals: e.target.checked })} /> {label("No vocals", "avoidVocals")}
      </label>
      <fieldset className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
        <legend className="pb-1 text-xs text-muted-foreground">{label("Minutes per section", "sections")}</legend>
        {SECTIONS.map((s) => (
          <label key={s} className="flex flex-col gap-1 text-xs text-muted-foreground">{s}
            <Input className="h-8 w-20" type="number" min={0} value={c.sections[s]} onChange={(e) => setC({ ...c, sections: { ...c.sections, [s]: num(e.target.value) } })} />
          </label>
        ))}
      </fieldset>
      <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-4">
        <Button type="submit" size="sm" disabled={busy || !bc || !ec}>{icon ?? <RefreshCw />} {busy ? "Planning…" : action}</Button>
        {(!bc || !ec) && <span className="text-xs text-broken">Write curves as position:value, positions 0–1.</span>}
      </div>
    </form>
  );
}
