"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Fingerprint } from "@/components/fingerprint";
import { VinylLabel } from "@/components/vinyl-label";
import { useJson } from "@/lib/client";
import { plural } from "@/lib/utils";
import { trackGlyph, type Compass } from "@/lib/fingerprint";
import { labelSlots } from "@/lib/labels";
import { usePrintQueue, useStored } from "@/lib/print-queue";
import type { Family, Vinyl } from "@/lib/types";
import { cn } from "@/lib/utils";

const VARIANTS: [string, string[], number?][] = [
  ["pure techno", ["techno"], 130],
  ["pure house", ["house"], 122],
  ["pure electro", ["electro"], 128],
  ["pure trance", ["trance"], 138],
  ["dub techno", ["techno", "dub", "e3"], 124],
  ["dub house", ["house", "dub", "e2"], 120],
  ["house × techno", ["house", "techno", "e4"], 126],
  ["dark", ["techno", "dark", "e3"], 128],
  ["neutral", ["techno", "neutral", "e3"], 128],
  ["bright", ["techno", "bright", "e3"], 128],
  ["e1", ["house", "e1"], 118],
  ["e3", ["house", "e3"], 118],
  ["e5", ["house", "e5"], 118],
  ["opener", ["house", "deep", "opener"], 100],
  ["closer", ["techno", "closer"], 150],
  ["intro + outro bars", ["techno", "minimal", "long intro", "long outro"], 132],
];
const SIZES = [10, 14, 18];

/** One A4 of glyph variants at 10, 14 and 18 mm, to judge print readability. */
function TestSheet({ compass, families, colour }: { compass: Compass; families: Family[]; colour: boolean }) {
  const colours = colour ? Object.fromEntries(families.map((f) => [f.name, f.color])) : undefined;
  return (
    <div className="bg-white text-black shadow-sm ring-1 ring-border print:shadow-none print:ring-0"
      style={{ width: "210mm", height: "297mm", padding: "12mm", display: "grid", gridTemplateColumns: "1fr 1fr", gridAutoRows: "34mm", columnGap: "8mm", alignContent: "start" }}>
      {VARIANTS.map(([name, tags, bpm]) => (
        <div key={name} style={{ display: "flex", alignItems: "center", gap: "4mm", borderBottom: "0.2mm solid #ccc" }}>
          <span style={{ width: "26mm", fontSize: "3mm", fontWeight: 700 }}>{name}</span>
          {SIZES.map((s) => <Fingerprint key={s} glyph={trackGlyph(tags, bpm)} compass={compass} size={s} print colours={colours} />)}
        </div>
      ))}
    </div>
  );
}

/** A4 sheets of Avery L7160 labels for the queued records; the browser prints or saves them as PDF. With `test`, one
 * sheet of fingerprint variants instead. */
export function VinylPrint({ test = false }: { test?: boolean }) {
  const { data, reload } = useJson<Vinyl>("/api/vinyl");
  const [queue, setQueue] = usePrintQueue();
  const [startRaw, setStart] = useStored("crate.printStart", "1");
  const [colourRaw, setColour] = useStored("crate.printColour", "");
  const start = Number(startRaw) || 1, colour = colourRaw === "1";
  const items = (data?.items ?? []).filter((i) => queue.includes(i.id));
  const slots = labelSlots(items.length, start);
  const pages = slots.length ? slots[slots.length - 1].page + 1 : 0;
  const todo = items.filter((i) => !i.tracks).map((i) => i.id).join(",");

  // Labels list the tracks per side, so fetch missing tracklists once (the engine caches them).
  useEffect(() => {
    if (!todo) return;
    (async () => {
      for (const id of todo.split(",")) await fetch(`/api/discogs/release/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      reload();
    })();
  }, [todo, reload]);

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:px-10 md:py-10 print:gap-0 print:p-0">
      <style>{"@page { size: A4; margin: 0 }"}</style>
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link href="/vinyl" className={buttonVariants({ variant: "ghost", size: "sm" })}><ArrowLeft /> Vinyl</Link>
        {!test && (
          <>
            <span className="text-sm text-muted-foreground tabular-nums">{plural(items.length, "label")} · {plural(pages, "sheet")}</span>
            <label className="flex items-center gap-2 text-sm">
              Start at label
              <Input type="number" min={1} max={21} className="h-8 w-16" value={start} onChange={(e) => setStart(String(Math.min(21, Math.max(1, Number(e.target.value) || 1))))} />
            </label>
          </>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-foreground" checked={colour} onChange={(e) => setColour(e.target.checked ? "1" : "")} /> Colour
        </label>
        <div className="ml-auto flex gap-2">
          {!test && <Button variant="ghost" size="sm" disabled={!queue.length} onClick={() => setQueue([])}>Clear queue</Button>}
          <Button size="sm" disabled={!test && !items.length} onClick={() => window.print()}><Printer /> Print</Button>
        </div>
      </div>
      {test && data && (data.compass
        ? <TestSheet compass={data.compass} families={data.families} colour={colour} />
        : <p className="text-sm text-muted-foreground">Run <code>uv run crate compass</code> first.</p>)}
      {!test && Array.from({ length: pages }, (_, p) => (
        <div key={p} className={cn("relative bg-white shadow-sm ring-1 ring-border print:shadow-none print:ring-0", p < pages - 1 && "break-after-page")} style={{ width: "210mm", height: "297mm" }}>
          {items.map((it, i) => slots[i].page === p && (
            <div key={it.id} style={{ position: "absolute", left: `${slots[i].x}mm`, top: `${slots[i].y}mm` }}>
              <VinylLabel item={it} families={data!.families} compass={data!.compass} colour={colour} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
