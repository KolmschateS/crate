"use client";

import QRCode from "qrcode";
import { L7160, conditionText, mainFamily, recordTags, rpmText, sides, styleAbbr } from "@/lib/labels";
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

const Blank = ({ w }: { w: string }) => <span style={{ display: "inline-block", width: w, borderBottom: "0.25mm solid #000", height: "2.2mm" }} />;

/** One 63.5 × 38.1 mm label: main family symbol, RPM, catno + artist, tracks per side with pen blanks, condition and
 * the tracks' style tags, QR. */
export function VinylLabel({ item, families, styles, colour }: { item: VinylItem; families: Family[]; styles: string[]; colour: boolean }) {
  const n = item.note;
  const fam = families.find((f) => f.name === mainFamily(item.families));
  const groups = sides(item.tracks ?? []);
  const rpm = rpmText(n.rpm, groups.length ? groups.map(([s]) => s) : Object.keys(n.rpm ?? {}));
  return (
    <div style={{ position: "relative", width: `${L7160.width}mm`, height: `${L7160.height}mm`, overflow: "hidden", color: "#000", background: "#fff", fontWeight: 700, lineHeight: 1.15 }}>
      <div style={{ position: "absolute", top: "1.5mm", left: "2.5mm", fontSize: "9mm", lineHeight: 1, color: colour && fam ? fam.color : "#000" }}>{fam?.symbol}</div>
      <div style={{ position: "absolute", top: "2mm", right: "2.5mm", fontSize: rpm.length > 2 ? "4mm" : "7.5mm", lineHeight: 1, letterSpacing: "-0.02em" }}>{rpm}</div>
      <div style={{ position: "absolute", top: "11.5mm", left: "2.5mm", right: "2.5mm", fontSize: "3mm", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {[item.catno, item.artist].filter(Boolean).join(" · ")}
      </div>
      <div style={{ position: "absolute", top: "15.5mm", left: "2.5mm", right: "15mm", bottom: "4.5mm", display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: "2mm", alignContent: "start", fontSize: "2.6mm", fontVariantNumeric: "tabular-nums" }}>
        {groups.map(([side, ts]) => (
          <div key={side}>
            {ts.map((t, i) => {
              const tn = n.tracks?.[t.position] ?? {};
              return (
                <div key={`${t.position}-${i}`} style={{ display: "flex", alignItems: "baseline", gap: "1mm", whiteSpace: "nowrap" }}>
                  <span style={{ minWidth: "4.5mm" }}>{t.position}</span>
                  {tn.bpm ? <span>{tn.bpm}</span> : <Blank w="5.5mm" />}
                  {tn.key ? <span>{tn.key}</span> : <Blank w="4mm" />}
                  {tn.star && <span>★</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", bottom: "1.8mm", left: "2.5mm", right: "15mm", fontSize: "2mm", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden" }}>
        {[conditionText(item.condition), ...recordTags(n).filter((t) => styles.includes(t)).map(styleAbbr)].filter(Boolean).join(" · ")}
      </div>
      <div style={{ position: "absolute", bottom: "1.8mm", right: "2.5mm" }}>
        <Qr url={item.uri} size="11mm" />
      </div>
    </div>
  );
}
