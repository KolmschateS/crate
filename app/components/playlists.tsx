"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { send, useJson } from "@/lib/client";
import { plural } from "@/lib/utils";
import { addOps, addTargets, alreadyIn, blockedBy, copyToCratesOps, editQueue, trackDropOps, type Answer, type Dragged, type Op, type PlChange, type PlView } from "@/lib/playlists";
import type { Job, RekordboxWriteStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const RECENT = "crate.recentLists";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tracks without a Rekordbox content id cannot go in a playlist yet. */
export function warnSkipped(n?: number) {
  if (n) toast.warning(`${plural(n, "track")} not in Rekordbox yet`, { description: "Import them in Rekordbox and sync, then add them." });
}

/** The Rekordbox playlist tree and its edits: ops (guarded for locked and smart nodes), undo/redo per gesture, the change
 * list (dismiss one), recently deleted and the write. */
export function usePlaylists() {
  const [view, setView] = useState<PlView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changes, setChanges] = useState<PlChange[]>([]);
  const [writing, setWriting] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  // How many ops each gesture queued, so ⌘Z undoes a whole gesture (in one engine call).
  const batches = useRef<{ done: number[]; undone: number[] }>({ done: [], undone: [] });
  // Edits show at once and go to the engine in order; its answer (the new tree and change list) replaces the guess.
  const [edits] = useState(() => editQueue((v, c) => {
    if (v) setView(v);
    if (c) setChanges(c);
  }));
  useEffect(() => {
    // localStorage is only there in the browser, after the first render.
    try { setRecent(JSON.parse(localStorage.getItem(RECENT) ?? "[]")); } catch {} // eslint-disable-line react-hooks/set-state-in-effect
  }, []);

  const load = useCallback(async () => {
    const [v, c] = await Promise.all(["/api/playlists", "/api/playlists/changes"].map((u) => fetch(u, { cache: "no-store" }).catch(() => null)));
    const body = v ? await v.json().catch(() => ({})) : {};
    if (!v?.ok) return setError(body.error ?? "Playlists are not available.");
    setError(null);
    edits.reset(body, c?.ok ? ((await c.json()) as { changes: PlChange[] }).changes : undefined);
  }, [edits]);
  useEffect(() => { load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect

  /** One engine call; its error as a toast. */
  const call = async (url: string, body: unknown, what: string): Promise<Answer> => {
    const r = await send<Answer>(url, body);
    if (!r.ok) toast.error(`Could not ${what}`, { description: r.data.error });
    return { ...r.data, ok: r.ok };
  };

  const apply = async (ops: Op[]): Promise<boolean> => {
    const now = edits.current();
    if (!now || !ops.length) return false;
    const b = blockedBy(now.nodes, ops);
    if (b?.reason === "smart") {
      toast("Smart lists are read-only", { description: b.node.rules ?? "Rekordbox does not store their tracks." });
      return false;
    }
    if (b) {
      toast(`${b.node.name} is built by Crate`, {
        description: "Crate rebuilds it on every write; edit a copy in 04 Crates instead.",
        action: { label: "Make an editable copy", onClick: () => apply(copyToCratesOps(now.nodes, b.node.id)) },
      });
      return false;
    }
    for (const o of ops) {
      if (o.type !== "addTracks") continue;
      const list = now.nodes.find((n) => n.id === o.listId);
      const dupes = list ? alreadyIn(list.trackIds, o.trackIds) : [];
      if (dupes.length) toast.warning(`Already in ${list!.name} at #${dupes[0].position}${dupes.length > 1 ? ` (and ${dupes.length - 1} more)` : ""}`, { description: "Added again." });
    }
    const added = ops.flatMap((o) => (o.type === "addTracks" ? [o.listId] : []));
    if (added.length) {
      const next = [...new Set([...added.reverse(), ...recent])].slice(0, 20);
      setRecent(next);
      localStorage.setItem(RECENT, JSON.stringify(next));
    }
    const r = await edits.apply(ops, (o) => call("/api/playlists/ops", { ops: o }, "change the playlists"));
    if (r.ok) batches.current = { done: [...batches.current.done, r.ids?.length ?? ops.length], undone: [] };
    return r.ok;
  };

  /** Dropped tracks on list `listId` (index undefined: the end): add, ⌥-move or reorder. */
  const drop = (listId: string, d: Dragged, index: number | undefined, alt: boolean) => {
    warnSkipped(d.skipped);
    const now = edits.current();
    if (now && d.trackIds.length) apply(trackDropOps(now.nodes, listId, d, index, alt));
  };

  const step = async (back: boolean) => {
    const b = batches.current;
    const count = (back ? b.done : b.undone).at(-1) ?? 1;
    batches.current = back ? { done: b.done.slice(0, -1), undone: [...b.undone, count] } : { done: [...b.done, count], undone: b.undone.slice(0, -1) };
    await edits.run(() => call(`/api/playlists/${back ? "undo" : "redo"}`, { count }, back ? "undo" : "redo"));
  };
  /** Drops one queued change, wherever it is (a delete comes back). */
  const dismiss = async (id: string) => {
    batches.current = { done: [], undone: [] };
    await edits.run(() => call("/api/playlists/ops", { dismiss: id }, "undo that change"));
  };

  const write = async () => {
    const r = await send<Job & { error?: string }>("/api/playlists/write", {});
    if (!r.ok) return toast.error("Could not write the playlists", { description: r.data.error });
    setWriting(true);
    let job = r.data;
    while (job.status === "running") {
      await sleep(800);
      job = await (await fetch(`/api/jobs/${job.id}`, { cache: "no-store" })).json();
    }
    setWriting(false);
    batches.current = { done: [], undone: [] };
    if (job.status === "error") toast.error("Writing the playlists failed", { description: job.error });
    else toast.success("Playlists written to Rekordbox");
    load();
  };

  const pending = view?.pending ?? 0;
  const status = useJson<RekordboxWriteStatus>(pending ? "/api/rekordbox/status" : null, 5000).data;
  const wasRunning = useRef<boolean | null>(null);
  useEffect(() => {
    if (status?.running == null) return;
    const n = status.pendingPlaylistOps ?? pending;
    if (wasRunning.current && !status.running && n > 0) {
      toast(`Rekordbox closed — write ${plural(n, "change")} now?`, { duration: Infinity, action: { label: "Write", onClick: () => write() } });
    }
    wasRunning.current = status.running;
  }, [status?.running]); // eslint-disable-line react-hooks/exhaustive-deps

  return { view, error, changes, recent, writing, running: !!status?.running, apply, drop, undo: () => step(true), redo: () => step(false), dismiss, write, reload: load };
}
export type Playlists = ReturnType<typeof usePlaylists>;

/** "n changes for Rekordbox": the queued changes (undo any one), conflicts and the write. */
export function ChangesPanel({ pl }: { pl: Playlists }) {
  const n = pl.view?.pending ?? 0;
  const conflicts = pl.view?.conflicts ?? [];
  if (!n) return null;
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="gap-1.5" />}>
        {conflicts.length > 0 && <AlertTriangle className="text-amber-500" />}
        <span className="tabular-nums">{plural(n, "change")}</span> for Rekordbox
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3">
        {conflicts.length > 0 && (
          <ul className="space-y-1">
            {conflicts.map((c) => (
              <li key={c.id} className="flex items-start gap-2 rounded-md bg-amber-500/10 px-2 py-1.5 text-sm">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                <span className="min-w-0 flex-1">{c.label}<span className="block text-xs text-muted-foreground">{c.reason}</span></span>
                <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => pl.dismiss(c.id)}>Dismiss</button>
              </li>
            ))}
          </ul>
        )}
        <ol className="-mx-1 max-h-72 overflow-y-auto">
          {[...pl.changes].reverse().filter((c) => !c.conflict).map((c) => (
            <li key={c.id} className="group/c flex items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-muted">
              <span className="min-w-0 flex-1 truncate" title={c.label}>{c.label}</span>
              <button aria-label={`Undo ${c.label}`} title="Undo this change"
                className="rounded p-1 text-muted-foreground opacity-0 group-hover/c:opacity-100 hover:text-foreground focus-visible:opacity-100" onClick={() => pl.dismiss(c.id)}>
                <Undo2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ol>
        <Button disabled={pl.running || pl.writing} onClick={pl.write}>
          {pl.running ? "Close Rekordbox first" : pl.writing ? "Writing…" : "Write playlist changes"}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** "Add to…" (A): pick one or more lists, recent first. */
export function AddToDialog({ pl, trackIds, open, onOpenChange }: { pl: Playlists; trackIds: string[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const targets = addTargets(pl.view?.nodes ?? [], pl.recent, q);
  const close = () => { onOpenChange(false); setQ(""); setPicked([]); };
  const add = async (ids: string[]) => {
    if (ids.length && (await pl.apply(ids.flatMap((id) => addOps(id, trackIds, pl.view?.nodes.find((n) => n.id === id)?.trackIds.length ?? 0))))) {
      toast.success(`Added ${plural(trackIds.length, "track")} to ${ids.length === 1 ? targets.find((t) => t.id === ids[0])?.path : plural(ids.length, "list")}`);
      close();
    }
  };
  return (
    <AlertDialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <AlertDialogContent className="gap-3">
        <AlertDialogHeader>
          <AlertDialogTitle>Add {plural(trackIds.length, "track")} to…</AlertDialogTitle>
        </AlertDialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); add(picked.length ? picked : targets.slice(0, 1).map((t) => t.id)); }}>
          <Input autoFocus aria-label="Search playlists" placeholder="Search playlists" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <ul className="-mx-1 max-h-72 overflow-y-auto" aria-label="Playlists">
          {targets.length === 0 && <li className="px-2 py-3 text-sm text-muted-foreground">No playlist matches.</li>}
          {targets.map((t) => (
            <li key={t.id}>
              <label className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted", picked.includes(t.id) && "bg-muted")}>
                <input type="checkbox" className="accent-primary" checked={picked.includes(t.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, t.id] : p.filter((x) => x !== t.id)))} />
                <span className="min-w-0 flex-1 truncate">{t.path}</span>
                {pl.recent.includes(t.id) && <span className="text-xs text-muted-foreground">recent</span>}
              </label>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button disabled={!picked.length} onClick={() => add(picked)}>{picked.length > 1 ? `Add to ${picked.length} lists` : "Add"}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
