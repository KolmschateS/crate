"use client";

import { Popover } from "@base-ui/react/popover";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LabelDisc } from "@/components/label-disc";
import type { Families } from "@/lib/types";
import { VIEW, arrowPoints, bpmTick, describeGlyph, familyShares, grainDots, grainLevel, outlineWidth, moodLayer, radii, shapePath, trackGlyph, type Compass, type Glyph } from "@/lib/fingerprint";

// The shape fills up to 0.85 of the 3 × 3 view box; the edge around it carries the colour ring, BPM tick, bars and arrows.
const COLOUR = 1.42; // family colour ring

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
  const unit = size / (2 * VIEW); // px or mm per view-box unit
  // Print keeps lines at 0.4 mm and dots at 0.2 mm radius or more; the screen at 1 px and 0.6 px.
  const line = (u: number) => Math.max(u, (print ? 0.4 : 1) / unit);
  const dotMin = (print ? 0.2 : 0.6) / unit;
  const mood = moodLayer(glyph.mood);
  const level = grainLevel(glyph.energy);
  const r = radii(glyph, compass);
  const grain = level && grainDots(r, level, Math.max(mood.thin ? 0.04 : 0.055, dotMin));
  const d = shapePath(r);
  const title = describeGlyph(glyph, compass) || "no tags";
  const shares = colours ? familyShares(glyph, compass).filter((s) => colours[s.family]) : [];
  const dim = print ? `${size}mm` : size;
  const arrow = (kind: "opener" | "closer") => {
    const [tail, tip, h1, h2] = arrowPoints(kind, print).map(([x, y]) => `${f(x)} ${f(y)}`);
    return `M${tail}L${tip}M${h1}L${tip}L${h2}`;
  };

  return (
    <svg viewBox={`${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}`} width={dim} height={dim} role="img" aria-label={title} className={print ? "shrink-0" : "shrink-0 rounded-full bg-white"} style={{ display: "block" }}>
      <title>{title}</title>
      {shares.map((s, i) => {
        const from = shares.slice(0, i).reduce((a, x) => a + x.share, 0) * 360, to = from + s.share * 360;
        return s.share >= 1
          ? <circle key={s.family} r={COLOUR} fill="none" stroke={colours![s.family]} strokeWidth={line(0.09)} />
          : <path key={s.family} d={arc(COLOUR, from, to)} fill="none" stroke={colours![s.family]} strokeWidth={line(0.09)} />;
      })}
      <path d={d} fill={mood.fill} stroke="#000" strokeWidth={outlineWidth(mood.thin, line(0))} strokeLinejoin="round" />
      {grain && (
        <path fill={mood.grain} d={grain.at.map(([x, y]) => `M${f(x - grain.dot)} ${f(y)}a${f(grain.dot)} ${f(grain.dot)} 0 1 0 ${f(2 * grain.dot)} 0a${f(grain.dot)} ${f(grain.dot)} 0 1 0 ${f(-2 * grain.dot)} 0`).join("")} />
      )}
      <g stroke="#000" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {glyph.intro && <path d="M-1.4 -0.25V0.25" strokeWidth={line(0.12)} />}
        {glyph.outro && <path d="M1.4 -0.25V0.25" strokeWidth={line(0.12)} />}
        {glyph.bpm != null && <path d={`M${bpmTick(glyph.bpm).map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}`} strokeWidth={line(0.12)} />}
        {glyph.opener && <path d={arrow("opener")} strokeWidth={line(0.09)} />}
        {glyph.closer && <path d={arrow("closer")} strokeWidth={line(0.09)} />}
      </g>
    </svg>
  );
}

/** A track's glyph from its tags, or nothing without a compass or tags. */
export function TrackFingerprint({ tags, bpm, compass, size }: { tags: string[]; bpm?: number | string | null; compass?: Compass | null; size: number }) {
  if (!compass || !tags.length) return null;
  return <Fingerprint glyph={trackGlyph(tags, bpm)} compass={compass} size={size} />;
}

type Example = [string, string[], number?];
const LEGEND: [string, string, Example[]][] = [
  ["Shape", "A round body that points towards the track's families (long) and styles (short) on a fixed genre compass.", [["pure techno", ["techno"]], ["house × techno", ["house", "techno"]]]],
  ["Grain", "Energy: sparse e1–e2, half e3, dense e4–e5.", [["e1", ["techno", "e1"]], ["e5", ["techno", "e5"]]]],
  ["Fill", "Mood: black for dark, white for bright, a thinner outline for neutral.", [["dark", ["techno", "dark", "e3"]]]],
  ["Bars", "Long intro on the left, long outro on the right.", [["intro and outro", ["techno", "long intro", "long outro"]]]],
  ["Tick", "BPM as a tick at the edge: 100 bottom left, 125 top, 150 bottom right.", [["125 BPM", ["techno"], 125]]],
  ["Arrow", "Opener bottom left, pointing in; closer bottom right, pointing out.", [["opener", ["techno", "opener"]], ["closer", ["techno", "closer"]]]],
];
// A fixed compass for the examples, so they look the same for everyone.
const EXAMPLES: Compass = { angles: { techno: 0, house: 90 }, kind: { techno: "family", house: "family" } };

/** The label disc's three layers, each with example discs in the user's families. */
function DiscLegend({ families }: { families: Families }) {
  const first = Object.keys(families)[0] ?? "";
  const rows: [string, string, string[][]][] = [
    ["Label", "Main family as colour and pattern: " + Object.keys(families).join(", ") + ".", Object.keys(families).map((f) => [f])],
    ["Arm", "Energy: one tick from 9 o'clock (e1) over the top to 3 o'clock (e5).", [[first, "e1"], [first, "e3"], [first, "e5"]]],
    ["Hole", "Mood: filled for dark, ringed for bright, a dot for neutral.", [[first, "dark"], [first, "bright"], [first, "neutral"]]],
  ];
  return (
    <div className="space-y-1.5 border-t pt-2">
      <p className="font-medium">Label disc</p>
      <dl className="space-y-1.5">
        {rows.map(([k, v, examples]) => (
          <div key={k} className="grid grid-cols-[3.5rem_1fr] items-start gap-2">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="space-y-1">
              <p>{v}</p>
              <span className="flex flex-wrap gap-1">{examples.map((tags) => <LabelDisc key={tags.join()} tags={tags} families={families} size={24} />)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** What the fingerprint's layers and the label's family symbols mean; with `disc`, the label disc's layers too. */
export function FingerprintLegend({ families, disc }: { families: { name: string; symbol: string }[]; disc?: Families }) {
  return (
    <Popover.Root>
      <Popover.Trigger render={<Button variant="ghost" size="icon-sm" aria-label="What the fingerprints mean" />}>
        <Info />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" className="isolate z-50">
          <Popover.Popup className="w-80 space-y-2 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-md outline-none">
            <Popover.Title className="font-medium">Fingerprint</Popover.Title>
            <dl className="space-y-1.5">
              {LEGEND.map(([k, v, examples]) => (
                <div key={k} className="grid grid-cols-[3.5rem_1fr_auto] items-start gap-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd>{v}</dd>
                  <dd className="flex gap-1">
                    {examples.map(([name, tags, bpm]) => <Fingerprint key={name} glyph={trackGlyph(tags, bpm)} compass={EXAMPLES} size={34} />)}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="border-t pt-2">
              <span className="text-muted-foreground">On the label</span>, each track shows its family symbols:{" "}
              {families.map(({ name, symbol }) => `${symbol} ${name}`).join(", ")}. V is vocal, ♥ after the key the best track.
            </p>
            {disc && <DiscLegend families={disc} />}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
