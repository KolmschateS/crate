import { labelDisc, type Pattern } from "@/lib/glyphs";
import { familyColor } from "@/lib/rekordbox";
import type { Families } from "@/lib/types";

// Drawn in -50..50: its label (r 30), energy as one tick on an arc from 9 o'clock (e1) to 3 o'clock (e5) and the centre hole.
const R = 30;
const c = R / Math.SQRT2;
const band = Math.sqrt(R * R - 100); // where a band 20 high meets the label's edge
const PATTERN: Record<Exclude<Pattern, "solid" | "ring" | "dots" | "empty">, string> = {
  half: `M0 ${-R}A${R} ${R} 0 0 1 0 ${R}Z`,
  quarters: `M0 0V${-R}A${R} ${R} 0 0 1 ${R} 0ZM0 0V${R}A${R} ${R} 0 0 1 ${-R} 0Z`,
  band: `M${-band} -10H${band}A${R} ${R} 0 0 1 ${band} 10H${-band}A${R} ${R} 0 0 1 ${-band} -10Z`,
  diagonal: `M${-c} ${-c}A${R} ${R} 0 0 1 ${c} ${c}Z`,
};
const polar = (r: number, deg: number) => [r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180)];

/** A track's record label: the main family as colour plus pattern, energy as one tick on an arc from 9 o'clock (e1) to 3 o'clock (e5), mood as the centre hole. */
export function LabelDisc({ tags, families, size }: { tags: string[]; families: Families; size: number }) {
  const d = labelDisc(tags, families);
  const color = (d.family && familyColor(families[d.family])) || "var(--muted-foreground)";
  const arc = [polar(41, -90), polar(41, 90)];
  const a = -90 + ((d.energy ?? 0) - 1) * 45;
  const tick = d.energy ? [polar(35, a), polar(47, a)] : null;
  return (
    <svg viewBox="-50 -50 100 100" width={size} height={size} role="img" aria-label={d.label} className="shrink-0" style={{ display: "block" }}>
      <title>{d.label}</title>
      <g fill={color}>
        {d.pattern === "solid" && <circle r={R} />}
        {d.pattern === "ring" && <circle r={R - 6} fill="none" stroke={color} strokeWidth={12} />}
        {d.pattern === "dots" && [0, 60, 120, 180, 240, 300].map((a) => { const [x, y] = polar(19, a); return <circle key={a} cx={x} cy={y} r={5} />; })}
        {d.pattern in PATTERN && <path d={PATTERN[d.pattern as keyof typeof PATTERN]} />}
        {d.pattern !== "solid" && <circle r={R - 1} fill="none" stroke={color} strokeWidth={2} />}
      </g>
      <path d={`M${arc[0][0]} ${arc[0][1]}A41 41 0 0 1 ${arc[1][0]} ${arc[1][1]}`} fill="none" stroke="var(--border)" strokeWidth={2} />
      {tick && (
        <g strokeLinecap="round">
          <line x1={tick[0][0]} y1={tick[0][1]} x2={tick[1][0]} y2={tick[1][1]} stroke="var(--card)" strokeWidth={10} />
          <line x1={tick[0][0]} y1={tick[0][1]} x2={tick[1][0]} y2={tick[1][1]} stroke="var(--foreground)" strokeWidth={5} />
        </g>
      )}
      {d.mood === "dark" ? <circle r={8} fill="var(--foreground)" />
        : d.mood === "bright" ? <circle r={8} fill="var(--background)" stroke="var(--foreground)" strokeWidth={3} />
        : <circle r={4} fill="var(--foreground)" />}
    </svg>
  );
}
