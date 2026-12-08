#!/usr/bin/env node
// Stand-in for `uv run crate` in tests and fixture runs: same argv, stdout and stderr contract.
// FAKE_CRATE_LOG, if set, gets one JSON line {argv, stdin} per call.
// `commands` lists the faked commands; test/engine-contract.test.ts checks them against the real engine.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const [cmd] = argv;
const stdin = readFileSync(0, "utf8");
if (process.env.FAKE_CRATE_LOG) appendFileSync(process.env.FAKE_CRATE_LOG, JSON.stringify({ argv, stdin }) + "\n");
const settings = argv[argv.indexOf("--settings") + 1] ?? ".";
const tokenFile = path.join(path.dirname(settings), "discogs-token");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const delay = Number(process.env.FAKE_CRATE_DELAY_MS ?? 50);
const progress = async (total) => {
  for (let done = 1; done <= total; done++) {
    process.stderr.write(JSON.stringify({ event: "progress", done, total, file: `track-${done}.mp3` }) + "\n");
    await sleep(delay);
  }
};
const flag = (name) => argv[argv.indexOf(name) + 1];
const answer = (out) => console.log(JSON.stringify(out));
/** Like the engine: an {error} answer exits 1. */
const fail = (error) => {
  answer({ error });
  process.exit(1);
};
const ok = () => answer({ ok: true });

const discogsSync = async () => {
  await progress(2);
  answer({ ok: true, username: "dj", items: 2 });
};
const secret = () => {
  // Like the engine: --set and --clear print {ok:true}; only --status prints {set}.
  const file = cmd === "token" ? tokenFile : path.join(path.dirname(settings), "bandcamp-cookie");
  if (argv.includes("--set")) writeFileSync(file, stdin);
  if (argv.includes("--clear")) rmSync(file, { force: true });
  answer(argv.includes("--status") ? { set: existsSync(file) } : { ok: true });
};

