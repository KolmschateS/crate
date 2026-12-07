import { plural, safeUrl } from "@/lib/client";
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

const twinOf = (t: InboxTrack, all: InboxTrack[]) => (t.duplicateId ? all.find((x) => x.id === t.duplicateId) : undefined);

/** Duplicates in `all` (the inbox) approved together with the track they repeat: Apply would move both. */
export const approvedPairs = (all: InboxTrack[]) =>
  all.flatMap((t): [InboxTrack, InboxTrack][] => {
    const twin = twinOf(t, all);
    return t.duplicate_of && twin && isApproved(t) && isApproved(twin) ? [[t, twin]] : [];
  });

/** A duplicate whose twin (in `all`, the inbox) was not dropped: still open, or approved together with its twin, i.e.
 * no copy has been chosen yet. Takes Array.filter's arguments so FILTERS can hold it. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Array.filter's index
export function isDuplicate(t: InboxTrack, _i = 0, all: InboxTrack[] = []) {
  const twin = twinOf(t, all);
  const both = !!twin && isApproved(t) && isApproved(twin);
  return !!t.duplicate_of && (needsReview(t) || both) && !(twin?.answer === "skip" || twin?.answer === "quarantine");
}

export const FILTERS = {
  review: { label: "Review", test: needsReview },
  suspect: { label: "Suspect", test: (t: InboxTrack) => t.verdict === "suspect" },
  broken: { label: "Broken", test: (t: InboxTrack) => t.verdict === "broken" },
  duplicates: { label: "Duplicates", test: isDuplicate },
  library: { label: "In library", test: inLibrary },
  approved: { label: "Approved", test: isApproved },
  applied: { label: "Applied", test: (t: InboxTrack) => t.status === "applied" },
  all: { label: "All", test: () => true },
} as const;
export type Filter = keyof typeof FILTERS;

/** Applied, with My Tags or a rating that wait for Rekordbox to import the file before Crate can carry them over. */
export const isWaiting = (t: Pick<InboxTrack, "status" | "intake">) =>
  t.status === "applied" && !!t.intake && !t.intake.carried && (t.intake.myTags.length > 0 || t.intake.rating > 0);

export const downloadedDay = (t: Pick<InboxTrack, "downloadedAt">) =>
  t.downloadedAt ? new Date(t.downloadedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";

/** The id after `id` in `list` (the one before at the end), or null when there is none or `id` is not in it. */
export function nextId(list: { id: string }[], id: string) {
  const i = list.findIndex((t) => t.id === id);
  return i < 0 ? null : (list[i + 1] ?? list[i - 1])?.id ?? null;
}

/** The question before Apply moves files; `pairs` duplicates approved together with their twin are flagged. */
const gb = (bytes: number) => `${+(bytes / 1e9).toPrecision(2)} GB`;

/** `deleteBytes`: the approved originals' size when Apply deletes them (setting deleteOriginals). */
export const applyPrompt = (approved: number, quarantine: number, library: string, pairs = 0, deleteBytes?: number) =>
  `Move ${plural(approved, "approved track")} into ${library} as AIFF${quarantine ? ` and ${quarantine} to quarantine` : ""}` +
  (deleteBytes !== undefined ? `${quarantine ? "," : ""} and permanently delete ${plural(approved, "original")} (${gb(deleteBytes)})` : "") +
  "?" +
  (pairs ? ` ${plural(pairs, "duplicate pair")} both approved — keep one?` : "");

/** The Apply toast's line about deleted originals; empty when none were deleted. */
export const deletedLine = (deleted: number, freedBytes: number) =>
  deleted ? `Deleted ${plural(deleted, "original")} · ${gb(freedBytes)} freed` : "";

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
