"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export async function send<T = unknown>(url: string, body: unknown, method = "POST"): Promise<{ ok: boolean; status: number; data: T }> {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, data: (await r.json().catch(() => ({}))) as T };
}

/** Fetches JSON from `url`, again every `ms` (if given) and whenever `reload` is called or `deps` change. */
export function useJson<T>(url: string | null, ms?: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const last = useRef("");
  const reload = useCallback(async () => {
    if (!url) return;
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const raw = await r.text();
      setError(false);
      if (raw !== last.current) {
        last.current = raw;
        setData(JSON.parse(raw));
      }
    } catch {
      setError(true);
    }
  }, [url]);
  useEffect(() => {
    // Loading from the network is the effect's purpose; the state update arrives asynchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
    if (!ms) return;
    const t = setInterval(reload, ms);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, ms, ...deps]);
  return { data, error, reload };
}

export const safeUrl = (u: unknown): u is string => typeof u === "string" && /^https:\/\//i.test(u);

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Controls Space activates (it should not also play or pause). */
export const CONTROLS = "button,a,[role=button],[role=checkbox],[role=switch],[role=slider],[role=tab],[role=combobox],[role=menuitem]";

export const isTyping = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || !!el.closest("[role=listbox],[role=menu]"));
};
