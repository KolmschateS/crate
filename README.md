# Crate

A local app for DJs. Crate scans your download folders (Soulseek, Downloads), catches fake bitrates with spectrum analysis, looks up releases on Discogs, and lets you approve tracks. Approved tracks are converted to AIFF in one DJ folder that Rekordbox reads. You can also browse your DJ folder with a spectrogram and a player.

Everything runs on your machine: a Python engine (`crate/`) and a Next.js web app (`app/`) that calls it.

## Requirements

- macOS or Linux
- [ffmpeg](https://ffmpeg.org) (`ffmpeg` and `ffprobe` on your PATH)
- [uv](https://docs.astral.sh/uv/) (installs Python 3.12+ and the engine's dependencies)
- [Bun](https://bun.sh) (or Node 20+)
- Optional: a [Discogs personal token](https://www.discogs.com/settings/developers) for release lookups
- Optional: the [Claude Code CLI](https://docs.claude.com/en/docs/claude-code) (`claude`) for "Ask Claude", which researches tracks Discogs did not find

## Quick start

```sh
git clone <this repo> crate
cd crate
make setup   # uv sync + bun install
make start   # builds the app and serves it
```

Open http://127.0.0.1:4317 and go to **Settings** (set `PORT` to use another port, e.g. `PORT=5000 make start`):

1. Set your **Sources** (folders to scan) and your **DJ folder**. Defaults: `~/Soulseek Downloads/complete`, `~/Downloads`, `~/Music/Crate/Bandcamp`, `~/Music/Crate/Imports` and `~/Music/DJ`. A source that does not exist is skipped.
2. Paste your **Discogs** token.

Then press **Scan** in the Inbox, review the tracks, approve and apply.

## Where your data lives

Crate keeps its own files in `~/Music/Crate/.crate/`, never in this repo:

| File | What |
|------|------|
| `settings.json` | Sources, DJ folder, quarantine folder and the paths below. Created with defaults on first run. |
| `state.json` | The inbox: scanned tracks, your answers, lookups |
| `library.json` | Index of your DJ folder (tags, quality, spectrum) |
| `scan-cache.json` | Analysis per downloaded file, so a rescan only analyzes new or changed files |
| `cache/` | Spectrogram images, and in `cache/preview/` FLAC copies of AIFF files for the player |
| `discogs-token` | Your Discogs token (mode 600, never printed or logged) |
| `wantlist.json`, `vinyl.json`, `releases.json` | Your Discogs wantlist and collection with your likes and label notes, and cached tracklists |
| `bandcamp.json` | Your Bandcamp purchases with their status, and what Crate downloaded |
| `bandcamp-cookie` | Your Bandcamp `identity` cookie (mode 600, never printed or logged) |
| `rekordbox.json` | Your Rekordbox tracks, My Tags and ratings, read from a copy of `master.db` |
| `rekordbox-queue.json` | Tag and rating edits waiting to be written to Rekordbox |
| `rekordbox-owned.json` | IDs of the Rekordbox playlists and folders Crate made |
| `playlist-ops.json` | Changes to your own Rekordbox playlists waiting to be written (see Playlists) |
| `compass.json` | The frozen angle per tag behind the fingerprints |
| `gigs.json` | The gig maker's constraints, locks and picks per gig folder (see Sets) |
| `sets.json` | The old Sets tab's sets, read once to turn them into playlists (see Sets) |

Suspect files go to `~/Music/Crate/Quarantine` by default. Set `CRATE_SETTINGS` to use another settings file.

## Safety

- Your DJ folder is only read. Crate never moves, renames or retags files that are already there; it only adds new AIFF files, and never overwrites an existing name.
- A downloaded original is removed only after its AIFF was written and tagged successfully, and only when it lies inside one of your sources.
- Tracks you mark as fake or broken are moved unchanged to the quarantine folder.

## Verdicts

- `ok`: the frequency cutoff fits the claimed quality (lossless/320 about 19.5 to 22 kHz, 256 about 19, 192 about 18 to 19, 128 about 16).
- `suspect`: the cutoff is far below the claim, such as a "320" or FLAC that stops at 16 kHz. That is almost always an upscaled 128 kbps file. Check the spectrogram.
- `broken`: ffprobe or ffmpeg cannot read or decode the file.

## CLI

The app calls the engine; you can also run it yourself. Every command takes `--settings <file>` and prints one JSON object. Long commands print progress as JSON lines on stderr.

| Command | What it does |
|---------|--------------|
| `uv run crate scan [--no-cache]` | Scan all sources into the inbox state |
| `uv run crate index` | Build or refresh the index of your DJ folder (read-only) |
| `uv run crate lookup [--limit N]` | Look up inbox tracks on Discogs (max 60 requests per minute) |
| `uv run crate apply-approved` | Convert approved tracks to AIFF in the DJ folder; move quarantined ones |
| `uv run crate answer` | Store an answer from stdin, e.g. `{"kind":"track","id":"<id>","answer":"approve"}` |
| `uv run crate patch [--json '<patch>']` | Deep-merge a change into the state; never touches your answers |
| `uv run crate token --set \| --status \| --clear` | Store (from stdin), check or remove the Discogs token |
| `uv run crate bandcamp-cookie --set \| --status \| --clear` | Store (from stdin), check or remove the Bandcamp cookie |
| `uv run crate bandcamp-sync` | Read your Bandcamp collection and check which purchases are in your DJ folder |
| `uv run crate bandcamp-download --key K \| --missing` | Download one purchase, or all missing ones, as AIFF |
| `uv run crate import-list` / `import-move` | List audio and zips in Downloads; move the paths from stdin (`{"paths": [...]}`) into Imports |
| `uv run crate compass [--rebuild]` | Fix the fingerprints' genre compass in `compass.json` (once; see Fingerprint) |

`uv run crate --help` lists every command and flag.

## Rekordbox

Crate reads your Rekordbox 7 library, hands it new tracks, and writes My Tags, ratings, track colours and its own playlists back. Reading never opens, writes or locks anything in the Rekordbox folder; writing only happens when you ask for it, with Rekordbox closed, after a backup.

- `uv run crate rekordbox-sync` copies `master.db` (with its `-wal` and `-shm` files) from `~/Library/Pioneer/rekordbox` into `~/Music/Crate/.crate/rekordbox-snapshot/` and reads only that copy. It writes every Rekordbox track (path, title, artist, BPM, key, genre, rating, My Tags, colour, date added, last change to the track or its My Tags, whether the file exists), your My Tag groups (plus the `families` and `tagSets` from settings) and your playlist tree (`playlists`: `{id, name, parentId, kind: folder|list|smart, seq, trackIds}`; smart lists have no `trackIds`, Rekordbox does not store their members) to `~/Music/Crate/.crate/rekordbox.json`, and reports how many DJ-folder tracks Rekordbox does not have yet.
- `uv run crate rekordbox-playlist [--name NAME]` writes those not-yet-imported tracks as a rekordbox XML playlist to `~/Music/Crate/Rekordbox/crate-<date-time>.xml`. Run `rekordbox-sync` first.

To import the XML in Rekordbox 7:

1. Preferences > Advanced > Database > rekordbox xml > Imported Library: pick the XML file.
2. Preferences > View > Layout: turn on "rekordbox xml" so it shows in the tree.
3. Open rekordbox xml in the tree and drag the playlist into Collection or into a playlist.

The folders are the `rekordbox`, `rekordboxIndex`, `rekordboxExport` and `rekordboxBackups` keys in `settings.json`.

### Writing to Rekordbox

In the Library, open a track and toggle its My Tags or set its 0–5 star rating. The rows are your own Rekordbox My Tag categories (family, style, sound, use) plus three Crate tag sets: `energy` (e1–e5), `mood` (dark, neutral, bright) and `mix` (tool, track, long intro, long outro). Energy and mood hold one tag per track (picking one drops the other); the other rows take several, so a track can have more than one family.

Rekordbox allows at most 4 My Tag categories and 128 tags in total, so Crate never adds a category: each tag set lives inside one of yours. The `tagSets` key in `settings.json` maps them, by default energy → `use`, mood → `sound`, mix → `use`, with `oneOf` for the sets that hold one tag per track:

```json
"tagSets": {
  "energy": {"category": "use", "tags": ["e1", "e2", "e3", "e4", "e5"], "oneOf": true},
  "mood": {"category": "sound", "tags": ["dark", "neutral", "bright"], "oneOf": true},
  "mix": {"category": "use", "tags": ["tool", "track", "long intro", "long outro"], "oneOf": false}
}
```

In Rekordbox the tags show under their category (e1–e5 under use); Crate's editor shows each set as its own row. A tag counts as a set's tag by its name, wherever it lives. Edits are queued in `rekordbox-queue.json` (a muted dot marks them) and written together with ⋯ › Write to Rekordbox. That item is disabled while Rekordbox runs.

- `uv run crate rekordbox-queue` merges edits from stdin, keyed by Rekordbox content ID: `{"123": {"myTags": {"add": ["house"], "remove": ["deep"]}, "rating": 4}}`. `null` clears a track.
- `uv run crate rekordbox-status` reports whether Rekordbox runs, the number of queued tracks and the backups.
- `uv run crate rekordbox-write` refuses while Rekordbox runs (`{"error": "Close Rekordbox first"}`), backs up, adds the tag sets' tags that are missing inside their category (`newTags`; your own tags are never changed, a name you already use anywhere is skipped, and it stops with an error when a set's category does not exist or the tags would pass 128), removes repeated My Tag rows on a track (`duplicates`), writes the queued tags and ratings, sets track colours and genres, rebuilds Crate's playlists, commits, clears the queue and syncs again. The editor shows the three sets before the first write, so you can queue them right away.

A write sets the colour of every track with a family tag: house Yellow, techno Blue, electro Purple, trance Pink, break Orange, ambient Aqua, function Green (Red stays free). With several family tags the first in that order wins; tracks without one keep their colour. The mapping and a sticker symbol per family are the `families` key in `settings.json`.

A write also sets the Genre of every track with a family tag to its families in that order, capitalised and joined: `House`, `House / Techno` (`genres` in its output; `newGenres` lists the genre names it had to add). Tracks without a family keep their genre. Crate changes only Rekordbox's database, never the file: Rekordbox's **Reload Tag** reads the file's genre tag again and undoes it. Set `"writeGenre": false` in `settings.json` to leave genres alone.

### Inbox tagging

In the Inbox, the **Tags** section of a track's sheet takes the same My Tags and 0–5 stars as the Library's editor, plus the tag suggestions from Audio (when the track is analysed). They are stored on the inbox track in `state.json` (`intake: {myTags, rating}`), not in Rekordbox yet:

- **Apply** writes the track's families as the AIFF's genre tag (`House / Techno`); without a family it writes the genre you picked before. Files already in the DJ folder are never retagged.
- Once Rekordbox has imported the applied file, every `rekordbox-sync` (also the one after a write) carries the tags and rating into `rekordbox-queue.json` and marks the track `carried`; the next write puts them in Rekordbox. Nothing you set in Rekordbox is overwritten: a tag the track has, a tag queued for removal, an energy or mood tag when the track has one of that set already, and a rating when it has one, are skipped. After that the tags are edited in the Library; the Inbox no longer changes them.
- Until then the row shows **Waiting for Rekordbox import**, and a write reports how many tracks wait (`waitingForImport`). The **Applied** filter lists the applied tracks.
- Each inbox track records when Crate first saw it (`downloadedAt`; for tracks from before this, the file's modification time), shown in its row.

Crate builds normal playlists (not smart lists) from your tags, rebuilt on every write:

- `01 Genre/<Family>/<family> - <style>` for every family and style that share a track, plus `<family> ★5`; `01 Genre/Use/<use tag>`. Sorted by rating, then BPM.
- `00 Inbox` at the top: DJ-folder tracks without a family tag or without a rating. The Library's Untagged filter and its "tagged" count use the same rule.
- `98 Smarts/<D-M-YYYY> dump` for each day that tracks were added to Rekordbox, over the whole history.

Ownership: Crate records the ID of every playlist and folder it makes in `rekordbox-owned.json` and only ever deletes or recreates those. It skips a list when you already have one with that name in the same folder (`08-10-2026 dump` counts as `8-10-2026 dump`), never creates empty lists, and keeps a folder of its own when you put a playlist of yours in it. The first write moves your existing children of `01 Genre` into `99 Legacy/01 Genre (old)`; nothing is deleted. Crate never touches cues, beatgrids, analysis files or file paths.

### Backups and restore

Before every write and restore Crate copies `master.db`, `master.db-wal`, `master.db-shm`, `masterPlaylists6.xml` and `rekordbox-owned.json` (those that exist) into `~/Music/Crate/Backups/master-<YYYYMMDD-HHMMSS>/` and keeps the newest 20.

Settings › Rekordbox backups lists them with a Restore button (disabled while Rekordbox runs). `uv run crate rekordbox-restore --name master-<YYYYMMDD-HHMMSS>` does the same: it refuses while Rekordbox runs, backs up the current state, copies the backup's files back (removing a newer `-wal`/`-shm` the backup does not have) and syncs again.

## Playlists

Crate edits your own Rekordbox playlist tree: folders, lists and the tracks in them. Edits are queued in `~/Music/Crate/.crate/playlist-ops.json` and reach `master.db` only on a write, with the same checks as Write to Rekordbox: refused while Rekordbox (or `rekordboxAgent`) has the library open, after a backup.

- **Ops.** `createFolder`, `createList`, `rename`, `moveNode`, `deleteNode`, `duplicate`, `addTracks`, `moveTracks`, `removeTracks` and `setOrder` (freezes a sorted view as the list's order). Playlists are named by their Rekordbox ID, tracks by their Rekordbox content ID; a new folder or list gets a `tmp:<uuid>` ID that later ops can use. A list can hold a track more than once: `moveTracks` and `removeTracks` name each entry as `{trackId, occurrence}` (0 is its first copy in the list).
- **Rebase.** Every op is stored with the sibling or track right before its position. When you changed the list or folder in Rekordbox since, the op still lands after that anchor, or at its index when the anchor is gone. Only an op whose playlist or track no longer exists becomes a conflict: it is skipped, listed with its reason, and kept until you dismiss it.
- **Locked.** Crate's own playlists (`rekordbox-owned.json`: `01 Genre`, `00 Inbox`, the dumps, the views in `04 Crates`) are rebuilt on every write, so ops on them, or into them, are refused: duplicate one to edit a copy. Deleting a folder that holds one is refused too. Smart lists are read-only (Rekordbox does not store their tracks); duplicating a folder leaves its smart lists out.
- **Delete** removes the playlist (with what a folder holds) from Rekordbox, never a file. Until the write it is listed under `recentlyDeleted`; dismissing the delete brings it back.
- **Writing.** Write to Rekordbox (`rekordbox-write`) also writes the queued playlist changes (`playlistOps`, `playlistConflicts` in its output); **Write playlist changes** (`playlist-write`) writes only them. Written ops leave the queue, conflicts and ops added meanwhile stay, and the redo stack is cleared.

| Command | What it does |
|---|---|
| `uv run crate playlists-view` | The tree from `rekordbox.json` with the queue applied: `{nodes: [{id, name, parentId, kind: folder\|list\|smart, seq, trackIds, locked, pending, conflict?}], tracks, pending, conflicts, recentlyDeleted}` |
| `uv run crate playlist-ops` | Queues `{ops: [...]}` from stdin (1–500; every ID must exist, positions in range, names 1–128 characters; one bad op refuses them all), or drops one with `{dismiss: id}`; answers with the new tree (`view`) and `changes`, so one call serves a whole edit |
| `uv run crate playlist-undo` / `playlist-redo` `[--count N]` | Takes back the last N queued ops (a whole gesture), or queues them again; answers like `playlist-ops` |
| `uv run crate playlist-changes` | The queue in words, such as `Added 3 tracks to 02 Gigs › Vrijdag › opener`, with each conflict's reason |
| `uv run crate playlist-write` | Backs up, writes only the queued playlist changes, syncs again |

The app's routes: `GET /api/playlists`, `POST /api/playlists/ops`, `POST /api/playlists/undo` and `/redo` (`{count}`), `GET /api/playlists/changes`, `POST /api/playlists/write` (a `playlistWrite` job). `GET /api/rekordbox/status` counts the queue as `pendingPlaylistOps`.

## Wantlist

The Wantlist tab shows your Discogs wantlist, read with your Discogs token. Crate never writes to Discogs.

- `uv run crate discogs-wants` reads your username and every wantlist page into `~/Music/Crate/.crate/wantlist.json`.
- `uv run crate discogs-release <id>` reads one release's tracklist into `releases.json` and prints it. The app does this the first time you open a release.
- Likes (the heart) stay in `wantlist.json` only. A re-sync keeps them.
- The copy button puts a Soulseek search on the clipboard: "Artist Title" for a release, "Artist Title Remixer" for a track. It leaves out `-` (Soulseek reads `-word` as "exclude"), brackets, "(Original Mix)", "feat. …" and Discogs suffixes like "(2)".
- "in library" or "in inbox" means a track with the same artist and title (ignoring case, Unicode form and punctuation) is in your DJ folder index or your inbox. Before you open a release, only its own artist and title are compared.

## Vinyl

The Vinyl tab registers your records and prints labels for them. It is separate from your DJ folder.

- `uv run crate discogs-collection` reads every release in your Discogs collection (all folders, with the folder name) into `vinyl.json`, with the Media and Sleeve Condition and Notes you filled in on Discogs (`condition: {media, sleeve}`, `discogsNotes`). It reports how many records have a condition.
- Per track you set tags, BPM, key and a ♥ for the best track; per side the RPM; per record a short note. The tags are the same vocabulary as the Library's tag editor (your Rekordbox My Tags plus energy, mood and mix); **Apply to all tracks** adds one tag to every track of the record. The release's Discogs styles show as a hint. Crate never fills these in for you. They are stored in `vinyl.json` under `notes` (`tracks.<position>.tags`) and survive every re-sync. The record's family is the family most of its tracks carry; the vinyl API also gives the count per family.
- An older note's record-wide family and styles are copied onto every track's tags once the tracklist is cached (on `discogs-collection` or `discogs-release`), then dropped.
- Families are the same `families` key in `settings.json` that sets the Rekordbox colours, for example `{"house": {"color": "Yellow", "symbol": "▲"}}`; the colour must be a Rekordbox colour name (Pink, Red, Orange, Yellow, Green, Aqua, Blue, Purple). Without it Crate uses house ▲, techno ●, electro ■, trance ◆, break ✚, ambient ○ and function ★.
- Tick records to queue them, then press **Print labels**. The print view lays them out on A4 sheets of Avery L7160 labels (21 per sheet, 63.5 × 38.1 mm). "Start at label" reuses a partly used sheet. Print from the browser with margins set to none and scale at 100 %, or save as PDF. Turn on **Colour** to print the family symbol in its colour.
- Each label shows the record's fingerprint (see below), the RPM, catno and artist, the tracks per side with their family symbols, BPM and key (blank lines to fill in by pen where empty), V for a vocal track and ♥ for the best track, the condition as media/sleeve grade (for example `VG+/VG`) with your note, and a QR code to the Discogs release. **Colour** adds a bar on the top edge split by family share and a coloured ring round the fingerprint. The same label fits a CD case.
- `/vinyl/print?test=1` is a test sheet: one A4 with fingerprint variants at 10, 14 and 18 mm, to print once and judge what you can read in a dark booth.

## Fingerprint

A fingerprint is a small black-and-white glyph of a track's or record's My Tags. The Library shows it next to tagged titles and large in the track sheet; the Vinyl tab in its list and record sheet, and on every label. The ⓘ next to a large glyph explains the layers.

- **Shape**: every family and style tag has a fixed direction on a circle, the genre compass. The shape is a round body that points towards the track's families (a long tip) and styles (a short one), so pure techno points up, house × techno points both ways and dub techno is techno with a bump.
- **Grain** (energy): sparse dots for e1–e2, half for e3, dense for e4–e5.
- **Fill** (mood): dark is a black shape with white dots, bright a white shape with black dots, neutral the same with a thinner outline.
- **Bars** (mix): a bar on the left for a long intro, on the right for a long outro.
- **Tick** (BPM): a short tick at the edge, from 100 BPM bottom left through 125 at the top to 150 bottom right.
- **Arrow** (use): an opener has an arrow bottom left pointing in, a closer one bottom right pointing out.

A record's fingerprint adds up its tracks: tags by share of the tracks, energy the rounded mean, mood the majority, BPM the median.

`uv run crate compass` places the tags once and writes `compass.json` in `~/Music/Crate/.crate/`: tags that share tracks (Rekordbox and vinyl) sit next to each other (spectral ordering of their positive pointwise mutual information), families are at least 20° apart, and tags without data sit between the families. Then the compass is frozen, so a fingerprint keeps its shape as you tag more. `--rebuild` places them again; every fingerprint changes shape. Without `compass.json` the app shows no fingerprints.

## Bandcamp

The **Bandcamp** tab lists what you bought on Bandcamp, shows whether each purchase is already in your DJ folder, and downloads the missing ones as AIFF. Bandcamp has no official API for fans; Crate uses the same requests as your fan page, at most one per second.

1. In **Settings**, set your **Bandcamp username** (the name in `bandcamp.com/<name>`). Your collection must be public.
2. Press **Sync**. Crate reads every purchase and matches its tracks against your DJ folder index on artist and title (ignoring case, accents and punctuation). Status: **In library**, **Downloaded**, **In inbox** (downloaded, waiting in the inbox) or **Missing**. Physical-only purchases without a download are left out.
3. To download, paste your Bandcamp `identity` cookie in **Settings**: log in at bandcamp.com, open your browser's developer tools, go to Application (Chrome) or Storage (Safari, Firefox) › Cookies › bandcamp.com, and copy the value of `identity`. Crate stores it with mode 600, sends it only to bandcamp.com, and never prints it. When it expires, Crate asks for a fresh one.
4. Press **Download missing**, or **Download** on one row. Albums are unzipped into `~/Music/Crate/Bandcamp/<Artist - Title>/`. That folder is one of your sources, so **Scan** in the Inbox picks the files up for the usual check.

The folder is the `bandcamp` key in `settings.json`. Settings from before this feature get the key and the source once; if you remove the source later, Crate leaves it out.

## Zips

**Scan** first unpacks every zip in the Bandcamp folder and in `~/Music/Crate/Imports` (the `imports` key in `settings.json`; added once to your sources like the Bandcamp folder), including subfolders but not hidden ones. Each zip goes into a folder with its name next to it (`Album.zip` → `Album/`, or `Album (2)/` when that exists), flat: only audio (AIFF, FLAC, WAV, MP3, M4A, OGG, Opus) and JPG/PNG artwork come out, never `__MACOSX` or hidden files, and never outside the folder. The unpacked files keep the zip's date, so the same scan checks them. The zip then moves to the Trash. A zip that cannot be unpacked (corrupt, encrypted, over 4 GiB unpacked) stays where it is and the scan reports it. Zips in your other sources are left alone.

## Import from Downloads

**Import** in the Inbox lists the audio files and zips in `~/Downloads` (up to three folders deep, without hidden folders or apps), grouped by folder, newest first, with a search and the total size. Tick files or a whole folder and press **Move n items to Crate**: after you confirm, they move into `~/Music/Crate/Imports` (a file in a subfolder goes to `Imports/<that folder>/`; an existing name gets ` (2)`, nothing is overwritten) and a Scan starts, which unzips the zips. Crate only moves files whose real path is inside one of the import folders, so a link pointing elsewhere is refused. The folders to list are the `importFrom` key in `settings.json` (a list; default `["~/Downloads"]`).

## Audio

Optional sound analysis: tracks that sound like or mix with a track, My Tag suggestions, a tag check and duplicate recordings. It runs on your machine and is not part of a normal install.

```sh
make audio
```

This installs the `audio` extra (Essentia with TensorFlow, Python 3.12 wheels for macOS arm64/x86_64 and Linux x86_64), installs Chromaprint's `fpcalc` with Homebrew if you have it (otherwise install it yourself), and downloads the models into `~/Music/Crate/.crate/models/`, checking each file's size and sha256. A later `make setup` (`uv sync`) removes the extra again; run `make audio` once more.

**Model licence.** The Essentia models ([discogs-effnet](https://essentia.upf.edu/models.html#discogs-effnet) and its `genre_discogs400` head) are licensed CC BY-NC-SA 4.0: non-commercial use only. They are downloaded to your machine and never committed to this repo.

| Command | What it does |
|---------|--------------|
| `uv run crate analyze [--model effnet] [--limit N]` | Embed library and inbox tracks: Rekordbox ★5 tracks without a family first, then the `00 Inbox` rule, then the rest. Three 30 s excerpts per track on 4 worker processes: about 12 minutes for 2,000 tracks on an Apple-silicon Mac. A file that crashes the decoder, or takes longer than 120 s, fails alone; the run goes on. A track is analysed again only when its path, size or modification time changes; a stopped run resumes. |
| `uv run crate similar --id ID [--mode sound\|mix\|tags] [--k 10]` | `sound`: cosine on the audio vectors. `mix`: sound neighbours within ±6 % BPM and a Camelot-compatible key (same, ±1, relative major/minor; Rekordbox BPM and key first, file tags otherwise). `tags`: cosine on My Tags, including vinyl tracks whose note has `tags`. |
| `uv run crate suggest --id ID` | Tags the track lacks: shared by at least 4 of its 10 nearest tagged sound neighbours ("7/10 buren: deep"), or mapped from its Discogs styles with probability ≥ 0.1 ("Discogs: Deep House 0.41"). Never writes tags. |
| `uv run crate tagcheck` | Family outliers (fewer than 20 % of the 10 nearest tagged neighbours share the family) and missing styles (6 or more of them share a non-family tag the track lacks). |
| `uv run crate tagcheck-ignore` | Hide an item from stdin, `{"id": "…", "kind": "outlier"\|"missing", "tag": "…"}`; kept in `tagcheck.json`. |
| `uv run crate dupes` | Group the same recordings across library and inbox by fingerprint. Reports only; never moves or deletes a file. |
| `uv run crate audio-status` | Extra, models and `fpcalc` installed; tracks analysed out of the total. |

Files, all in `~/Music/Crate/.crate/`: `audio/<model>/vectors.npy` (float32, L2-normalised), `audio/<model>/index.json` (id → row, path, mtime, size), `audio/effnet/styles.json` (top 10 Discogs styles per track), `fingerprints.json` (per path and mtime), `dupes.json`, `tagcheck.json` and `models/`.

Settings: `audioModel` is the model behind sound, mix, suggest and the tag check (`effnet`). `styleMap` maps a Discogs style to your My Tags, such as `"Deep House": ["house", "deep"]`; tags that are not in your Rekordbox vocabulary are skipped.

**Duplicates.** `fpcalc -raw` fingerprints the first 120 s. Two tracks are compared at the offset where most of their identical fingerprint items line up (at least 10), and count as one recording when at most 25 % of the bits differ over at least 100 aligned items (about 12 s). The same audio re-encoded differs in about 2–15 % of its bits, unrelated music in about 50 %.

In the app, the Library track sheet shows **Lijkt op** with **Klinkt als** and **Mixt met**, and dashed tag suggestions: a click queues the tag for **Write to Rekordbox**. **Settings › Audio** shows whether the extra is installed and starts **Analyse**.

## Tag-studio

The **Tag** tab is a workspace for tagging one track after another. The left column is the queue, the middle column is the current track and the right column holds its tags.

- **Queue.** The smart lists, each with its count:
  - **★5 zonder tag**: rating 5 and no family tag.
  - **Uitschieters**: the tag check's family outliers, for example "electro? 9/10 buren: house".
  - **Mist style**: the tag check's missing styles.
  - **00 Inbox**: no family or no rating.
  - **Vinyl**: vinyl tracks without a family tag. Only records whose tracklist is cached appear here.

  Queued edits count. A list stays as it was when you picked it, so tagging a track does not shift the queue; pick the list again to refresh it.
- **Current track.** Title, artist, BPM, key and format, play controls for the [player bar](#player) and buttons to jump to ¼, ½ and ¾. **Lijkt op** lists tracks that sound like or mix with this one. **Tags overnemen** copies that track's tags from every row except the one-of sets (energy and mood) (its family replaces yours), and you can adjust them afterwards.
- **Tags.** Every tag group, with energy and mood one-of, and the rating. The suggestions from `crate suggest` show as dashed chips with their reason: a click adds one, **Neem suggesties over** adds all of them. For a tag check item, **Negeer** hides it for good (`tagcheck-ignore`).
- **Vinyl tracks** have no player and no rating. Their suggestions come from tracks with the same tags (`similar --mode tags`), and the record's Discogs styles show as a hint. Edits are saved in the record's note (`tracks.<position>.tags`), the same as in the Vinyl tab.
- **Saving.** Digital edits go through the Rekordbox queue, as in the Library, and reach Rekordbox only when you press **Write to Rekordbox**. That button is disabled while Rekordbox is running.
- **Counter.** The top shows tagged tracks out of the tracks in Rekordbox, and **vandaag**: how many tracks you changed in this tab today. That count is kept in this browser only.
- **Keyboard** (also under **?**, off while you type in a field):

  | Key | Action |
  |-----|--------|
  | Space | Play this track, or pause and resume it |
  | Q / W / E | Jump to ¼, ½ or ¾ |
  | J / K | 15 s back or forward |
  | 1–7 | Toggle the families in vocabulary order |
  | Shift+1–5 | Set the first to fifth tag of the energy set (e1–e5) |
  | Enter | Accept all suggestions |
  | ← / → | Previous or next track |

## Library workspace

The **Library** tab browses your DJ folder by what you tagged in Rekordbox, not by file genre, and edits your Rekordbox playlists (see Playlists).

- **Left pane** (from 1280 px; the panel button shows or hides it, on a phone it opens as a sheet): your saved **Views**, your **Rekordbox folders** and the **Filters** of the collection.
- **Folder tree**: expand and collapse; **+** makes a folder or playlist inside the selected folder or after the selected list, **✦** a gig playlist from a description (see Gig maker); right-click or **⋯** to rename (inline), duplicate, delete, open in a new pane or make a subfolder or playlist; drag a folder or list to move it (onto a folder's middle to put it inside, its top or bottom edge to put it before or after). Crate's own lists show a lock: editing one offers **Make an editable copy** (a duplicate in `04 Crates`). Smart lists are greyed and read-only. A dot marks what changed since the last write; a deleted playlist waits under **Recently deleted** with **Restore** until the write.
- **Panes**: the collection plus up to three panes side by side, resized by dragging the line between them. A pane shows a playlist (its # column is the list's order), a folder (all tracks of its lists), a saved view, the tracks similar to one (**Similar** in the selection bar) or a Spectrum selection; a playlist or folder pane can switch to **Set view** (see Sets). Clicking a tree node opens it in the focused pane, **⌘-click** in a new one. Panes, their columns, widths and Set view are remembered in this browser. When the row is narrow (1100 px with both sidebars) the panes narrow, and with three panes the second and third share a column with tabs on top, so the row never scrolls sideways. On a phone one pane shows at a time (the tabs above switch) and **Add to…** replaces dragging.
- **Selecting and dragging**: click a row, **⇧-click** for a range, **⌘-click** to add or remove one (a tap on a phone). Drag the selection onto a playlist pane or a list in the tree to add it (a line shows where); hold **⌥** while dragging from one playlist to another to move instead; drag inside a playlist to reorder. A track already in the list is added again, with a note where it already is ("already at #4"). Tracks that are not in Rekordbox yet cannot go in a playlist.
- **Keys**: **A** Add to… (recent lists first, search, pick several), **Delete**/**Backspace** removes the selection from a playlist, **Space** or double-click plays, **Enter** opens the track, **↑/↓** move, **P** toggles preview on select, **⌘Z** / **⇧⌘Z** undo and redo a whole gesture.
- **Columns** per pane (cover, artist, title, tags, BPM, key, energy, rating, time, added, label, year, format, cutoff); a narrow pane drops the least important first. Sorting a playlist pane is only a view: **Keep this order** makes it the list's order, the # header goes back to it.
- **Edits show at once**: the tree and the panes change as you drop, and the engine queues the change in the background (one call per gesture; its answer is the new tree). A refused change is taken back with its reason.
- **n changes for Rekordbox** in the header lists the queued changes (undo any one of them), conflicts with **Dismiss**, and **Write playlist changes** (disabled while Rekordbox runs). When Rekordbox closes with changes waiting, Crate asks to write them.
- **Filters** of the collection, each option with how many tracks it would give: the My Tag groups and tag sets (family, style, sound, use, energy, mood, mix; tags in one group are OR, groups are AND), BPM from–to, Camelot key (with **±1 compatible**: the key, its neighbours and its relative), rating at least, in Rekordbox / not in Rekordbox / untagged / missing files, format and verdict. Queued edits count as tags already. The file's genre tag is only searchable.
- **Collection header**: where you are (All tracks, or the view's name), the active filters as chips with ×, the number of tracks, the sort (added, newest first by default; last change; rating; BPM; key in Camelot order 1A, 1B, 2A…; energy e1–e5; artist; title) and **Save view**.
- The collection's filters, sort and view live in the URL, so back/forward and links work.
- **Save view** stores `{name, filters, sort}` in `~/Music/Crate/.crate/views.json` (through `uv run crate view`). In a view's menu, **Also in Rekordbox (04 Crates)** sets `exportToRekordbox` and keeps a snapshot of its tracks' Rekordbox content ids in `trackIds`, refreshed every time you open the view; **Write to Rekordbox** writes those views as lists in `04 Crates`.

## Player

One player serves the whole app. It appears at the bottom (above the tab bar on a phone) once you play a track from a track's sheet, the Tag tab or a list of similar tracks, and keeps playing while you switch tabs.

- **Bar.** Title and artist (click to open the track's sheet; an inbox track opens in the Inbox), the fingerprint, BPM and key, play/pause and 15 s back and forward. The track's spectrogram is the seek bar: click or drag to jump, or use ← and → while it has focus. Space plays or pauses anywhere except in a field.
- **Panel** (the list button on the right): **Up next** is the queue (add with **Play next** or **Add to queue** in a sheet, reorder, remove; a finished track starts the next one), **History** the last 200 tracks played in this browser, **Recommended** the tracks that sound like or mix with the one playing.
- **AIFF.** Chrome cannot play AIFF. The first time you play an AIFF (or any format other than MP3, M4A, AAC, WAV, FLAC, Ogg or Opus) Crate converts it once with ffmpeg to a lossless FLAC copy in `cache/preview/` (about 1.5 s for a 9-minute track) and serves that from then on. The original file is only read. A copy is made again when the file changes; old copies stay until you delete the folder.

## Spectrum

The **Spectrum** tab lays your tracks out on one map, so tracks that are alike sit together.

- **Op geluid**: every analysed digital track (library and inbox), placed by its audio vector. Run `make audio` and **Analyse** first.
- **Op tags**: every digital and vinyl track with a My Tag, placed by which tags it has. A vinyl track's id is `vinyl:<release id>:<position>`.

`uv run crate map --mode sound|tags` makes the layout: UMAP on cosine distance with a fixed seed (`umap-learn`, part of the `audio` extra), or PCA when UMAP is not installed or there are 15 tracks or fewer. It writes `map-sound.json` / `map-tags.json` (`points: [{id, x, y}]`, 0..1) to `~/Music/Crate/.crate/` and only lays the map out again when its input changes (a hash of the ids and their vectors). On 2,000 tracks a new layout takes about 10 s; an unchanged one returns at once. The tab runs it once per mode each time you open it.

On the map you can colour by family (Rekordbox colours; grey without a family, the first family when a track has more) or highlight one tag. Show digital, vinyl or both. Scroll to zoom, drag to pan, **Reset zoom** to go back. Hover shows artist – title · tags. Click a dot to open the Library track sheet or the record's vinyl panel. Shift-drag to select a group, then **Tag toevoegen…**: digital tracks are queued for **Write to Rekordbox** (tracks not in Rekordbox are skipped), vinyl tracks get the tag in their record's note.

**3D** (next to 2D) lifts the same map into a space: the floor is the 2D layout, the height is BPM (over the BPM filter's range, else 100–150), energy (e1–e5) or rating (★1–★5, a queued rating first), picked under **Height**. Tracks without that value sit grey on the floor. Drag to turn and tilt, scroll to zoom, **Reset view** to go back; nearer dots are larger and stronger. Hover and click work as in 2D; select in 2D. Nothing moves by itself.

**Show set** draws a set (a gig folder in `02 Gigs`, its lists in order) as a line through its tracks in play order, in 2D and 3D, each stop numbered by its place in the set; click a number to open that track. Set tracks the map does not show (not analysed, or filtered out) are listed under the map as not on the map.

## Sets

A set is a playlist folder: `02 Gigs/<date> <name>` with one list per section (opener, start, middle, end, close, or any names you like), in play order. There is no separate Sets tab any more: `/sets` opens the Library with a short notice. Sets reach Rekordbox like every other playlist change, through **Write playlist changes** (or Write to Rekordbox); Crate does not own or rebuild them.

**Set view** (the toggle in the header of any playlist or folder pane) shows the pane as a set: a folder's own lists are its sections (smart lists and subfolders are left out), a single list is one section.

- **Building.** Each row shows artist – title, BPM, Camelot key, energy (e1–e5), the family symbol and the duration; the top shows the track count and total length. Every edit is a playlist op: drag a row onto another row to put it before that one, or onto a section to put it at its end. As in the workspace, a drag to another section copies and **⌥**-drag moves; inside a section it reorders. With the grip focused, ↑ and ↓ move a track, across into the next section at its edge. **×** removes a row.
- **Transitions.** Between two rows: the BPM jump in % (orange above 6 %), ✓ when the keys mix (same key, one step on the Camelot wheel, or the relative major/minor) or ✗ when they clash, and the energy step.
- **Flow chart.** BPM (line), energy (dashed) and key clashes (red ticks) along the set.
- **Next track.** Tracks that mix with the last one, or with the row whose name you click (`similar --mode mix`: ±6 % BPM, compatible key), in the set's style (the gig's families and avoided styles, else the families most of its tracks have), nearest first to where the energy is heading. **+** adds one right after that row; **Add tracks** searches the library and adds to a chosen section. Tracks that are not in Rekordbox yet cannot go in a playlist.
- **Playing.** ▷ plays a row in the [player](#player); **Play set** plays the first track and queues the rest.
- **Add to playlist** is also on a library track's sheet, on the Similar rows, in Spectrum's selection bar and as **Add queue to playlist** in the player's Up next panel (the workspace's Add to… dialog).

### Gig maker

**New playlist from description** (the ✦ button next to the tree's **+** buttons, and in Set view) turns a sentence ("1h15 opening at Spatkauf on 20 December, deep and dubby from 122 to 127, no vocals, like my last Spatkauf gig") into a planned gig folder:

1. **Read with Claude** runs the `claude` CLI once with `gig-prompt.md`, your text and `crate gig-context`, with no tools (`--tools ""`), no MCP servers (`--strict-mcp-config`) and an empty temp folder as working directory. Claude sees only your text, your tag names, your library's BPM range and past gig names and dates (the dated folders in `02 Gigs`, queued ones included); never track names or files. `crate gig-check` clamps its answer and drops tags you do not have.
2. Check the constraints: name, date, minutes, BPM start/end and an optional curve (`position:BPM`, positions 0–1), an energy curve (`position:1–5`), families with a weight, styles to include and avoid, no vocals, minutes per section and a past gig it should sound like. **Plan playlist** plans it and queues the ops for `02 Gigs/<date> <name>` (and `02 Gigs` when you have none) with a list per non-empty section, then opens it in a new pane in Set view. Tracks Rekordbox does not have yet are skipped and listed.
3. The planner fills the minutes slot by slot (a beam search over the library): it follows the BPM and energy curves (tracks without an energy tag are not judged on energy), prefers Camelot-compatible keys and BPM steps under 6 %, prefers your families and styles, skips avoided styles (and `vocal` with no vocals) and the tracks of your last three gigs, and with **sounds like** leans towards that gig's sound when tracks are analysed (otherwise it says "Sound similarity skipped"). Each row shows why it was picked.
4. Per row in Set view: **⇄** swaps in one of five alternatives (with their why), the lock keeps the track in its place, and **Regenerate** (or the form under Gig constraints) plans the gig again: the locked tracks stay where they are, the swapped-out ones are left out, and the other tracks of the folder's lists are replaced by ops.

A gig's constraints, description, locks (Rekordbox ids), swapped-out tracks (library ids) and the planner's picks (why and alternatives per Rekordbox id) live in `~/Music/Crate/.crate/gigs.json`, keyed by the folder's playlist id: `{migrated?, gigs: {<folder id>: {constraints, description, locked, excluded, picks}}}`. A folder made by the gig maker has a `tmp:` id until the next write; the write gives its entry the real id.

Needs a logged-in `claude` CLI for step 1; the planner itself runs locally.

**From the old Sets tab.** The first time the Library loads the playlist tree after a Rekordbox sync, `crate gig-migrate` turns each set in `sets.json` into queued playlist ops in the same layout, with its planner fields as the folder's `gigs.json` entry (notes are dropped: Rekordbox has no place for them). A set that was already exported to `02 Gigs` stays as it is: its folder keeps its entry, and it (with `02 Gigs`) leaves `rekordbox-owned.json`, so it is yours to edit and writes no longer rebuild it. `sets.json` itself is left untouched.

Views in `views.json` (`{views: {<id>: {name, trackIds, exportToRekordbox}}}`) with `exportToRekordbox: true` are written on every write as owned lists `04 Crates/<name>`, tracks in view order; a view you stop exporting loses its list on the next write.

| Command | What it does |
|---------|--------------|
| `uv run crate views-export` | `rekordbox-write` (exported views included) |
| `uv run crate gig-context` | What Claude may see: `{tags, bpm: [min, max], gigs: [{name, date}]}` |
| `uv run crate gig-check` | Clamp constraints from stdin; prints `{constraints}` or `{error}` |
| `uv run crate gig-build` | Plan the gig for a playlist folder from stdin, `{"constraints": {…}, "id": "<folder id or tmp:…>", "description"?: "…"}` (a folder already in the tree: again around its locked tracks); keeps the constraints and picks in `gigs.json` and prints `{ok, id, rows: [{id, rbId, artist, title, section, why, alts, locked?}], name, date, audio, note}`; the app turns the rows into playlist ops |
| `uv run crate gig-save` | Merge `{id, constraints?, description?, locked?, excluded?, picks?}` from stdin into that gig's `gigs.json` entry |
| `uv run crate gig-migrate` | Once: the sets in `sets.json` become queued `02 Gigs` folders (see above); prints `{ok, migrated, skipped}` |

## Development

```sh
make dev    # Next.js dev server on 127.0.0.1:4317 (PORT=… to change)
make test   # pytest + vitest
make lint   # ruff + eslint
```

The engine tests need `ffmpeg`. The app tests use a fake engine (`app/test/fake-crate.mjs`); `app/test/engine-contract.test.ts` checks its commands and the app's (`app/lib/engine.ts`) against `crate commands`. See [app/README.md](app/README.md) for app notes.

## Project layout

```
crate/               Python engine: scan, index, Discogs lookup, apply, state, Rekordbox read/write
tests/               Engine tests (pytest)
research-prompt.md   Prompt for "Ask Claude" research
gig-prompt.md        Prompt that turns a gig description into planner constraints
app/                 Next.js web app (Bun)
  app/               Pages and API routes
  components/        UI
  lib/server/        Settings, engine calls, background jobs
  test/              Route tests with a fake engine
```

## License

MIT, see [LICENSE](LICENSE).
