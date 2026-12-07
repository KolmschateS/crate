"use client";

import { useId } from "react";
import { Popover } from "@base-ui/react/popover";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { bpmAngle, describeGlyph, familyShares, grainLevel, moodLayer, radii, shapePath, trackGlyph, type Compass, type Glyph } from "@/lib/fingerprint";

// Unit circle = the shape; everything else sits around it inside a 3 × 3 view box.
const VIEW = 1.5;
const RING = 1.36; // BPM ring
const COLOUR = 1.1; // family colour ring
const SPACING = { light: 0.42, half: 0.26, dense: 0.17 };

const polar = (r: number, deg: number) => [r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180)];
const f = (v: number) => +v.toFixed(3);
function arc(r: number, from: number, to: number) {
  const [x1, y1] = polar(r, from), [x2, y2] = polar(r, to);
  return `M${f(x1)} ${f(y1)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${f(x2)} ${f(y2)}`;
}

/** A track's or record's genre-compass glyph. `size` is px, or mm with `print`; `colours` (family → hex) adds the
 * family colour ring. */
export function Fingerprint({ glyph, compass, size, print = false, colours }: {
  glyph: Glyph; compass: Compass; size: number; print?: boolean; colours?: Record<string, string>;
}) {
  const id = useId().replace(/[^\w-]/g, "");
  const unit = size / (2 * VIEW); // px or mm per view-box unit
  // Print keeps lines at 0.4 mm and dots at 0.2 mm radius or more; the screen at 1 px and 0.6 px.
  const line = (u: number) => Math.max(u, (print ? 0.4 : 1) / unit);
  const dotMin = (print ? 0.2 : 0.6) / unit;
  const mood = moodLayer(glyph.mood);
  const level = grainLevel(glyph.energy);
  const dot = Math.max(mood.thin ? 0.04 : 0.055, dotMin);
  const gap = level ? Math.max(SPACING[level], dot * 3.2) : 0;
  const d = shapePath(radii(glyph, compass));
  const title = describeGlyph(glyph, compass) || "no tags";
  const shares = colours ? familyShares(glyph, compass).filter((s) => colours[s.family]) : [];
  const dim = print ? `${size}mm` : size;
  const arrow = (x: number) => `M${x - 0.5} ${RING}H${x}M${x - 0.16} ${RING - 0.13}L${x} ${RING}L${x - 0.16} ${RING + 0.13}`;

  return (
    <svg viewBox={`${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}`} width={dim} height={dim} role="img" aria-label={title} className={print ? "shrink-0" : "shrink-0 rounded-full bg-white"} style={{ display: "block" }}>
      <title>{title}</title>
      {level && (
        <defs>
          <pattern id={`${id}g`} width={gap} height={gap} patternUnits="userSpaceOnUse">
            <circle cx={gap / 2} cy={gap / 2} r={dot} fill={mood.grain} />
          </pattern>
        </defs>
      )}
      {shares.map((s, i) => {
        const from = shares.slice(0, i).reduce((a, x) => a + x.share, 0) * 360, to = from + s.share * 360;
        return s.share >= 1
          ? <circle key={s.family} r={COLOUR} fill="none" stroke={colours![s.family]} strokeWidth={line(0.09)} />
          : <path key={s.family} d={arc(COLOUR, from, to)} fill="none" stroke={colours![s.family]} strokeWidth={line(0.09)} />;
      })}
      <path d={d} fill={mood.fill} stroke="#000" strokeWidth={line(mood.thin ? 0.05 : 0.08)} strokeLinejoin="round" />
      {level && <path d={d} fill={`url(#${id}g)`} />}
      <g stroke="#000" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {glyph.intro && <path d="M-1.24 -0.28V0.28" strokeWidth={line(0.12)} />}
        {glyph.outro && <path d="M1.24 -0.28V0.28" strokeWidth={line(0.12)} />}
        {glyph.bpm != null && (
          <>
            <path d={arc(RING, -135, 135)} strokeWidth={line(0.035)} />
            {(() => {
              const [x1, y1] = polar(1.3, bpmAngle(glyph.bpm)), [x2, y2] = polar(VIEW - 0.04, bpmAngle(glyph.bpm));
              return <path d={`M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`} strokeWidth={line(0.12)} />;
            })()}
          </>
        )}
        {glyph.opener && <path d={arrow(-0.98)} strokeWidth={line(0.09)} />}
        {glyph.closer && <path d={arrow(1.46)} strokeWidth={line(0.09)} />}
      </g>
    </svg>
  );
}

/** A track's glyph from its tags, or nothing without a compass or tags. */
export function TrackFingerprint({ tags, bpm, compass, size }: { tags: string[]; bpm?: number | string | null; compass?: Compass | null; size: number }) {
  if (!compass || !tags.length) return null;
  return <Fingerprint glyph={trackGlyph(tags, bpm)} compass={compass} size={size} />;
}

const LEGEND = [
  ["Shape", "Bulges towards the track's families (wide) and styles (narrow) on a fixed genre compass."],
  ["Grain", "Energy: sparse e1–e2, half e3, dense e4–e5."],
  ["Fill", "Mood: black for dark, white for bright, a thinner outline for neutral."],
  ["Bars", "Long intro on the left, long outro on the right."],
  ["Tick", "BPM on the outer ring: 100 bottom left, 125 top, 150 bottom right."],
  ["Arrow", "Opener bottom left, pointing in; closer bottom right, pointing out."],
];

/** What the fingerprint's layers mean. */
export function FingerprintLegend() {
  return (
    <Popover.Root>
      <Popover.Trigger render={<Button variant="ghost" size="icon-sm" aria-label="What the fingerprints mean" />}>
        <Info />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" className="isolate z-50">
          <Popover.Popup className="w-72 space-y-2 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-md outline-none">
            <Popover.Title className="font-medium">Fingerprint</Popover.Title>
            <dl className="space-y-1.5">
              {LEGEND.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[3.5rem_1fr] gap-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
