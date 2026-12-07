"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VinylLabel } from "@/components/vinyl-label";
import { plural, useJson } from "@/lib/client";
import { labelSlots } from "@/lib/labels";
import { usePrintQueue } from "@/lib/print-queue";
import type { Vinyl } from "@/lib/types";
import { cn } from "@/lib/utils";

/** A4 sheets of Avery L7160 labels for the queued records; the browser prints or saves them as PDF. */
export function VinylPrint() {
  const { data, reload } = useJson<Vinyl>("/api/vinyl");
  const [queue, setQueue] = usePrintQueue();
  const [start, setStart] = useState(1);
  const [colour, setColour] = useState(false);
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
        <span className="text-sm text-muted-foreground tabular-nums">{plural(items.length, "label")} · {plural(pages, "sheet")}</span>
        <label className="flex items-center gap-2 text-sm">
          Start at label
          <Input type="number" min={1} max={21} className="h-8 w-16" value={start} onChange={(e) => setStart(Math.min(21, Math.max(1, Number(e.target.value) || 1)))} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-foreground" checked={colour} onChange={(e) => setColour(e.target.checked)} /> Colour
        </label>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" disabled={!queue.length} onClick={() => setQueue([])}>Clear queue</Button>
          <Button size="sm" disabled={!items.length} onClick={() => window.print()}><Printer /> Print</Button>
        </div>
      </div>
      {Array.from({ length: pages }, (_, p) => (
        <div key={p} className={cn("relative bg-white shadow-sm ring-1 ring-border print:shadow-none print:ring-0", p < pages - 1 && "break-after-page")} style={{ width: "210mm", height: "297mm" }}>
          {items.map((it, i) => slots[i].page === p && (
            <div key={it.id} style={{ position: "absolute", left: `${slots[i].x}mm`, top: `${slots[i].y}mm` }}>
              <VinylLabel item={it} families={data!.families} styles={data!.tags.style ?? []} colour={colour} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
