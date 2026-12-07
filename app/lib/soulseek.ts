const SUFFIX = /\s\(\d+\)/g; // Discogs artist disambiguation: "Name (2)"
const FEAT_GROUP = /[([]\s*(?:feat\.?|ft\.?|featuring)\s[^)\]]*[)\]]/gi;
const ORIGINAL = /[([]\s*original(?:\s+mix)?\s*[)\]]/gi;
const FEAT = /(?:^|\s)(?:feat\.?|ft\.?|featuring)\s[^()[\]]*/gi;

const clean = (s: string) =>
  s.replace(FEAT_GROUP, " ").replace(ORIGINAL, " ").replace(FEAT, " ").replace(/[()[\]-]/g, " ").replace(/\s+/g, " ").trim();

/** Soulseek search text: album → "Artist Title", track → "Artist Title Remixer". Soulseek reads "-word" as an
 *  exclusion and brackets or feat. narrow the results, so those go; remix names inside brackets stay. */
export function soulseekQuery(artist?: string | null, title?: string | null, remix?: string | null) {
  const a = clean((artist ?? "").replace(SUFFIX, ""));
  const t = clean(title ?? "");
  const r = clean((remix ?? "").replace(SUFFIX, ""));
  const extra = r && !t.toLowerCase().includes(r.toLowerCase()) ? r : "";
  return [a, t, extra].filter(Boolean).join(" ");
}
