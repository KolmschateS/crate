import type { Filters, Sort } from "@/lib/browse";
import type { Compass } from "@/lib/fingerprint";
import type { JobType } from "@/lib/engine";

export type Spectrum = { khz: number[]; db: number[] } | null;
export type Verdict = "ok" | "suspect" | "broken";

export type Proposal = { genre?: string; label?: string; year?: number | string; dest?: string };

/** "possible": release found, track not confirmed in its tracklist; not used for tags. */
export type Discogs =
  | { match: true | "possible"; releaseId?: number; url?: string; title?: string; label?: string; catno?: string; year?: number | string; styles?: string[]; genres?: string[]; matchedTrack?: string; thumb?: string | null }
  | { match: false };

export type InboxTrack = {
  id: string;
  order?: number;
  file?: string;
  source?: string;
  sourceName?: string;
  inLibrary?: boolean;
  discogs?: Discogs;
  genreSuggestions?: string[];
  chosenGenre?: string;
  /** The DJ's My Tags and rating; `carried` once queued for Rekordbox after it imported the applied file. */
  intake?: { myTags: string[]; rating: number; carried?: boolean };
  /** When Crate first saw the file (ISO). */
  downloadedAt?: string;
  artist?: string;
  title?: string;
  /** The file's BPM and key tags. */
  bpm?: string | null;
  key?: string | null;
  /** `key` as Camelot, stored by the engine (or filled from its key table); null when unknown. */
  camelot?: string | null;
  format?: string;
  cutoffKhz?: number | null;
  verdict?: Verdict;
  reason?: string;
  spectrum?: Spectrum;
  proposal?: Proposal;
  sources?: { label?: string; url?: string }[];
  confidence?: string;
  status?: string;
  answer?: string;
  edit?: Proposal;
  note?: string;
  error?: string;
  duplicate_of?: string | null;
  /** The inbox track this one repeats (set by /api/state). */
  duplicateId?: string;
  /** File size in bytes (set by /api/state when the file is readable). */
  size?: number;
  hasAudio?: boolean;
  hasSpectrogram?: boolean;
};

export type Question = {
  id: string;
  order?: number;
  title?: string;
  body?: string;
  trackId?: string;
  options?: string[];
  answer?: string;
  note?: string;
};

export type CrateState = {
  meta: { title?: string; summary?: string; updatedAt?: string };
  tracks: Record<string, Omit<InboxTrack, "id"> & { path?: string; spectrogram_png?: string }>;
  questions: Record<string, Omit<Question, "id">>;
};

export type LibraryTrack = {
  id: string;
  file?: string;
  artist?: string;
  title?: string;
  genre?: string;
  label?: string;
  year?: number | string | null;
  bpm?: number | null;
  key?: string | null;
  /** `key` as Camelot, stored by the engine (or filled from its key table); null when unknown. */
  camelot?: string | null;
  format?: string;
  duration?: number;
  cutoffKhz?: number | null;
  verdict?: Verdict;
  reason?: string;
  spectrum?: Spectrum;
  hasSpectrogram?: boolean;
  inRekordbox?: boolean | null;
  rbId?: string;
  myTags?: string[];
  rating?: number;
  color?: string | null;
  pending?: QueueEntry;
  /** From Rekordbox: when the track was added, when it or its My Tags last changed. */
  added?: string | null;
  updated?: string | null;
};

export type LibraryIndex = {
  updatedAt?: string;
  tracks: Record<string, LibraryTrack & { path?: string; spectrogram_png?: string | null }>;
};

export type RekordboxTrack = {
  path: string; title: string | null; artist: string | null; bpm: number | null; key: string | null; camelot?: string | null; genre: string | null; rating: number; exists: boolean;
  myTags?: string[]; color?: string | null; added?: string | null; updated?: string | null;
};
/** A node of the user's Rekordbox playlist tree; smart lists carry no track ids (membership is not stored). */
export type Playlist = { id: string; name: string; parentId: string; kind: "folder" | "list" | "smart"; seq: number | null; trackIds: string[] };
export type PlaylistNode = Omit<Playlist, "trackIds">;
/** `swatch`: the app's colour per theme, which the engine publishes for a default family in its default colour. */
export type Families = Record<string, { color: string; symbol: string; swatch?: { dark: string; light: string } }>;
/** settings.json `tagSets`: Crate's tag groups inside an existing My Tag category; `oneOf` keeps one tag per track. */
export type TagSets = Record<string, { category: string; tags: string[]; oneOf: boolean }>;
export type RekordboxIndex = {
  updatedAt: string; source: string; tracks: Record<string, RekordboxTrack>; tags?: Record<string, string[]>; families?: Families; tagSets?: TagSets;
  playlists?: Playlist[];
};
/** One track's queued edits in rekordbox-queue.json, keyed by Rekordbox content ID. */
export type QueueEntry = { myTags?: { add: string[]; remove: string[] }; rating?: number };
export type RekordboxStatus = {
  syncedAt: string; notImported: number; missing: number; tagged: number; inRekordbox: number; tags: Record<string, string[]>;
};
export type RekordboxWriteStatus = { ok: true; running: boolean; queued: number; pendingPlaylistOps: number; backups: { name: string; createdAt: string }[]; importPlaylist: { path: string; count: number } };
export type RekordboxMissing = { syncedAt: string | null; missing: { id: string; artist: string | null; title: string | null; path: string }[] };