const fakes = {
  commands: () => answer({ commands: Object.fromEntries(Object.keys(fakes).map((name) => [name, {}])) }),
  scan: async () => {
    await progress(3);
    answer({ added: 1, updated: 2, removed: 0, total: 3 });
  },
  index: async () => {
    await progress(4);
    answer({ total: 4 });
  },
  "apply-approved": async () => {
    await progress(2);
    answer({ results: [
      { id: "t1", action: "library", status: "ok", dest: "/x/Techno/A - B.aiff" },
      { id: "t2", action: "quarantine", status: "error", error: "source is not a file" },
    ] });
  },
  lookup: async () => {
    if (!existsSync(tokenFile)) fail("no Discogs token");
    await progress(3);
    answer({ looked: 4, matched: 2, possible: 1, unmatched: 1 });
  },
  "rekordbox-sync": () => answer({ ok: true, tracks: 3, missing: 1, notImported: 2, updatedAt: "2026-12-06T09:00:00Z" }),
  "rekordbox-playlist": () => answer({ ok: true, path: "/x/crate-import.xml", count: 2, name: "Crate import" }),
  "discogs-wants": discogsSync,
  "discogs-collection": discogsSync,
  "discogs-release": () => {
    const id = Number(argv[argv.length - 1]);
    answer({ id, title: "Fetched", artist: "A", styles: [], tracks: [{ position: "A1", title: "B", artist: "A", remix: null }] });
  },
  "wantlist-like": ok,
  "vinyl-note": ok,
  view: ok,
  "bandcamp-sync": async () => {
    await progress(2);
    answer({ ok: true, total: 4, inLibrary: 1, downloaded: 1, missing: 2, updatedAt: "2026-12-07T10:00:00+00:00" });
  },
  "bandcamp-download": async () => {
    await progress(1);
    answer({ downloaded: 1, failed: [] });
  },
  "import-list": () => answer({ files: [
    { path: "/dl/Album.zip", name: "Album.zip", folder: "", size: 1000, mtime: 1765100000 },
    { path: "/dl/EP/b.aiff", name: "b.aiff", folder: "EP", size: 2000, mtime: 1765000000 },
  ] }),
  "import-move": () => {
    const { paths } = JSON.parse(stdin);
    answer({ moved: paths.map((p) => ({ from: p, to: `/imports/${path.basename(p)}` })), failed: [] });
  },
  "rekordbox-status": () => answer({ ok: true, running: false, queued: 2, pendingPlaylistOps: 1, backups: [{ name: "master-20261207-020304", createdAt: "2026-12-07T02:03:04" }], importPlaylist: { path: "/x/Import into Rekordbox.m3u8", count: 2 } }),
  "playlists-view": () => {
    const file = path.join(path.dirname(settings), "playlists-view.json");
    if (existsSync(file)) return console.log(readFileSync(file, "utf8"));
    answer({ nodes: [{ id: "1", name: "02 Gigs", parentId: "root", kind: "folder", seq: 1, trackIds: [], locked: false, pending: false }], tracks: {}, pending: 0, conflicts: [], recentlyDeleted: [] });
  },
  "playlist-ops": () => {
    const body = JSON.parse(stdin);
    if (body.ops?.[0]?.id === "locked") fail('"00 Inbox" is managed by Crate and rebuilt on every write; duplicate it to edit a copy');
    answer(body.dismiss ? { ok: true, pending: 0 } : { ok: true, pending: body.ops.length, ids: body.ops.map((_, i) => `o${i + 1}`) });
  },
  "playlist-undo": () => answer({ ok: true, undone: 'Renamed 02 Gigs to "Gigs"', pending: 0 }),
  "playlist-redo": () => fail("Nothing to redo"),
  "playlist-changes": () => answer({ changes: [
    { id: "o1", at: "2026-12-07T10:00:00+00:00", label: 'Renamed 02 Gigs to "Gigs"' },
    { id: "o2", at: "2026-12-07T10:00:00+00:00", label: "Added 3 tracks to 02 Gigs › Vrijdag", conflict: "Vrijdag no longer exists" },
  ] }),
  "playlist-write": () => answer({ ok: true, backup: "master-20261207-020304", applied: 3, conflicts: 0 }),
  "rekordbox-queue": () => answer({ ok: true, queued: Object.values(JSON.parse(stdin)).filter((v) => v !== null).length }),
  "rekordbox-write": () => answer({ ok: true, backup: "master-20261207-020304", tags: 3, ratings: 1, colors: 467, playlists: 92 }),
  "gig-context": () => answer({ tags: { style: ["deep"] }, bpm: [118, 132], gigs: [{ name: "spatkauf", date: "2026-10-03" }] }),
  "gig-check": () => answer({ constraints: JSON.parse(stdin) }),
  "gig-build": () => {
    const rows = [{ id: "l1", rbId: "9", section: "opener", why: "132 BPM", alts: [] }, { id: "l2", rbId: null, section: "middle", why: "130 BPM", alts: [] }];
    answer({ ok: true, id: JSON.parse(stdin).id, rows, name: "Opening", date: "2026-12-20", audio: false, note: "" });
  },
  "gig-save": ok,
  "gig-migrate": ok,
  "views-export": () => answer({ ok: true, backup: "master-20261207-020304", tags: 0, ratings: 0, colors: 0, playlists: 95, sets: 1, notInRekordbox: [{ id: "l4", artist: "Ben Klock", title: "Subzero" }] }),
  "rekordbox-restore": () => {
    const name = flag("--name");
    if (name === "master-20990101-000000") fail("Close Rekordbox first");
    answer({ ok: true, restored: name });
  },
  similar: () => {
    const id = flag("--id");
    if (id === "nope") fail("This track is not analysed yet: run Analyse");
    answer({ id, mode: flag("--mode"), results: [{ id: "l2", scope: "library", artist: "Amelie Lens", title: "Higher", score: 0.9, reason: "90% gelijk" }] });
  },
  suggest: () => answer({ id: flag("--id"), suggestions: [{ tag: "deep", source: "neighbours", score: 0.7, why: "7/10 buren: deep" }] }),
  tagcheck: () => answer({ outliers: [], missing: [] }),
  "tagcheck-ignore": ok,
  "audio-status": () => answer({ model: "effnet", installed: true, models: true, fpcalc: false, analysed: 3, total: 4 }),
  analyze: async () => {
    await progress(2);
    answer({ model: "effnet", analysed: 2, cached: 1, failed: [], total: 4 });
  },
  map: () => answer({ mode: flag("--mode"), count: 0, method: "pca", cached: false }),
  dupes: async () => {
    await progress(2);
    answer({ groups: [], tracks: 4, failed: [] });
  },
  token: secret,
  "bandcamp-cookie": secret,
  // The real engine's default answer (tests/test_vocab.py keeps the fixture true), with settings' own sets and the synced tags.
  vocab: () => {
    const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {});
    const s = read(settings);
    const v = read(path.join(import.meta.dirname, "../../tests/fixtures/vocab.json"));
    answer({ ...v, families: s.families ?? v.families, tagSets: s.tagSets ?? v.tagSets, tags: read(s.rekordboxIndex ?? "").tags ?? {} });
  },
  answer: () => {
    const body = JSON.parse(stdin);
    if (body.answer === "bad") fail("answer not allowed");
    answer(body.kind === "bulk" ? { ok: true, count: body.ids.length } : { ok: true });
  },
  "settings-set": () => {
    const { sources, library, quarantine, bandcampFan } = JSON.parse(stdin);
    const saved = { ...JSON.parse(readFileSync(settings, "utf8")), sources, library, quarantine, ...(bandcampFan !== undefined && { bandcampFan }) };
    writeFileSync(settings, JSON.stringify(saved));
    answer(saved);
  },
};

if (process.env.FAKE_CRATE_FAIL) {
  process.stderr.write("boom: engine failed\n");
  process.exit(1);
}
if (!Object.hasOwn(fakes, cmd)) fail(`unknown command ${cmd}`);
await fakes[cmd]();
