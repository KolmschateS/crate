import type { Family } from "@/lib/types";

/** Used when settings.json has no `families` list. */
export const DEFAULT_FAMILIES: Family[] = [
  { name: "house", symbol: "▲", color: "#EAB308" },
  { name: "techno", symbol: "●", color: "#2563EB" },
  { name: "electro", symbol: "■", color: "#9333EA" },
  { name: "trance", symbol: "◆", color: "#EC4899" },
  { name: "break", symbol: "✚", color: "#F97316" },
  { name: "ambient", symbol: "○", color: "#06B6D4" },
  { name: "function", symbol: "★", color: "#16A34A" },
];
