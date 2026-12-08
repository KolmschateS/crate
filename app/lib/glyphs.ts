/** The at-a-glance glyphs: the record label disc (family, energy, mood) and the Camelot key clock. Pure; the
 * components draw them. */
import { trackGlyph } from "@/lib/fingerprint";
import { familyOf } from "@/lib/rekordbox";
import type { Families } from "@/lib/types";

export type Pattern = "solid" | "ring" | "half" | "quarters" | "band" | "diagonal" | "dots" | "empty";
const PATTERNS: Record<string, Pattern> = {
  house: "solid", techno: "ring", ambient: "half", electro: "quarters", function: "band", break: "diagonal", trance: "dots",
};

/** A track's disc: its main family (a track counts each tag once, so the first of its families in families order),
 * that family's pattern (empty without one or for a family of the user's own), energy, mood and the disc in words. */
export function labelDisc(tags: string[], families: Families) {
  const family = familyOf(tags, families);
  const { energy, mood } = trackGlyph(tags);
  const label = [family ?? "no family", energy && `energy ${energy}`, mood].filter(Boolean).join(", ");
  return { family, pattern: (family && PATTERNS[family]) || ("empty" as Pattern), energy, mood, label };
}

/** The key clock's hand: degrees clockwise from the top (12 at the top, 3 right) and whether it is A (minor); null
 * when the key is not a Camelot code. */
export function keyHand(code: string | null | undefined) {
  const m = /^(1[0-2]|[1-9])([AB])$/.exec(code ?? "");
  return m ? { deg: (Number(m[1]) % 12) * 30, minor: m[2] === "A" } : null;
}
