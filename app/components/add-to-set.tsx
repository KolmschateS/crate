"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { plural, send, useJson } from "@/lib/client";
import { SECTIONS, appendTracks, type Section, type SetsPage } from "@/lib/sets";

export const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, local

/** A popover to add library tracks `ids` to a set, or to a new one: at the end of the set or of a chosen section. */
export function AddToSet({ ids, label = "Add to set", size = "sm", disabled }: { ids: string[]; label?: string; size?: "sm" | "xs"; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<Section | "">("");
  const page = useJson<SetsPage>(open ? "/api/sets" : null);
  const sets = Object.entries(page.data?.sets ?? {}).sort(([, a], [, b]) => b.date.localeCompare(a.date));

  const add = async (id?: string) => {
    const s = id ? page.data!.sets[id] : { name: name.trim(), date: today(), description: "", tracks: [] };
    setBusy(true);
    const r = await send<{ error?: string }>("/api/sets", { ...(id ? { id } : {}), name: s.name, date: s.date, description: s.description, tracks: appendTracks(s.tracks, ids, section || undefined) }, "PUT");
    setBusy(false);
    if (!r.ok) return toast.error("Could not add to the set", { description: r.data.error });
    toast.success(`Added to ${s.name}`, { description: plural(ids.length, "track") });
    setOpen(false);
    setName("");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size={size} variant="ghost" disabled={disabled || !ids.length} />}>
        <ListPlus /> {label}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Section
          <select aria-label="Section" className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1 text-sm text-foreground" value={section}
            onChange={(e) => setSection(e.target.value as Section | "")}>
            <option value="">End of the set</option>
            {SECTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        {!page.data ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          sets.length > 0 && (
            <ul className="-mx-1 max-h-60 overflow-y-auto">
              {sets.map(([id, s]) => (
                <li key={id}>
                  <button type="button" disabled={busy} onClick={() => add(id)}
                    className="flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50">
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{s.date}</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        )}
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add(); }}>
          <Input aria-label="New set name" placeholder="New set" className="h-8" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" size="sm" disabled={busy || !name.trim()}>Create</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
