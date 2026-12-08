import { labelDisc, type Pattern } from "@/lib/glyphs";
import { familyColor } from "@/lib/rekordbox";
import type { Families } from "@/lib/types";

// Drawn in -50..50: the record (r 48), its label (r 30), energy notches above the label and the centre hole.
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

/** A track's record label: the main family as colour plus pattern, energy as five notches, mood as the centre hole. */
export function LabelDisc({ tags, families, size }: { tags: string[]; families: Families; size: number }) {
  const d = labelDisc(tags, families);
  const color = (d.family && familyColor(families[d.family])) || "var(--muted-foreground)";
  return (
    <svg viewBox="-50 -50 100 100" width={size} height={size} role="img" aria-label={d.label} className="shrink-0" style={{ display: "block" }}>
      <title>{d.label}</title>
      <circle r={48} fill="var(--card)" stroke="var(--border)" strokeWidth={2} />
      <g fill={color}>
        {d.pattern === "solid" && <circle r={R} />}
        {d.pattern === "ring" && <circle r={R - 6} fill="none" stroke={color} strokeWidth={12} />}
        {d.pattern === "dots" && [0, 60, 120, 180, 240, 300].map((a) => { const [x, y] = polar(19, a); return <circle key={a} cx={x} cy={y} r={5} />; })}
        {d.pattern in PATTERN && <path d={PATTERN[d.pattern as keyof typeof PATTERN]} />}
        {d.pattern !== "solid" && <circle r={R - 1} fill="none" stroke={color} strokeWidth={2} />}
      </g>
      <g stroke="var(--foreground)" strokeWidth={5} strokeLinecap="round">
        {[-60, -30, 0, 30, 60].map((a, i) => {
          const [[x1, y1], [x2, y2]] = [polar(36, a), polar(44, a)];
          return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} opacity={d.energy && i < d.energy ? 1 : 0.25} />;
        })}
      </g>
      {d.mood === "dark" ? <circle r={8} fill="var(--foreground)" />
        : d.mood === "bright" ? <circle r={8} fill="var(--background)" stroke="var(--foreground)" strokeWidth={3} />
        : <circle r={4} fill="var(--foreground)" />}
    </svg>
  );
}
