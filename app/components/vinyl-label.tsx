"use client";

import QRCode from "qrcode";
import { Fingerprint } from "@/components/fingerprint";
import type { Compass } from "@/lib/fingerprint";
import { L7160, familyBar, parseBpm, footerText, rpmText, sides, trackMarks, vinylGlyph } from "@/lib/labels";
import type { Family, VinylItem } from "@/lib/types";

/** QR code as one crisp SVG path (no canvas), so it prints sharp at any size. */
function Qr({ url, size }: { url: string; size: string }) {
  const m = QRCode.create(url, { errorCorrectionLevel: "L" }).modules;
  let d = "";
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.get(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return (
    <svg viewBox={`0 0 ${m.size} ${m.size}`} style={{ width: size, height: size }} shapeRendering="crispEdges" aria-label="QR code to the Discogs release">
      <path d={d} fill="#000" />
    </svg>
  );
}

const Blank = ({ w }: { w: string }) => <span style={{ display: "inline-block", width: w, borderBottom: "0.4mm solid #000", height: "2.2mm" }} />;
const GLYPH = 14.5; // mm

/** One 63.5 × 38.1 mm label: fingerprint, RPM, catno · artist, tracks per side (family symbols, BPM and key with pen
 * blanks, V for vocal, ♥ for the best track), condition · note, QR. Colour adds the family bar on the top edge and the glyph's ring. */
export function VinylLabel({ item, families, compass, colour }: { item: VinylItem; families: Family[]; compass: Compass | null; colour: boolean }) {
  const n = item.note;
  const groups = sides(item.tracks ?? []);
  const rpm = rpmText(n.rpm, groups.length ? groups.map(([s]) => s) : Object.keys(n.rpm ?? {}));
  const glyph = vinylGlyph(n);
  const colours = colour ? Object.fromEntries(families.map((f) => [f.name, f.color])) : undefined;
  return (
    <div style={{ position: "relative", width: `${L7160.width}mm`, height: `${L7160.height}mm`, overflow: "hidden", color: "#000", background: "#fff", fontWeight: 700, lineHeight: 1.15 }}>
      {colour && familyBar(item.families, families).map((s) => (
        <div key={s.name} style={{ position: "absolute", top: 0, left: `${s.x}mm`, width: `${s.width}mm`, height: "1.2mm", background: s.color }} />
      ))}
      {compass && glyph.tracks > 0 && (
        <div style={{ position: "absolute", top: "1.6mm", left: "1.6mm" }}>
          <Fingerprint glyph={glyph} compass={compass} size={GLYPH} print colours={colours} />
        </div>
      )}
      <div style={{ position: "absolute", top: "2mm", right: "2.5mm", fontSize: rpm.length > 2 ? "4mm" : "7.5mm", lineHeight: 1, letterSpacing: "-0.02em" }}>{rpm}</div>
      <div style={{ position: "absolute", top: "11mm", left: "18mm", right: "2.5mm", fontSize: "3mm", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {[item.catno, item.artist].filter(Boolean).join(" · ")}
      </div>
      <div style={{ position: "absolute", top: "16.8mm", left: "2.5mm", right: "15mm", bottom: "4.5mm", display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: "2mm", alignContent: "start", fontSize: "2.6mm", fontVariantNumeric: "tabular-nums" }}>
        {groups.map(([side, ts]) => (
          <div key={side}>
            {ts.map((t, i) => {
              const tn = n.tracks?.[t.position] ?? {};
              const m = trackMarks(tn.tags ?? [], families);
              const bpm = parseBpm(tn.bpm), key = tn.key; // stored as Camelot by /api/vinyl/note
              return (
                <div key={`${t.position}-${i}`} style={{ display: "flex", alignItems: "baseline", gap: "0.8mm", whiteSpace: "nowrap" }}>
                  <span style={{ minWidth: "4mm" }}>{t.position}</span>
                  {m.symbols.length > 0 && <span style={{ fontSize: "2.2mm" }}>{m.symbols.join("")}</span>}
                  {bpm ? <span>{bpm}</span> : <Blank w="5mm" />}
                  {key ? <span>{key}</span> : <Blank w="4mm" />}
                  {m.vocal && <span>V</span>}
                  {tn.star && <span>♥</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", bottom: "1.8mm", left: "2.5mm", right: "15mm", fontSize: "2mm", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {footerText(item.condition, n)}
      </div>
      <div style={{ position: "absolute", bottom: "1.8mm", right: "2.5mm" }}>
        <Qr url={item.uri} size="11mm" />
      </div>
    </div>
  );
}
