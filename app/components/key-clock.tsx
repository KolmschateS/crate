import { keyHand } from "@/lib/glyphs";

const polar = (r: number, deg: number) => [r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180)];
const TICKS = Array.from({ length: 12 }, (_, i) => i * 30);

/** A Camelot key as a clock (12 at the top; a filled tip for A, hollow for B) with the key as text, or "–". */
export function KeyClock({ code, size }: { code: string | null | undefined; size: number }) {
  const hand = keyHand(code);
  if (!hand) return <>–</>;
  const [x, y] = polar(28, hand.deg);
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg viewBox="-50 -50 100 100" width={size} height={size} aria-hidden className="shrink-0">
        <circle r={46} fill="none" stroke="var(--border)" strokeWidth={6} />
        <g stroke="var(--muted-foreground)" strokeWidth={6}>
          {TICKS.map((a) => { const [[x1, y1], [x2, y2]] = [polar(36, a), polar(46, a)]; return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} />; })}
        </g>
        <line x2={x} y2={y} stroke="var(--foreground)" strokeWidth={7} strokeLinecap="round" />
        <circle cx={x} cy={y} r={10} fill={hand.minor ? "var(--foreground)" : "var(--background)"} stroke="var(--foreground)" strokeWidth={5} />
      </svg>
      {code}
    </span>
  );
}
