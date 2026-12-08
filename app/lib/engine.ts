// The engine seam: every `crate <command>` the app runs and every background job, in one place.
// test/engine-contract.test.ts checks these names (and the fake engine's) against `crate commands`.
import { plural } from "@/lib/utils";
import { deletedLine } from "@/lib/inbox";

export const COMMANDS = [
  "scan", "index", "apply-approved", "answer", "lookup", "token", "rekordbox-sync", "rekordbox-playlist", "rekordbox-status", "rekordbox-queue",
  "rekordbox-write", "rekordbox-restore", "discogs-wants", "discogs-collection", "discogs-release", "wantlist-like", "vinyl-note", "view",
  "bandcamp-cookie", "bandcamp-sync", "bandcamp-download", "analyze", "similar", "suggest", "map", "tagcheck", "tagcheck-ignore", "dupes",
  "audio-status", "import-list", "import-move", "gig-context", "gig-check", "gig-build", "gig-save", "gig-migrate", "playlists-view",
  "playlist-ops", "playlist-undo", "playlist-redo", "playlist-changes", "playlist-write", "settings-set", "vocab",
] as const;
export type Command = (typeof COMMANDS)[number];

/** What the finished-job toast says; `warn` shows it as a warning for 12 seconds. */
export type Toast = { title: string; description?: string; warn?: boolean };

/** A job runs an engine command, or is a side job (Claude) that writes no engine files and so may run beside one. */
export type JobSpec = { label: string; done?(result: Record<string, unknown>): Toast } & ({ cmd: Command } | { side: true });

type Counts = Record<string, number | undefined>;
type Failed = { failed?: { key?: string; error: string }[] };
type ApplyResult = { results?: { id: string; action: string; status: string; error?: string }[]; deleted?: number; freedBytes?: number };

export const JOBS = {
  scan: {
    cmd: "scan", label: "Scanning sources",
    done: (r: Counts & { zipErrors?: { file: string; error: string }[] }) => {
      const zipErrors = r.zipErrors ?? [];
      const description = [
        r.unzipped ? `Unzipped ${plural(r.unzipped, "download")}` : "",
        `${r.added ?? 0} added · ${r.updated ?? 0} updated · ${r.removed ?? 0} removed · ${r.total ?? 0} in inbox`,
        zipErrors.length ? `${plural(zipErrors.length, "zip")} could not be unzipped: ${zipErrors[0].error}` : "",
      ].filter(Boolean).join("\n");
      return { title: "Scan finished", description };
    },
  },
  index: { cmd: "index", label: "Indexing DJ folder", done: (r: Counts) => ({ title: "DJ folder indexed", description: r.total != null ? plural(r.total, "track") : undefined }) },
  apply: {
    cmd: "apply-approved", label: "Applying approved tracks",
    done: ({ results: res = [], deleted = 0, freedBytes = 0 }: ApplyResult) => {
      const ok = (a: string) => res.filter((x) => x.status === "ok" && x.action === a).length;
      const errs = res.filter((x) => x.status === "error");
      const description = [`Moved ${ok("library")} to the DJ folder · quarantined ${ok("quarantine")} · ${plural(errs.length, "error")}`, deletedLine(deleted, freedBytes)].filter(Boolean).join("\n");
      if (errs.length) return { title: "Applied with errors", description: [description, ...errs.slice(0, 3).map((e) => e.error ?? e.id)].join("\n"), warn: true };
      return { title: "Applied", description };
    },
  },
  lookup: {
    cmd: "lookup", label: "Looking up on Discogs",
    done: (r: Counts) => ({ title: "Discogs lookup finished", description: [`${r.matched ?? 0} matched`, r.possible ? `${r.possible} possible` : "", `${r.unmatched ?? 0} not found`].filter(Boolean).join(" · ") }),
  },
  research: { side: true, label: "Researching tracks", done: () => ({ title: "Research finished", description: "Proposals and questions are updated." }) },
  rekordbox: {
    cmd: "rekordbox-sync", label: "Syncing Rekordbox",
    done: (r: Counts) => ({ title: "Rekordbox synced", description: `${plural(r.tracks ?? 0, "track")} · ${r.notImported ?? 0} not imported · ${r.missing ?? 0} missing` }),
  },
  playlist: { cmd: "rekordbox-playlist", label: "Making Rekordbox playlist", done: (r: Counts) => ({ title: "Playlist made", description: plural(r.count ?? 0, "track") }) },
  wantlist: { cmd: "discogs-wants", label: "Syncing Discogs wantlist", done: (r: Counts) => ({ title: "Wantlist synced", description: plural(r.items ?? 0, "release") }) },
  vinyl: { cmd: "discogs-collection", label: "Syncing Discogs collection", done: (r: Counts) => ({ title: "Collection synced", description: plural(r.items ?? 0, "record") }) },
  bandcamp: { cmd: "bandcamp-sync", label: "Syncing Bandcamp", done: (r: Counts) => ({ title: "Bandcamp synced", description: `${plural(r.total ?? 0, "purchase")} · ${r.missing ?? 0} missing` }) },
  bandcampDownload: {
    cmd: "bandcamp-download", label: "Downloading from Bandcamp",
    done: ({ downloaded = 0, failed = [] }: { downloaded?: number } & Failed) => {
      const description = [`Downloaded ${plural(downloaded, "purchase")}`, ...failed.slice(0, 3).map((f) => f.error)].join("\n");
      return failed.length ? { title: `${plural(failed.length, "download")} failed`, description, warn: true } : { title: "Bandcamp download finished", description };
    },
  },
  rbwrite: {
    cmd: "rekordbox-write", label: "Writing to Rekordbox",
    done: (r: Counts & { notInRekordbox?: unknown[] }) => {
      const missing = r.notInRekordbox?.length ?? 0;
      const description = [
        `${plural(r.tags ?? 0, "tag change")} · ${plural(r.ratings ?? 0, "rating")} · ${plural(r.colors ?? 0, "colour")} · ${plural(r.genres ?? 0, "genre")} · ${plural(r.playlists ?? 0, "playlist")}`,
        missing ? `${plural(missing, "track")} not in Rekordbox yet — import them first` : "",
        r.waitingForImport ? `${plural(r.waitingForImport, "inbox track")} waiting for Rekordbox import before their tags carry over` : "",
      ].filter(Boolean).join("\n");
      return { title: "Written to Rekordbox", description, warn: !!missing };
    },
  },
  analyze: {
    cmd: "analyze", label: "Analysing audio",
    done: ({ analysed = 0, cached = 0, failed = [] }: { analysed?: number; cached?: number; failed?: unknown[] }) => {
      const description = [`${plural(analysed, "track")} analysed`, `${cached} unchanged`, failed.length ? plural(failed.length, "failure") : ""];
      return { title: "Audio analysed", description: description.filter(Boolean).join(" · ") };
    },
  },
  dupes: {
    cmd: "dupes", label: "Finding duplicates",
    done: ({ groups = [], tracks = 0 }: { groups?: unknown[]; tracks?: number }) => ({ title: "Duplicates checked", description: `${plural(groups.length, "group")} in ${plural(tracks, "track")}` }),
  },
  map: { cmd: "map", label: "Mapping tracks" },
  gigparse: { side: true, label: "Reading the gig description" },
  playlistWrite: { cmd: "playlist-write", label: "Writing playlist changes" },
} satisfies Record<string, JobSpec>;

export type JobType = keyof typeof JOBS;
export const JOB_TYPES = Object.keys(JOBS) as JobType[];
