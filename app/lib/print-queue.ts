"use client";

import { useMemo, useSyncExternalStore } from "react";

// The label print queue and print settings live in this browser only; they are a to-do list, not record data.
const KEY = "crate.printQueue";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** A string kept in localStorage under `key`, shared by every component that uses it. */
export function useStored(key: string, fallback: string) {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(key) ?? fallback, () => fallback);
  const set = (next: string) => {
    localStorage.setItem(key, next);
    listeners.forEach((l) => l());
  };
  return [raw, set] as const;
}

export function usePrintQueue() {
  const [raw, setRaw] = useStored(KEY, "[]");
  const ids = useMemo(() => JSON.parse(raw) as string[], [raw]);
  return [ids, (next: string[]) => setRaw(JSON.stringify(next))] as const;
}
