import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// WCAG AAA: text ≥ 7:1, non-text UI (input borders, focus ring) ≥ 3:1.
const css = readFileSync(join(import.meta.dirname, "../app/globals.css"), "utf8");

/** All `--token: #hex` declarations of every `:root {}` or `.dark {}` block. */
function theme(selector: ":root" | ".dark") {
  const tokens: Record<string, string> = {};
  const blocks = new RegExp(`(?:^|\\n)\\s*${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`, "g");
  for (const [, body] of css.matchAll(blocks))
    for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) tokens[name] = value.trim();
  return tokens;
}

function luminance(hex: string) {
  expect(hex, "tokens must be #rrggbb").toMatch(/^#[0-9a-f]{6}$/i);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT: [string, string][] = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-primary-foreground", "sidebar-primary"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["destructive", "background"],
  ["destructive", "card"],
  ["ok", "background"],
  ["suspect", "background"],
  ["broken", "background"],
  ["ok", "card"],
  ["suspect", "card"],
  ["broken", "card"],
];
const UI: [string, string][] = [
  ["ring", "background"],
  ["ring", "card"],
  ["input", "background"],
  ["input", "card"],
];

describe.each([":root", ".dark"] as const)("%s contrast", (selector) => {
  const t = theme(selector);
  it.each(TEXT)("text %s on %s is at least 7:1", (fg, bg) => {
    expect(ratio(t[fg], t[bg])).toBeGreaterThanOrEqual(7);
  });
  it.each(UI)("%s on %s is at least 3:1", (fg, bg) => {
    expect(ratio(t[fg], t[bg])).toBeGreaterThanOrEqual(3);
  });
});