/** Counts per filter option, each over the result of all the other filters. */
export type Facets = {
  tags: Record<string, Record<string, number>>; key: Record<string, number>; rating: Record<string, number>; format: Record<string, number>;
  verdict: Record<string, number>; rekordbox: Record<string, number>; playlists: Record<string, number>; bpm: { min: number; max: number } | null;
};
export type LibraryPage = {
  total: number; tracks: LibraryTrack[]; genres: string[]; formats: string[]; indexed: boolean; updatedAt?: string; rekordbox?: RekordboxStatus | null; compass?: Compass | null;
  facets?: Facets; playlists?: PlaylistNode[];
  /** settings.json families and tag sets, through `crate vocab`. */
  families: Families; tagSets: TagSets;
};
/** views.json: saved Library views; `trackIds` (library ids of tracks Rekordbox has) is the snapshot the 04 Crates export writes. */
export type SavedView = { name: string; filters: Filters; sort: Sort; exportToRekordbox: boolean; trackIds: string[]; updatedAt: string };
export type Views = { views: Record<string, SavedView> };

export type Have = "library" | "inbox" | null;
export type ReleaseTrack = { position: string; title: string | null; artist: string; remix: string | null };
export type Release = { id: number; title: string | null; artist: string; styles: string[]; thumb?: string | null; tracks: ReleaseTrack[] };
export type RecordItem = {
  artist: string; title: string | null; label: string | null; catno: string | null; year: number | null; formats: string[]; styles: string[]; thumb: string | null; uri: string; folder?: string | null;
};
export type WantItem = RecordItem & { id: string; liked: boolean; have: Have; tracks: (ReleaseTrack & { have: Have })[] | null; added?: string | null };
export type Wantlist = { updatedAt: string | null; username: string | null; items: WantItem[] };
export type TrackNote = { bpm?: string; key?: string; star?: boolean; tags?: string[] };
/** `family`/`styles` are the old record-wide fields; the engine moves them onto every track's tags. */
export type VinylNote = { family?: string; styles?: string[]; rpm?: Record<string, number>; tracks?: Record<string, TrackNote>; note?: string };
export type Condition = { media: string | null; sleeve: string | null };
export type VinylItem = RecordItem & {
  id: string; note: VinylNote; tracks: ReleaseTrack[] | null; condition?: Condition; discogsNotes?: string;
  /** How many of the record's tracks carry each family tag. */
  families: Record<string, number>;
};
export type Family = { name: string; symbol: string; color: string };
export type Vinyl = {
  updatedAt: string | null; items: VinylItem[]; families: Family[]; tags: Record<string, string[]>; tagSets: TagSets; compass: Compass | null;
  /** The engine key table (`crate vocab` keys), to read a typed key. */
  keys: Record<string, string>;
};

export type BandcampStatus = "in_library" | "in_inbox" | "downloaded" | "missing";
export type BandcampItem = {
  key: string; artist: string; title: string; type: "album" | "track"; url: string | null; purchased: string | null; art: string | null; status: BandcampStatus;
};
export type BandcampIndex = {
  updatedAt: string; fan: string;
  items: Record<string, Omit<BandcampItem, "key" | "status"> & { status: Exclude<BandcampStatus, "in_inbox">; redownload?: string }>;
  downloads: Record<string, { at: string; folder: string }>;
};
export type BandcampList = { syncedAt: string | null; fan: string | null; items: BandcampItem[] };

export type { JobType };
export type Job = {
  id: string;
  type: JobType;
  status: "running" | "done" | "error";
  progress: { done: number; total: number; file: string } | null;
  result?: unknown;
  error?: string;
  startedAt: string;
};

export type SimilarResult = { id: string; scope: "library" | "inbox" | "vinyl"; artist?: string; title?: string; score: number; reason: string };
export type TagSuggestion = { tag: string; source: "neighbours" | "discogs"; score: number; why: string };
export type AudioStatus = { model: string; installed: boolean; models: boolean; fpcalc: boolean; analysed: number; total: number };

/** A track on the Spectrum map (x, y in 0..1); `tags` include queued edits, `families` are its family tags in families order. */
export type SpectrumPoint = {
  id: string; x: number; y: number; kind: "digital" | "vinyl"; scope: "library" | "inbox" | "vinyl";
  artist?: string | null; title?: string | null; bpm?: number | string | null; key?: string | null; tags: string[]; families: string[];
  /** Digital tracks in Rekordbox. */
  rbId?: string; myTags?: string[]; rating?: number; pending?: QueueEntry;
  /** Vinyl tracks. */
  release?: string; position?: string;
};
export type SpectrumMap = { mode: "sound" | "tags"; points: SpectrumPoint[]; families: Families; tags: Record<string, string[]>; tagSets: TagSets };
