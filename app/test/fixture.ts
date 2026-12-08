// Builds a throwaway crate home (settings, state, index, audio, cache) and points the app at it.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Families, TagSets } from "@/lib/types";

export const FAKE_CRATE = path.join(__dirname, "fake-crate.mjs");
export const FAKE_FFMPEG = path.join(__dirname, "fake-ffmpeg.mjs");
/** `crate vocab` with the engine's default settings (tests/test_vocab.py keeps it true); the fake engine answers it. */
export const VOCAB: { families: Families; tagSets: TagSets; keys: Record<string, string> } =
  JSON.parse(readFileSync(path.join(__dirname, "../../tests/fixtures/vocab.json"), "utf8"));

const track = (over: Record<string, unknown>) => ({
  verdict: "ok", reason: "", format: "MP3 320", cutoffKhz: 19.8, spectrum: { khz: [1, 10, 20], db: [0, -20, -80] }, ...over,
});

export function makeFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), "crate-app-"));
  for (const d of ["inbox", "library/Techno", "quarantine", "cache", "outside"]) mkdirSync(path.join(dir, d), { recursive: true });
  const audio = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
  writeFileSync(path.join(dir, "inbox/a.mp3"), audio);
  writeFileSync(path.join(dir, "library/Techno/x.aiff"), audio);
  writeFileSync(path.join(dir, "outside/secret.mp3"), audio);
  writeFileSync(path.join(dir, "cache/a.png"), Buffer.from("png"));
  writeFileSync(path.join(dir, "outside/b.png"), Buffer.from("png"));
  const p = (f: string) => path.join(dir, f);

  writeFileSync(p("state.json"), JSON.stringify({
    meta: { title: "Inbox", summary: "3 new", updatedAt: "2026-12-05T10:00:00Z" },
    tracks: {
      t1: track({ order: 1, file: "a.mp3", path: p("inbox/a.mp3"), artist: "A", title: "B", spectrogram_png: p("cache/a.png"), status: "proposed",
        sourceName: "Soulseek Downloads", genreSuggestions: ["Techno", "Minimal"], chosenGenre: "",
        discogs: { match: true, releaseId: 1, url: "https://www.discogs.com/release/1", title: "A – B EP", label: "KNTXT", catno: "KNTXT001", year: 2021, styles: ["Techno"], genres: ["Electronic"], matchedTrack: "B" } }),
      out: track({ order: 2, file: "secret.mp3", path: p("outside/secret.mp3"), artist: "C", title: "D", spectrogram_png: p("outside/b.png"),
        sourceName: "Downloads", inLibrary: true, status: "in_library", discogs: { match: false } }),
      up: track({ order: 3, file: "up.mp3", path: p("inbox/../outside/secret.mp3"), artist: "E", title: "F",
        discogs: { match: "possible", releaseId: 2, url: "https://www.discogs.com/release/2", title: "E – Compilation", label: "Label", catno: "L002", year: 2005, styles: [], genres: [], matchedTrack: "" } }),
    },
    questions: {},
  }));
  const lib = [
    { id: "l1", artist: "Charlotte de Witte", title: "Selected", genre: "Techno", label: "KNTXT", year: 2021, bpm: 132, key: "8A", format: "AIFF", cutoffKhz: 21.5, verdict: "ok" },
    { id: "l2", artist: "Amelie Lens", title: "Higher", genre: "Techno", label: "Lenske", year: 2019, bpm: 130, key: "5A", format: "MP3 320", cutoffKhz: 16, verdict: "suspect" },
    { id: "l3", artist: "Bicep", title: "Glue", genre: "Electronica", label: "Ninja Tune", year: 2017, bpm: 128, key: "2A", format: "AIFF", cutoffKhz: 20.5, verdict: "ok" },
    { id: "l4", artist: "Ben Klock", title: "Subzero", genre: "Techno", label: "Ostgut Ton", year: null, bpm: null, key: null, format: "AIFF", cutoffKhz: null, verdict: "broken" },
  ];
  writeFileSync(p("library.json"), JSON.stringify({
    updatedAt: "2026-12-05T10:00:00Z",
    tracks: Object.fromEntries(lib.map((t) => [t.id, {
      ...t, file: `${t.artist} - ${t.title}.aiff`, path: t.id === "l1" ? p("library/Techno/x.aiff") : p(`library/${t.id}.aiff`),
      spectrum: null, spectrogram_png: null, duration: 300, mtime: 0, size: 1000,
    }])),
  }));
  writeFileSync(p("settings.json"), JSON.stringify({
    sources: [p("inbox")], library: p("library"), quarantine: p("quarantine"),
    state: p("state.json"), libraryIndex: p("library.json"), cache: p("cache"), rekordboxIndex: p("rekordbox.json"),
  }));
  chmodSync(FAKE_CRATE, 0o755);
  chmodSync(FAKE_FFMPEG, 0o755);
  process.env.CRATE_SETTINGS = p("settings.json");
  process.env.CRATE_CMD = FAKE_CRATE;
  process.env.CRATE_FFMPEG = FAKE_FFMPEG;
  process.env.CRATE_ROOT = dir;
  return { dir, p };
}

const ORIGIN = "http://127.0.0.1:3000";
export const req = (url: string, init: RequestInit = {}) =>
  new Request(ORIGIN + url, { ...init, headers: { host: "127.0.0.1:3000", ...(init.headers as Record<string, string>) } });
export const postJson = (url: string, body: unknown, headers: Record<string, string> = {}, method = "POST") =>
  req(url, { method, body: JSON.stringify(body), headers: { "content-type": "application/json", origin: ORIGIN, ...headers } });
export const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
