"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Search } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useJobs } from "@/components/jobs";
import { send, useJson } from "@/lib/client";
import { plural } from "@/lib/utils";
import { formatSize, groupImports, pickedSize, toggleAll, type ImportFile } from "@/lib/imports";
import type { Settings } from "@/lib/server/config";

type Moved = { moved: { from: string; to: string }[]; failed: { path: string; error: string }[]; error?: string };

const day = (mtime: number) => new Date(mtime * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Audio files and zips in Downloads, grouped by folder; the picked ones move into Crate's Imports folder, then Scan runs. */
export function ImportSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { start } = useJobs();
  const { data, error } = useJson<{ files: ImportFile[] }>(open ? "/api/import" : null);
  const settings = useJson<Settings>("/api/settings").data;
  const dest = settings?.imports ?? "~/Music/Crate/Imports";
  const from = (settings?.importFrom ?? ["~/Downloads"]).join(", ");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [moving, setMoving] = useState(false);
  const files = useMemo(() => data?.files ?? [], [data]);
  const groups = useMemo(() => groupImports(files, q), [files, q]);
  const total = files.reduce((n, f) => n + f.size, 0);

  const move = async () => {
    setConfirm(false);
    setMoving(true);
    const r = await send<Moved>("/api/import", { paths: [...picked] });
    setMoving(false);
    if (!r.ok) return void toast.error("Could not move the files", { description: r.data.error });
    const { moved, failed } = r.data;
    const description = failed.length ? [`${plural(failed.length, "item")} not moved`, ...failed.slice(0, 3).map((f) => f.error)].join("\n") : undefined;
    toast[failed.length ? "warning" : "success"](`Moved ${plural(moved.length, "item")} · scanning…`, { description });
    setPicked(new Set());
    onOpenChange(false);
    if (moved.length) start("scan");
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="gap-1.5 border-b px-5 py-4 pr-12">
          <SheetTitle>Import from Downloads</SheetTitle>
          <SheetDescription>
            {data ? `${plural(files.length, "file")} · ${formatSize(total)}` : error ? "Could not list your downloads" : "Loading…"}
          </SheetDescription>
          <div className="relative mt-2">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label="Search downloads" placeholder="Search" className="border-transparent bg-muted/50 pl-8 shadow-none" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </SheetHeader>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {groups.map((g) => {
            const paths = g.files.map((f) => f.path);
            const n = paths.filter((p) => picked.has(p)).length;
            return (
              <section key={g.folder} className="space-y-1">
                <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={n === paths.length}
                    ref={(el) => { if (el) el.indeterminate = n > 0 && n < paths.length; }}
                    onChange={() => setPicked((p) => toggleAll(p, paths))}
                  />
                  <span className="truncate">{g.folder || "Downloads"}</span>
                  <span className="tabular-nums">{g.files.length}</span>
                </label>
                {g.files.map((f) => (
                  <label key={f.path} className="flex items-center gap-2 rounded-md py-1 pl-6 text-sm hover:bg-muted/50">
                    <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={picked.has(f.path)} onChange={() => setPicked((p) => toggleAll(p, [f.path]))} />
                    <span className="min-w-0 flex-1 truncate" title={f.path}>{f.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatSize(f.size)} · {day(f.mtime)}</span>
                  </label>
                ))}
              </section>
            );
          })}
          {data && !groups.length && (
            <p className="py-10 text-center text-sm break-words text-muted-foreground">
              {files.length ? "Nothing matches your search." : `No audio files or zips in ${from}.`}
            </p>
          )}
        </div>
        <SheetFooter className="border-t px-5 py-4">
          <Button disabled={!picked.size || moving} onClick={() => setConfirm(true)}>
            Move {plural(picked.size, "item")} to Crate
            {picked.size > 0 && <span className="text-xs opacity-70 tabular-nums">{formatSize(pickedSize(files, picked))}</span>}
          </Button>
        </SheetFooter>
      </SheetContent>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move {plural(picked.size, "item")}?</AlertDialogTitle>
            <AlertDialogDescription>
              They move out of Downloads into {dest}, where Scan unzips zips and checks the tracks.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={move}>Move</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
}
