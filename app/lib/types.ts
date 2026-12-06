export type Spectrum = { khz: number[]; db: number[] } | null;
export type Verdict = "ok" | "suspect" | "broken";

export type Proposal = { genre?: string; label?: string; year?: number | string; dest?: string };

/** "possible": release found, track not confirmed in its tracklist; not used for tags. */
export type Discogs =
  | { match: true | "possible"; releaseId?: number; url?: string; title?: string; label?: string; catno?: string; year?: number | string; styles?: string[]; genres?: string[]; matchedTrack?: string }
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
  artist?: string;
  title?: string;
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
  format?: string;
  duration?: number;
  cutoffKhz?: number | null;
  verdict?: Verdict;
  reason?: string;
  spectrum?: Spectrum;
  hasSpectrogram?: boolean;
};

export type LibraryIndex = {
  updatedAt?: string;
  tracks: Record<string, LibraryTrack & { path?: string; spectrogram_png?: string | null }>;
};

export type LibraryPage = { total: number; tracks: LibraryTrack[]; genres: string[]; formats: string[]; indexed: boolean; updatedAt?: string };

export type JobType = "scan" | "index" | "apply" | "lookup" | "research";
export type Job = {
  id: string;
  type: JobType;
  status: "running" | "done" | "error";
  progress: { done: number; total: number; file: string } | null;
  result?: unknown;
  error?: string;
  startedAt: string;
};
