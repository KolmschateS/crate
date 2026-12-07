type Named = { artist?: string | null; title?: string | null };

const squash = (s: string) => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Artist + title key that ignores Unicode form, case, punctuation, "(Original Mix)" and Discogs "(2)" suffixes. */
export const matchKey = (artist?: string | null, title?: string | null) =>
  `${squash((artist ?? "").replace(/\s\(\d+\)/g, ""))}|${squash((title ?? "").replace(/[([]\s*original(?:\s+mix)?\s*[)\]]/gi, ""))}`;

/** Lookup for "have it": "library" if the DJ folder has the track, else "inbox" if a download has it, else null. */
export function haveIn(index: { tracks?: Record<string, Named> } | null, state: { tracks: Record<string, Named> }) {
  const keys = (tracks: Record<string, Named>) => new Set(Object.values(tracks).map((t) => matchKey(t.artist, t.title)));
  const lib = keys(index?.tracks ?? {}), inbox = keys(state.tracks);
  return (artist?: string | null, title?: string | null): "library" | "inbox" | null => {
    if (!artist || !title) return null;
    const k = matchKey(artist, title);
    return lib.has(k) ? "library" : inbox.has(k) ? "inbox" : null;
  };
}
