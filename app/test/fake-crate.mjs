#!/usr/bin/env node
// Stand-in for `uv run crate` in tests and fixture runs: same argv, stdout and stderr contract.
// FAKE_CRATE_LOG, if set, gets one JSON line {argv, stdin} per call.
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

if (process.env.FAKE_CRATE_FAIL) {
  process.stderr.write("boom: engine failed\n");
  process.exit(1);
}
if (cmd === "scan") {
  await progress(3);
  console.log(JSON.stringify({ added: 1, updated: 2, removed: 0, total: 3 }));
} else if (cmd === "index") {
  await progress(4);
  console.log(JSON.stringify({ total: 4 }));
} else if (cmd === "apply-approved") {
  await progress(2);
  console.log(JSON.stringify({ results: [
    { id: "t1", action: "library", status: "ok", dest: "/x/Techno/A - B.aiff" },
    { id: "t2", action: "quarantine", status: "error", error: "source is not a file" },
  ] }));
} else if (cmd === "lookup") {
  if (!existsSync(tokenFile)) {
    console.log(JSON.stringify({ error: "no Discogs token" }));
    process.exit(1);
  }
  await progress(3);
  console.log(JSON.stringify({ looked: 4, matched: 2, possible: 1, unmatched: 1 }));
} else if (cmd === "rekordbox-sync") {
  console.log(JSON.stringify({ ok: true, tracks: 3, missing: 1, notImported: 2, updatedAt: "2026-12-06T09:00:00Z" }));
} else if (cmd === "rekordbox-playlist") {
  console.log(JSON.stringify({ ok: true, path: "/x/crate-import.xml", count: 2, name: "Crate import" }));
} else if (cmd === "discogs-wants" || cmd === "discogs-collection") {
  await progress(2);
  console.log(JSON.stringify({ ok: true, username: "dj", items: 2 }));
} else if (cmd === "discogs-release") {
  const id = Number(argv[argv.length - 1]);
  console.log(JSON.stringify({ id, title: "Fetched", artist: "A", styles: [], tracks: [{ position: "A1", title: "B", artist: "A", remix: null }] }));
} else if (cmd === "wantlist-like" || cmd === "vinyl-note" || cmd === "view") {
  console.log(JSON.stringify({ ok: true }));
} else if (cmd === "bandcamp-sync") {
  await progress(2);
  console.log(JSON.stringify({ ok: true, total: 4, inLibrary: 1, downloaded: 1, missing: 2, updatedAt: "2026-12-07T10:00:00+00:00" }));
} else if (cmd === "bandcamp-download") {
  await progress(1);
  console.log(JSON.stringify({ downloaded: 1, failed: [] }));
} else if (cmd === "import-list") {
  console.log(JSON.stringify({ files: [
    { path: "/dl/Album.zip", name: "Album.zip", folder: "", size: 1000, mtime: 1765100000 },
    { path: "/dl/EP/b.aiff", name: "b.aiff", folder: "EP", size: 2000, mtime: 1765000000 },
  ] }));
} else if (cmd === "import-move") {
  const { paths } = JSON.parse(stdin);
  console.log(JSON.stringify({ moved: paths.map((p) => ({ from: p, to: `/imports/${path.basename(p)}` })), failed: [] }));
} else if (cmd === "rekordbox-status") {
  console.log(JSON.stringify({ ok: true, running: false, queued: 2, pendingPlaylistOps: 1, backups: [{ name: "master-20261207-020304", createdAt: "2026-12-07T02:03:04" }] }));
} else if (cmd === "playlists-view" && existsSync(path.join(path.dirname(settings), "playlists-view.json"))) {
  console.log(readFileSync(path.join(path.dirname(settings), "playlists-view.json"), "utf8"));
} else if (cmd === "playlists-view") {
  console.log(JSON.stringify({ nodes: [{ id: "1", name: "02 Gigs", parentId: "root", kind: "folder", seq: 1, trackIds: [], locked: false, pending: false }], tracks: {}, pending: 0, conflicts: [], recentlyDeleted: [] }));
} else if (cmd === "playlist-ops") {
  const body = JSON.parse(stdin);
  if (body.ops?.[0]?.id === "locked") {
    console.log(JSON.stringify({ error: '"00 Inbox" is managed by Crate and rebuilt on every write; duplicate it to edit a copy' }));
    process.exit(1);
  }
  console.log(JSON.stringify(body.dismiss ? { ok: true, pending: 0 } : { ok: true, pending: body.ops.length, ids: body.ops.map((_, i) => `o${i + 1}`) }));
} else if (cmd === "playlist-undo") {
  console.log(JSON.stringify({ ok: true, undone: 'Renamed 02 Gigs to "Gigs"', pending: 0 }));
} else if (cmd === "playlist-redo") {
  console.log(JSON.stringify({ error: "Nothing to redo" }));
  process.exit(1);
} else if (cmd === "playlist-changes") {
  console.log(JSON.stringify({ changes: [
    { id: "o1", at: "2026-12-07T10:00:00+00:00", label: 'Renamed 02 Gigs to "Gigs"' },
    { id: "o2", at: "2026-12-07T10:00:00+00:00", label: "Added 3 tracks to 02 Gigs › Vrijdag", conflict: "Vrijdag no longer exists" },
  ] }));
} else if (cmd === "playlist-write") {
  console.log(JSON.stringify({ ok: true, backup: "master-20261207-020304", applied: 3, conflicts: 0 }));
} else if (cmd === "rekordbox-queue") {
  console.log(JSON.stringify({ ok: true, queued: Object.values(JSON.parse(stdin)).filter((v) => v !== null).length }));
} else if (cmd === "rekordbox-write") {
  console.log(JSON.stringify({ ok: true, backup: "master-20261207-020304", tags: 3, ratings: 1, colors: 467, playlists: 92 }));
} else if (cmd === "gig-context") {
  console.log(JSON.stringify({ tags: { style: ["deep"] }, bpm: [118, 132], gigs: [{ name: "spatkauf", date: "2026-10-03" }] }));
} else if (cmd === "gig-check") {
  console.log(JSON.stringify({ constraints: JSON.parse(stdin) }));
} else if (cmd === "gig-build") {
  const rows = [{ id: "l1", rbId: "9", section: "opener", why: "132 BPM", alts: [] }, { id: "l2", rbId: null, section: "middle", why: "130 BPM", alts: [] }];
  console.log(JSON.stringify({ ok: true, id: JSON.parse(stdin).id, rows, name: "Opening", date: "2026-12-20", audio: false, note: "" }));
} else if (cmd === "gig-save" || cmd === "gig-migrate") {
  console.log(JSON.stringify({ ok: true }));
} else if (cmd === "views-export") {
  console.log(JSON.stringify({ ok: true, backup: "master-20261207-020304", tags: 0, ratings: 0, colors: 0, playlists: 95, sets: 1, notInRekordbox: [{ id: "l4", artist: "Ben Klock", title: "Subzero" }] }));
} else if (cmd === "rekordbox-restore") {
  const name = argv[argv.indexOf("--name") + 1];
  if (name === "master-20990101-000000") {
    console.log(JSON.stringify({ error: "Close Rekordbox first" }));
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, restored: name }));
} else if (cmd === "similar") {
  const id = argv[argv.indexOf("--id") + 1];
  if (id === "nope") {
    console.log(JSON.stringify({ error: "This track is not analysed yet: run Analyse" }));
    process.exit(1);
  }
  const mode = argv[argv.indexOf("--mode") + 1];
  console.log(JSON.stringify({ id, mode, results: [{ id: "l2", scope: "library", artist: "Amelie Lens", title: "Higher", score: 0.9, reason: "90% gelijk" }] }));
} else if (cmd === "suggest") {
  console.log(JSON.stringify({ id: argv[argv.indexOf("--id") + 1], suggestions: [{ tag: "deep", source: "neighbours", score: 0.7, why: "7/10 buren: deep" }] }));
} else if (cmd === "tagcheck") {
  console.log(JSON.stringify({ outliers: [], missing: [] }));
} else if (cmd === "tagcheck-ignore") {
  console.log(JSON.stringify({ ok: true }));
} else if (cmd === "audio-status") {
  console.log(JSON.stringify({ model: "effnet", installed: true, models: true, fpcalc: false, analysed: 3, total: 4 }));
} else if (cmd === "analyze") {
  await progress(2);
  console.log(JSON.stringify({ model: "effnet", analysed: 2, cached: 1, failed: [], total: 4 }));
} else if (cmd === "map") {
  console.log(JSON.stringify({ mode: argv[argv.indexOf("--mode") + 1], count: 0, method: "pca", cached: false }));
} else if (cmd === "dupes") {
  await progress(2);
  console.log(JSON.stringify({ groups: [], tracks: 4, failed: [] }));
} else if (cmd === "token" || cmd === "bandcamp-cookie") {
  // Like the engine: --set and --clear print {ok:true}; only --status prints {set}.
  const file = cmd === "token" ? tokenFile : path.join(path.dirname(settings), "bandcamp-cookie");
  if (argv.includes("--set")) writeFileSync(file, stdin);
  if (argv.includes("--clear")) rmSync(file, { force: true });
  console.log(JSON.stringify(argv.includes("--status") ? { set: existsSync(file) } : { ok: true }));
} else if (cmd === "answer") {
  const body = JSON.parse(stdin);
  if (body.answer === "bad") {
    console.log(JSON.stringify({ error: "answer not allowed" }));
    process.exit(1);
  }
  console.log(JSON.stringify(body.kind === "bulk" ? { ok: true, count: body.ids.length } : { ok: true }));
} else {
  console.log(JSON.stringify({ error: `unknown command ${cmd}` }));
  process.exit(1);
}
