"use client";

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FamilyDot } from "@/components/tag-editor";
import { CAMELOT, type Filters, type Sort } from "@/lib/browse";
import type { Facets, Families } from "@/lib/types";
import { cn } from "@/lib/utils";

export const RB_LABEL: Record<string, string> = { in: "In Rekordbox", "not-imported": "Not in Rekordbox", untagged: "Untagged", missing: "Missing files" };
const SORT_LABEL: Record<string, string> = {
  added: "Added", updated: "Last change", rating: "Rating", bpm: "BPM", key: "Key", energy: "Energy", artist: "Artist", title: "Title",
  genre: "Genre", label: "Label", year: "Year", format: "Format", cutoff: "Cutoff",
};
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const bpmText = ([lo, hi]: Filters["bpm"]) => (lo != null && hi != null ? `${lo}–${hi}` : lo != null ? `≥ ${lo}` : `≤ ${hi}`) + " BPM";

/** A collapsible filter group. */
function Group({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group/g border-b border-border/40 py-2.5 last:border-0">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform group-open/g:rotate-90" />
        {title}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

function Chip({ on, count, onClick, children }: { on: boolean; count?: number; onClick: () => void; children: ReactNode }) {
  return (
    <Button size="xs" variant={on ? "default" : "outline"} aria-pressed={on} className="rounded-full max-sm:h-8" onClick={onClick}>
      {children}
      {count !== undefined && <span className={cn("tabular-nums", on ? "opacity-70" : "text-muted-foreground")}>{count}</span>}
    </Button>
  );
}

/** The filter sidebar: options with counts over the result of the other filters. */
export function FacetPanel({ facets, filters: f, families, rekordbox, missing, onChange }: {
  facets: Facets; filters: Filters; families: Families; rekordbox: boolean; missing?: number; onChange: (f: Filters) => void;
}) {
  const set = (patch: Partial<Filters>) => onChange({ ...f, ...patch });
  const setTag = (g: string, t: string) => set({ tags: { ...f.tags, [g]: toggle(f.tags[g] ?? [], t) } });
  return (
    <div>
      {Object.entries(facets.tags).map(([g, counts]) => {
        const shown = Object.entries(counts).filter(([t, n]) => n > 0 || f.tags[g]?.includes(t));
        return shown.length ? (
          <Group key={g} title={g}>
            <div className="flex flex-wrap gap-1">
              {shown.map(([t, n]) => (
                <Chip key={t} on={!!f.tags[g]?.includes(t)} count={n} onClick={() => setTag(g, t)}>
                  {g === "family" && families[t] && <FamilyDot color={families[t].color} label={t} />}
                  {t}
                </Chip>
              ))}
            </div>
          </Group>
        ) : null;
      })}
      <Group title="BPM">
        <BpmRange key={f.bpm.join("-")} value={f.bpm} range={facets.bpm} onChange={(bpm) => set({ bpm })} />
      </Group>
      <Group title="Key">
        <div className="grid grid-cols-6 gap-1" role="group" aria-label="Camelot key">
          {CAMELOT.filter((c) => c.endsWith("A")).concat(CAMELOT.filter((c) => c.endsWith("B"))).map((c) => (
            <button
              key={c}
              aria-pressed={f.key === c}
              title={`${c}: ${facets.key[c] ?? 0}`}
              onClick={() => set({ key: f.key === c ? "" : c })}
              className={cn(
                "h-7 rounded-md border text-xs tabular-nums hover:bg-muted",
                f.key === c ? "border-foreground bg-foreground text-background hover:bg-foreground" : !facets.key[c] && "text-muted-foreground/50",
              )}
            >
              {c}
            </button>
          ))}
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" className="accent-foreground" checked={f.compat} disabled={!f.key} onChange={(e) => set({ compat: e.target.checked })} />
          ±1 compatible
        </label>
      </Group>
      {rekordbox && (
        <Group title="Rating">
          <div className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5].map((r) => (
              <Chip key={r} on={f.rating === r} count={facets.rating[r]} onClick={() => set({ rating: f.rating === r ? 0 : r })}>
                <Star className="size-3" />≥{r}
              </Chip>
            ))}
          </div>
        </Group>
      )}
      {rekordbox && (
        <Group title="Rekordbox">
          <div className="flex flex-wrap gap-1">
            {Object.entries(RB_LABEL).map(([k, label]) => (
              <Chip key={k} on={f.rekordbox === k} count={k === "missing" ? missing : facets.rekordbox[k]} onClick={() => set({ rekordbox: f.rekordbox === k ? "" : k })}>
                {label}
              </Chip>
            ))}
          </div>
        </Group>
      )}
      <Group title="Format" open={false}>
        <div className="space-y-1">
          {Object.entries(facets.format).sort((a, b) => b[1] - a[1]).map(([fmt, n]) => (
            <label key={fmt} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-foreground" checked={f.format.includes(fmt)} onChange={() => set({ format: toggle(f.format, fmt) })} />
              <span className="min-w-0 flex-1 truncate">{fmt}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{n}</span>
            </label>
          ))}
        </div>
      </Group>
      <Group title="Verdict" open={false}>
        <div className="flex flex-wrap gap-1">
          {["ok", "suspect", "broken"].map((v) => (
            <Chip key={v} on={f.verdict.includes(v)} count={facets.verdict[v] ?? 0} onClick={() => set({ verdict: toggle(f.verdict, v) })}>{v}</Chip>
          ))}
        </div>
      </Group>
    </div>
  );
}

