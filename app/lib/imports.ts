/** An audio file or zip in an import folder (Downloads), as `crate import-list` lists it; `folder` is relative to it. */
export type ImportFile = { path: string; name: string; folder: string; size: number; mtime: number };
export type ImportGroup = { folder: string; files: ImportFile[] };

/** Files whose name or folder holds `q`, grouped by folder: newest folder first, newest file first within it. */
export function groupImports(files: ImportFile[], q = ""): ImportGroup[] {
  const needle = q.trim().toLowerCase();
  const groups = new Map<string, ImportFile[]>();
  for (const f of [...files].sort((a, b) => b.mtime - a.mtime)) {
    if (needle && !`${f.folder}/${f.name}`.toLowerCase().includes(needle)) continue;
    groups.set(f.folder, [...(groups.get(f.folder) ?? []), f]);
  }
  return [...groups].map(([folder, files]) => ({ folder, files }));
}

/** Picks every path in `paths`, or un-picks them all when they are all picked already. */
export function toggleAll(picked: Set<string>, paths: string[]) {
  const all = paths.every((p) => picked.has(p));
  const next = new Set(picked);
  for (const p of paths) {
    if (all) next.delete(p);
    else next.add(p);
  }
  return next;
}

export const pickedSize = (files: ImportFile[], picked: Set<string>) => files.reduce((n, f) => n + (picked.has(f.path) ? f.size : 0), 0);

export const formatSize = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`);
