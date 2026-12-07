import type { Families } from "@/lib/types";

/** Used when settings.json has no `families`; the engine's defaults (crate/settings.py), Rekordbox colour names. */
export const DEFAULT_FAMILIES: Families = {
  house: { color: "Yellow", symbol: "▲" },
  techno: { color: "Blue", symbol: "●" },
  electro: { color: "Purple", symbol: "■" },
  trance: { color: "Pink", symbol: "◆" },
  break: { color: "Orange", symbol: "✚" },
  ambient: { color: "Aqua", symbol: "○" },
  function: { color: "Green", symbol: "★" },
};