function BpmRange({ value, range, onChange }: { value: Filters["bpm"]; range: Facets["bpm"]; onChange: (v: Filters["bpm"]) => void }) {
  const [lo, setLo] = useState(value[0]?.toString() ?? "");
  const [hi, setHi] = useState(value[1]?.toString() ?? "");
  const num = (s: string) => (s.trim() && Number(s) > 0 ? Number(s) : null);
  const commit = () => {
    const next: Filters["bpm"] = [num(lo), num(hi)];
    if (next[0] !== value[0] || next[1] !== value[1]) onChange(next);
  };
  const props = { type: "number", inputMode: "decimal" as const, min: 0, className: "h-8 w-20 tabular-nums", onBlur: commit, onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && commit() };
  return (
    <div className="flex items-center gap-2">
      <Input aria-label="BPM from" placeholder={range ? String(Math.floor(range.min)) : "from"} value={lo} onChange={(e) => setLo(e.target.value)} {...props} />
      <span className="text-muted-foreground">–</span>
      <Input aria-label="BPM to" placeholder={range ? String(Math.ceil(range.max)) : "to"} value={hi} onChange={(e) => setHi(e.target.value)} {...props} />
    </div>
  );
}

/** The active filters as chips with ×. */
export function ActiveChips({ filters: f, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  const chips: [string, Partial<Filters>][] = [
    ...(f.q ? [[`“${f.q}”`, { q: "" }] as [string, Partial<Filters>]] : []),
    ...Object.entries(f.tags).flatMap(([g, ts]) => ts.map((t) => [t, { tags: { ...f.tags, [g]: ts.filter((x) => x !== t) } }] as [string, Partial<Filters>])),
    ...(f.bpm[0] != null || f.bpm[1] != null ? [[bpmText(f.bpm), { bpm: [null, null] }] as [string, Partial<Filters>]] : []),
    ...(f.key ? [[f.compat ? `${f.key} ±1` : f.key, { key: "", compat: false }] as [string, Partial<Filters>]] : []),
    ...(f.rating ? [[`★ ≥${f.rating}`, { rating: 0 }] as [string, Partial<Filters>]] : []),
    ...(f.rekordbox ? [[RB_LABEL[f.rekordbox] ?? f.rekordbox, { rekordbox: "" }] as [string, Partial<Filters>]] : []),
    ...f.format.map((x) => [x, { format: f.format.filter((y) => y !== x) }] as [string, Partial<Filters>]),
    ...f.verdict.map((x) => [x, { verdict: f.verdict.filter((y) => y !== x) }] as [string, Partial<Filters>]),
  ];
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {chips.map(([label, patch]) => (
        <span key={label} className="inline-flex h-6 items-center gap-0.5 rounded-full bg-muted pr-0.5 pl-2.5 text-xs">
          {label}
          <button aria-label={`Remove ${label}`} className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground" onClick={() => onChange({ ...f, ...patch })}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <button className="px-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => onChange({ ...f, q: "", tags: {}, bpm: [null, null], key: "", compat: false, rating: 0, rekordbox: "", format: [], verdict: [] })}>
          Clear all
        </button>
      )}
    </div>
  );
}

export function SortMenu({ sort, onChange }: { sort: Sort; onChange: (s: Sort) => void }) {
  const items = Object.fromEntries(["added", "updated", "rating", "bpm", "key", "energy", "artist", "title"].map((k) => [k, SORT_LABEL[k]]));
  return (
    <div className="flex items-center">
      <Select value={sort.key} items={{ ...items, [sort.key]: SORT_LABEL[sort.key] }} onValueChange={(k) => k && onChange({ key: String(k), dir: sort.dir })}>
        <SelectTrigger aria-label="Sort by" className="h-8 w-32 border-transparent shadow-none">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(items).map(([k, l]) => (
            <SelectItem key={k} value={k}>{l}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="ghost" size="icon-sm" aria-label={sort.dir === "asc" ? "Ascending" : "Descending"} onClick={() => onChange({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" })}>
        {sort.dir === "asc" ? <ArrowUp /> : <ArrowDown />}
      </Button>
    </div>
  );
}
