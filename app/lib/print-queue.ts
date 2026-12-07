"use client";

import { useMemo, useSyncExternalStore } from "react";

// The label print queue lives in this browser only; it is a to-do list, not record data.
const KEY = "crate.printQueue";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function usePrintQueue() {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(KEY) ?? "[]", () => "[]");
  const ids = useMemo(() => JSON.parse(raw) as string[], [raw]);
  const set = (next: string[]) => {
    localStorage.setItem(KEY, JSON.stringify(next));
    listeners.forEach((l) => l());
  };
  return [ids, set] as const;
}
