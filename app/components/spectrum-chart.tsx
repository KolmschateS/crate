"use client";

import { useEffect, useRef, useState } from "react";
import type { Spectrum } from "@/lib/types";

/** Average spectrum (dB by kHz) with 128/320 kbps reference lines and the measured cutoff; port of the review page chart. */
export function SpectrumChart({ spectrum, cutoffKhz, label }: { spectrum: Spectrum | undefined; cutoffKhz?: number | null; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const khz = (Array.isArray(spectrum?.khz) ? spectrum.khz : []).map(Number);
  const db = (Array.isArray(spectrum?.db) ? spectrum.db : []).map(Number);
  const H = 180, L = 32, R = 8, B = 20, xmax = Math.max(...khz);
  let svg: React.ReactNode = null;
  if (W && xmax > 0) {
    const x = (k: number) => L + (k / xmax) * (W - L - R);
    // Labels stacked above the plot; each goes in the first row where it overlaps no other.
    const rows: [number, number][][] = [];
    const marks: [number, string, boolean][] = [[16, "128 kbps", false], [19.5, "320 kbps", false]];
    if (cutoffKhz != null && !isNaN(+cutoffKhz)) marks.push([+cutoffKhz, `cutoff ${cutoffKhz} kHz`, true]);
    const labels = marks
      .filter((m) => m[0] > 0 && m[0] <= xmax)
      .sort((a, b) => a[0] - b[0])
      .map(([k, text, cut]) => {
        const w = text.length * 7.4, px = x(k), x0 = px + 4 + w > W ? px - 4 - w : px + 4;
        let r = rows.findIndex((row) => row.every(([a, b]) => x0 > b + 8 || x0 + w < a - 8));
        if (r < 0) r = rows.push([]) - 1;
        rows[r].push([x0, x0 + w]);
        return { px, x0, r, text, cut };
      });
    const T = 10 + rows.length * 16;
    const y = (d: number) => T + (Math.min(90, Math.max(0, -d)) / 90) * (H - T - B); // clamp to 0 … -90 dB
    const pts = khz.flatMap((k, i) => (isNaN(k) || isNaN(db[i]) ? [] : [[x(k), y(db[i])] as const]));
    const line = pts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join("L");
    const ticks: number[] = [];
    for (let k = 0, step = W < 520 ? 8 : 4; k <= xmax; k += step) ticks.push(k);
    svg = (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Spectrum of ${label}`} className="block overflow-visible">
        {[0, -30, -60, -90].map((d) => (
          <g key={d}>
            <line x1={L} x2={W - R} y1={y(d)} y2={y(d)} className="stroke-border" />
            <text x={L - 6} y={y(d) + 4} textAnchor="end" className="fill-muted-foreground text-[13px] tabular-nums">{d}</text>
          </g>
        ))}
        {ticks.map((k) => (
          <text key={k} x={x(k)} y={H - 4} textAnchor="middle" className="fill-muted-foreground text-[13px] tabular-nums">{k}</text>
        ))}
        {pts.length > 0 && (
          <>
            <path d={`M${pts[0][0].toFixed(1)},${H - B}L${line}L${pts[pts.length - 1][0].toFixed(1)},${H - B}Z`} className="fill-primary" opacity={0.1} />
            <path d={`M${line}`} fill="none" className="stroke-primary" strokeWidth={1.5} strokeLinejoin="round" />
          </>
        )}
        {labels.map((l) => (
          <g key={l.text}>
            <line x1={l.px} x2={l.px} y1={T} y2={H - B} className={l.cut ? "stroke-foreground" : "stroke-muted-foreground"} strokeDasharray={l.cut ? "4 3" : "2 3"} opacity={l.cut ? 0.8 : 0.5} />
            <text x={l.x0} y={19 + l.r * 16} className={`text-[13px] ${l.cut ? "fill-foreground" : "fill-muted-foreground"}`}>{l.text}</text>
          </g>
        ))}
      </svg>
    );
  }
  return <div ref={ref} className="h-[180px] w-full">{svg}</div>;
}
