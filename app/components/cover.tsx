"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/** A track's cover in a fixed `size` px box (no layout shift), lazy-loaded from /api/art; `fallback` (e.g. its
 * fingerprint) when it has none, else an empty muted square. */
export function Cover({ scope, id, size, fallback, className }: { scope: "library" | "inbox"; id: string; size: number; fallback?: React.ReactNode; className?: string }) {
  const src = `/api/art/${scope}/${encodeURIComponent(id)}?size=${size > 64 ? 256 : 64}`;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded bg-muted", className)} style={{ width: size, height: size }}>
      {failed === src ? (
        fallback
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- local API image, no optimisation wanted
        <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(src)} />
      )}
    </span>
  );
}
