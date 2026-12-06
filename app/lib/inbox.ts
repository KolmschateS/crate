import { safeUrl } from "@/lib/client";
import type { Discogs, InboxTrack, Question } from "@/lib/types";

type T = Pick<InboxTrack, "answer" | "status" | "inLibrary" | "discogs">;
const done = (t: T) => t.status === "applied" || t.status === "quarantined";
const inLibrary = (t: T) => !!t.inLibrary || t.status === "in_library";
const open = (t: T) => !done(t) && !inLibrary(t);

export const isApproved = (t: T) => (t.answer === "approve" || t.answer === "edit") && !done(t);
export const needsReview = (t: T) => (t.status || "proposed") === "proposed" && !t.answer && !inLibrary(t);
export const isAnswered = (q: Pick<Question, "answer">) => String(q.answer ?? "").trim() !== "";
export const isDone = done;
/** Open tracks Discogs has not looked at yet. */
export const needsLookup = (t: T) => open(t) && !t.discogs;
/** Open tracks Discogs did not find or only possibly found: candidates for Claude research. */
export const isUnmatched = (t: T) => open(t) && (t.discogs?.match === false || t.discogs?.match === "possible");

export const FILTERS = {
  review: { label: "Review", test: needsReview },
  suspect: { label: "Suspect", test: (t: InboxTrack) => t.verdict === "suspect" },
  broken: { label: "Broken", test: (t: InboxTrack) => t.verdict === "broken" },
  duplicates: { label: "Duplicates", test: (t: InboxTrack) => !!t.duplicate_of },
  library: { label: "In library", test: inLibrary },
  approved: { label: "Approved", test: isApproved },
  all: { label: "All", test: () => true },
} as const;
export type Filter = keyof typeof FILTERS;

export const byOrder = <V extends { order?: number }>(o: Record<string, V> | undefined) =>
  Object.entries(o ?? {})
    .map(([id, v]) => ({ ...v, id }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

export const ANSWER_LABEL: Record<string, string> = { approve: "Approved", edit: "Approved with edits", quarantine: "Quarantine", skip: "Skipped" };
export const STATUS_LABEL: Record<string, string> = { applied: "Applied", quarantined: "Quarantined", in_library: "In library" };

export type ReleaseInfo =
  | { kind: "discogs" | "possible"; discogs: Extract<Discogs, { match: true | "possible" }> }
  | { kind: "research"; label?: string; year?: number | string; confidence?: string; sources: { label?: string; url: string }[] }
  | { kind: "none" };

/** What the sheet shows about the release: the Discogs match, else Claude's research (apply writes its label/year), else a possible Discogs match, else nothing. */
export function releaseInfo(t: InboxTrack): ReleaseInfo {
  const d = t.discogs;
  if (d?.match === true) return { kind: "discogs", discogs: d };
  const { label, year } = t.proposal ?? {};
  const sources = (Array.isArray(t.sources) ? t.sources : []).filter((s): s is { label?: string; url: string } => safeUrl(s?.url));
  if (!label && (year === undefined || year === "") && !sources.length) return d?.match === "possible" ? { kind: "possible", discogs: d } : { kind: "none" };
  return { kind: "research", label, year, confidence: t.confidence, sources };
}
