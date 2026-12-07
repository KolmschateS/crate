"""Writes My Tags, ratings, track colours and Crate's own playlists into Rekordbox's master.db.
Only while Rekordbox is closed, and always after a backup. Never touches cues, beatgrids, analysis, file paths or
playlists Crate did not create (except the one-time move of the old `01 Genre` children into `99 Legacy`, and the
playlist changes the user queued in playlist-ops.json)."""

import json
import os
import re
import shutil
import subprocess
from collections import Counter
from datetime import date, datetime
from pathlib import Path
from uuid import uuid4

from crate import playlists as plist
from crate import rekordbox, state
from crate.records import update
from crate.sets import SECTIONS
from crate.sets import path as sets_path
from crate.sort import family_genre
from crate.state import save

BACKUP_FILES = (*rekordbox.DB_FILES, "masterPlaylists6.xml")
KEEP = 20
COLOR_IDS = {name: cid for cid, name in rekordbox.COLORS.items()}
BACKUP_NAME = re.compile(r"master-(\d{8}-\d{6})(?:-\d+)?")
DAY_DUMP = re.compile(r"(\d{1,2})-(\d{1,2})-(\d{4}) dump")
GIGS, CRATES = "02 Gigs", "04 Crates"
MAX_MY_TAGS = 128  # Rekordbox's limit (and at most 4 categories, which is why Crate never adds one)


def running(src):
    """Names of the processes holding master.db or its WAL open (rekordboxAgent does too), plus a running
    `rekordbox`."""
    from pyrekordbox import utils

    names = {"rekordbox"} if utils.get_rekordbox_pid() else set()
    held = [str(src / n) for n in ("master.db", "master.db-wal") if (src / n).exists()]
    lsof = shutil.which("lsof") or ("/usr/sbin/lsof" if os.path.exists("/usr/sbin/lsof") else None)
    if held and lsof:  # no lsof (e.g. a Linux CI box): Rekordbox can't run there either
        r = subprocess.run([lsof, "-t", *held], capture_output=True, text=True, check=False)
        if r.returncode > 1:  # 1 = no process has them open
            raise subprocess.CalledProcessError(r.returncode, r.args, r.stdout, r.stderr)
        if pids := sorted(set(r.stdout.split())):
            ps = subprocess.run(
                ["/bin/ps", "-o", "comm=", "-p", ",".join(pids)], capture_output=True, text=True, check=True
            )
            names |= {Path(n.strip()).name for n in ps.stdout.splitlines() if n.strip()}
    return sorted(names)


def not_closed(names):
    return {"error": f"Close Rekordbox first ({', '.join(names)} still has the library open)"}


def files(cfg):
    folder = cfg["rekordboxIndex"].parent
    return folder / "rekordbox-queue.json", folder / "rekordbox-owned.json"


def load(path):
    return json.loads(path.read_text()) if path.exists() else {}


# --- backups -------------------------------------------------------------------------------------------------------


def backup(src, dest, owned, now=None, protect=None):
    """Copy master.db (+ WAL/SHM, masterPlaylists6.xml, Crate's ownership file) into dest/master-<ts>/; keep the
    newest KEEP backups (never `protect`). Copied into a dot folder first, so a half backup is never listed.
    Returns the backup's name."""
    stamp = name = f"master-{now or datetime.now():%Y%m%d-%H%M%S}"
    n = 2
    while (dest / name).exists():
        name, n = f"{stamp}-{n}", n + 1
    tmp = dest / f".{name}.tmp"
    tmp.mkdir(parents=True)
    for f in [src / n for n in BACKUP_FILES] + [owned]:
        if f.exists():
            shutil.copyfile(f, tmp / f.name)
    tmp.rename(dest / name)
    old = sorted(p for p in dest.iterdir() if BACKUP_NAME.fullmatch(p.name) and p.name != protect)
    for p in old[: max(0, len(old) - KEEP)]:
        shutil.rmtree(p)
    return name


def backups(dest):
    found = [p.name for p in dest.iterdir() if p.is_dir() and BACKUP_NAME.fullmatch(p.name)] if dest.exists() else []
    return [
        {"name": n, "createdAt": datetime.strptime(BACKUP_NAME.fullmatch(n)[1], "%Y%m%d-%H%M%S").isoformat()}
        for n in sorted(found, reverse=True)
    ]


def restore(cfg, name):
    dest, src = cfg["rekordboxBackups"], cfg["rekordbox"]
    if names := running(src):
        return not_closed(names)
    folder = dest / name
    if not BACKUP_NAME.fullmatch(name) or not (folder / "master.db").is_file():
        return {"error": f"Unknown backup: {name}"}
    _, owned = files(cfg)
    backup(src, dest, owned, protect=name)
    # master.db is copied next to the live one first and swapped in last, so a failed copy leaves it intact.
    tmp = src / ".master.db.restore"
    shutil.copyfile(folder / "master.db", tmp)
    # The live WAL/SHM go first: a newer WAL must never be replayed onto the restored db. Files missing from the
    # backup stay removed.
    for n in ("master.db-wal", "master.db-shm"):
        (src / n).unlink(missing_ok=True)
    for target in [src / n for n in BACKUP_FILES if n != "master.db"] + [owned]:
        if (folder / target.name).exists():
            shutil.copyfile(folder / target.name, target)
        else:
            target.unlink(missing_ok=True)
    os.replace(tmp, src / "master.db")
    rekordbox.sync(cfg)
    return {"ok": True, "restored": name}


def status(cfg):
    queue, _ = files(cfg)
    return {
        "ok": True,
        "running": bool(running(cfg["rekordbox"])),
        "queued": len(load(queue)),
        "pendingPlaylistOps": len(plist.load(cfg)["ops"]),
        "backups": backups(cfg["rekordboxBackups"]),
    }


# --- queue ---------------------------------------------------------------------------------------------------------


def merge_queue(queue, change):
    """Merge {contentId: {myTags: {add, remove}, rating} | null} into the queue; returns the new queue or an error."""
    if not isinstance(change, dict):
        return "body must be an object of content IDs"
    out = json.loads(json.dumps(queue))
    for cid, v in change.items():
        if not cid.isdigit():
            return f"bad content ID: {cid}"
        if v is None:
            out.pop(cid, None)
            continue
        if not isinstance(v, dict):
            return f"change for {cid} must be an object or null"
        entry = out.setdefault(cid, {})
        if "rating" in v:
            if type(v["rating"]) is not int or not 0 <= v["rating"] <= 5:
                return "rating must be a whole number from 0 to 5"
            entry["rating"] = v["rating"]
        tags = v.get("myTags")
        if tags is not None:
            lists = [tags.get(k, []) for k in ("add", "remove")] if isinstance(tags, dict) else [None]
            if not all(isinstance(x, list) and all(isinstance(n, str) for n in x) for x in lists):
                return "myTags.add and myTags.remove must be lists of tag names"
            mine = entry.setdefault("myTags", {"add": [], "remove": []})
            for key, other in (("add", "remove"), ("remove", "add")):
                for n in tags.get(key, []):
                    if n in mine[other]:
                        mine[other].remove(n)
                    if n not in mine[key]:
                        mine[key].append(n)
            if not mine["add"] and not mine["remove"]:
                del entry["myTags"]
        if not entry:
            del out[cid]
    return out


def queue(cfg, change):
    path, _ = files(cfg)
    result = {}

    def fn(data):
        out = merge_queue(data, change)
        if isinstance(out, str):
            result["error"] = out
            return
        data.clear()
        data.update(out)
        result.update(ok=True, queued=len(out))

    update(path, fn)
    return result


# --- carrying the inbox's My Tags and rating ----------------------------------------------------------------------


def open_intake(cfg):
    """Applied inbox tracks with My Tags or a rating from the DJ that are not carried into the queue yet."""
    return {
        i: t
        for i, t in state.load(cfg["state"])["tracks"].items()
        if t.get("status") == "applied"
        and (x := t.get("intake"))
        and not x.get("carried")
        and (x["myTags"] or x["rating"])
    }


def waiting(cfg):
    """How many applied inbox tracks wait for Rekordbox to import them before their tags can be carried."""
    return len(open_intake(cfg))


def carry(cfg, rb):
    """Queue the intake My Tags and rating of applied tracks Rekordbox has imported (rb: content id -> track), without
    overwriting Rekordbox: skips tags it has, tags queued for removal, a one-of tag when the track has one of that set
    and a rating it already has. Marks those tracks carried; returns how many."""
    by_path = {rekordbox.nfc(t["path"]): cid for cid, t in rb.items() if t["path"]}
    found = {
        i: (by_path[p], t["intake"])
        for i, t in open_intake(cfg).items()
        if (p := rekordbox.nfc(t.get("path") or "")) in by_path
    }
    if not found:
        return 0
    one_of = [set(s["tags"]) for s in cfg["tagSets"].values() if s.get("oneOf")]
    queue_file, _ = files(cfg)

    def fn(queue):
        change = {}
        for cid, x in found.values():
            q = queue.get(cid, {})
            mine = q.get("myTags", {"add": [], "remove": []})
            have = set(rb[cid]["myTags"]) - set(mine["remove"]) | set(mine["add"])
            add = []
            for n in x["myTags"]:
                if n not in have and n not in mine["remove"] and not any(n in s and s & have for s in one_of):
                    add.append(n)
                    have.add(n)
            change[cid] = {"myTags": {"add": add, "remove": []}}
            if x["rating"] and not rb[cid]["rating"] and "rating" not in q:
                change[cid]["rating"] = x["rating"]
        out = merge_queue(queue, change)
        queue.clear()
        queue.update(out)

    update(queue_file, fn)

    def mark(data):
        for i in found:
            data["tracks"][i]["intake"]["carried"] = True

    state.update(cfg["state"], mark)
    return len(found)


# --- pure planning -------------------------------------------------------------------------------------------------


def family_of(tags, families):
    return next((f for f in families if f in tags), None)


def canonical(name):
    """A day dump's name without leading zeros ("08-10-2026 dump" == "8-10-2026 dump")."""
    m = DAY_DUMP.fullmatch(name)
    return f"{int(m[1])}-{int(m[2])}-{m[3]} dump" if m else name


def plan(tracks, vocab, families, library):
    """The playlists Crate owns, as [{path: [folder, ...], name, ids}] in creation order; empty lists are left out."""
    out = []

    def add(path, name, ids):
        if ids:
            out.append({"path": path, "name": name, "ids": sorted(ids, key=lambda i: (-tracks[i]["rating"], bpm(i)))})

    def bpm(i):
        return tracks[i]["bpm"] or 0

    for f in families:
        mine = [i for i, t in tracks.items() if f in t["myTags"]]
        folder = ["01 Genre", f.capitalize()]
        for s in vocab.get("style", []):
            add(folder, f"{f} - {s}", [i for i in mine if s in tracks[i]["myTags"]])
        add(folder, f"{f} ★5", [i for i in mine if tracks[i]["rating"] == 5])
    for u in vocab.get("use", []):
        add(["01 Genre", "Use"], u, [i for i, t in tracks.items() if u in t["myTags"]])
    lib = rekordbox.nfc(str(library)).rstrip("/") + "/"
    inbox = [
        i
        for i, t in tracks.items()
        if rekordbox.nfc(t["path"] or "").startswith(lib) and not (family_of(t["myTags"], families) and t["rating"])
    ]
    add([], "00 Inbox", inbox)
    dumps = {}
    for i, t in tracks.items():
        if t["added"]:
            d = date.fromisoformat(t["added"])
            dumps.setdefault(f"{d.day}-{d.month}-{d.year} dump", (d, []))[1].append(i)
    for name, (_, ids) in sorted(dumps.items(), key=lambda kv: kv[1][0], reverse=True):
        add(["98 Smarts"], name, ids)
    return out


def gig_lists(sets, export, views, cid_of):
    """Lists for the exported sets (`02 Gigs/<date> <name>/<section>`, one per non-empty section, tracks in set order)
    and for the views marked exportToRekordbox (`04 Crates/<name>`), as plan() returns them; plus the library ids of
    their tracks that Rekordbox does not have (cid_of: library id -> content id), once each."""
    out, missing = [], []

    def add(path, name, ids):
        missing.extend(dict.fromkeys(i for i in ids if i not in cid_of and i not in missing))
        if cids := [cid_of[i] for i in ids if i in cid_of]:
            out.append({"path": path, "name": name, "ids": cids})

    for sid in export:
        s = sets[sid]
        for sec in SECTIONS:
            add([GIGS, f"{s['date']} {s['name']}"], sec, [t["id"] for t in s["tracks"] if t["section"] == sec])
    for v in views.values():
        if v.get("exportToRekordbox"):
            add([CRATES], v["name"], v.get("trackIds", []))
    return out, missing


def foreign_folder(db, names, owned):
    """The first of `names` in `02 Gigs` that Crate did not make, or None."""
    gigs = names and db.get_playlist(ParentID="root", Name=GIGS, Attribute=1).first()
    for name in names if gigs else []:
        if any(p.ID not in owned for p in db.get_playlist(ParentID=gigs.ID, Name=name).all()):
            return name
    return None


def deletable(playlists, owned):
    """Owned playlists/folders whose whole subtree is owned, top-most only (deleting a folder deletes its children).
    An owned folder holding a user's playlist is kept."""
    children, parent = {}, {}
    for p in playlists:
        children.setdefault(p["ParentID"], []).append(p["ID"])
        parent[p["ID"]] = p["ParentID"]

    def all_owned(i):
        return i in owned and all(all_owned(c) for c in children.get(i, []))

    safe = {i for i in parent if all_owned(i)}
    return sorted(i for i in safe if parent[i] not in safe)


# --- writing (open session on the real master.db) ------------------------------------------------------------------


def duplicate_tags(db):
    """My Tag names used in more than one group: the queue names tags without their group."""
    counts = Counter(t.Name for t in db.get_my_tag().all() if t.ParentID != "root")
    return sorted(n for n, c in counts.items() if c > 1)


def ensure_groups(db, sets):
    """Add the tag sets' missing tags inside their existing My Tag categories, stored like Rekordbox's own (Attribute
    0, random numeric ID, uuid4 UUID). Never creates a category, never changes an existing tag, and skips a name
    already used anywhere. Raises ValueError when a category is missing or the tags would pass MAX_MY_TAGS. Returns
    how many tags it added."""
    from pyrekordbox.masterdb.models import DjmdMyTag

    rows = db.get_my_tag().all()
    groups = {t.Name: t for t in rows if t.ParentID == "root"}
    names = {t.Name for t in rows if t.ParentID != "root"}
    todo = {}  # name -> category
    for s in sets.values():
        if s["category"] not in groups:
            raise ValueError(f'My Tag category "{s["category"]}" is missing; Crate never adds one (Rekordbox allows 4)')
        for name in s["tags"]:
            if name not in names:
                todo.setdefault(name, s["category"])
    if len(names) + len(todo) > MAX_MY_TAGS:
        raise ValueError(f"Adding {len(todo)} tag set tags would pass Rekordbox's limit of {MAX_MY_TAGS} My Tags")
    now = datetime.now()
    seqs = {g.ID: max((t.Seq or 0 for t in rows if t.ParentID == g.ID), default=0) for g in groups.values()}
    for name, category in todo.items():
        g = groups[category]
        seqs[g.ID] += 1
        tid = str(db.generate_unused_id(DjmdMyTag, is_28_bit=False))
        # pyrekordbox sets the USNs on commit
        db.add(
            DjmdMyTag(
                ID=tid,
                Seq=seqs[g.ID],
                Name=name,
                Attribute=0,
                ParentID=g.ID,
                UUID=str(uuid4()),
                created_at=now,
                updated_at=now,
            )
        )
    return len(todo)


def dedupe(db):
    """Remove repeated My Tag rows on a track (same ContentID and MyTagID), keeping the first; returns how many."""
    seen, n = set(), 0
    for s in db.get_my_tag_songs().all():
        key = (str(s.ContentID), str(s.MyTagID))
        if key in seen:
            db.delete(s)
            n += 1
        seen.add(key)
    return n


def apply_queue(db, queue):
    from pyrekordbox.masterdb.models import DjmdSongMyTag

    tag_ids = {t.Name: t.ID for t in db.get_my_tag().all() if t.ParentID != "root"}
    tags = ratings = 0
    now = datetime.now()
    for cid, change in queue.items():
        content = db.get_content(ID=cid)
        if content is None:
            continue
        have = {s.MyTagID: s for s in db.get_my_tag_songs(ContentID=cid).all()}
        for name in change.get("myTags", {}).get("add", []):
            tid = tag_ids.get(name)
            if tid and tid not in have:
                # Matches Rekordbox's own rows: uuid4 ID and UUID, no TrackNo; pyrekordbox sets the USNs on commit.
                row = DjmdSongMyTag.create(
                    ID=str(uuid4()), MyTagID=tid, ContentID=cid, UUID=str(uuid4()), created_at=now, updated_at=now
                )
                db.add(row)
                have[tid] = row
                tags += 1
        for name in change.get("myTags", {}).get("remove", []):
            tid = tag_ids.get(name)
            if tid in have:
                db.delete(have.pop(tid))
                tags += 1
        if "rating" in change and content.Rating != change["rating"]:
            content.Rating = change["rating"]
            ratings += 1
    return tags, ratings


def apply_colors(db, content, families):
    """Set each track with a family tag to its family's colour; tracks without one keep theirs."""
    by_id = {str(c.ID): c for c in db.get_content().all()}
    n = 0
    for r in content:
        f = family_of(r["MyTags"], families)
        if f and str(r["ColorID"]) != COLOR_IDS[families[f]["color"]]:
            by_id[str(r["ID"])].ColorID = COLOR_IDS[families[f]["color"]]
            n += 1
    return n


def apply_genres(db, content, families):
    """Set the genre of each track with a family tag to its families ("House / Techno"), adding a genre row once per
    new name; tracks without one keep theirs. Returns (tracks changed, genre names added)."""
    by_id = {str(c.ID): c for c in db.get_content().all()}
    genres, added, n = {}, [], 0
    for r in content:
        name = family_genre(r["MyTags"], families)
        if not name or r["GenreName"] == name:
            continue
        if name not in genres:
            genres[name] = db.get_genre(Name=name).first()
            if genres[name] is None:
                genres[name] = db.add_genre(name)
                added.append(name)
        by_id[str(r["ID"])].Genre = genres[name]
        n += 1
    return n, added


def folder_at(db, path, owned):
    parent = "root"
    for name in path:
        f = db.get_playlist(ParentID=parent, Name=name, Attribute=1).first()
        if f is None:
            f = db.create_playlist_folder(name, parent=None if parent == "root" else parent)
            owned.add(f.ID)
        parent = f.ID
    return parent


def migrate(db, owned):
    """One time: move the user's children of `01 Genre` into `99 Legacy/01 Genre (old)` (never owned, never deleted)."""
    from pyrekordbox.masterdb.models import DjmdPlaylist

    genre = db.get_playlist(ParentID="root", Name="01 Genre", Attribute=1).first()
    kids = genre and db.get_playlist(ParentID=genre.ID).order_by(DjmdPlaylist.Seq).all()
    kids = [k for k in kids or [] if k.ID not in owned]
    if not kids:
        return
    legacy = db.get_playlist(ParentID="root", Name="99 Legacy", Attribute=1).first()
    legacy = legacy or db.create_playlist_folder("99 Legacy")
    old = db.create_playlist_folder("01 Genre (old)", parent=legacy)
    for k in kids:
        db.move_playlist(k, parent=old)
        if db.playlist_xml is not None and db.playlist_xml.get(k.ID) is not None:
            db.playlist_xml.update(k.ID, parent_id=old.ID)


def rebuild(db, wanted, state):
    """Delete Crate's playlists and create `wanted` again; `state` ({ids, migrated}) is updated in place."""
    owned = set(state.get("ids", []))
    if not state.get("migrated"):
        migrate(db, owned)
        state["migrated"] = True
    existing = [{"ID": p.ID, "ParentID": p.ParentID, "Attribute": p.Attribute} for p in db.get_playlist().all()]
    for pid in deletable(existing, owned):
        db.delete_playlist(db.get_playlist(ID=pid))
    owned &= {p.ID for p in db.get_playlist().all()}
    created = create(db, wanted, owned)
    state["ids"] = sorted(owned)
    return created


def create(db, wanted, owned):
    """Create `wanted` (as plan() returns it) as playlists Crate owns (`owned` is updated); a name a user's list has
    is skipped. Returns how many were created."""
    content = {str(c.ID): c for c in db.get_content().all()}
    created = 0
    for p in wanted:
        parent = folder_at(db, p["path"], owned)
        taken = {canonical(s.Name) for s in db.get_playlist(ParentID=parent).all() if s.ID not in owned}
        if canonical(p["name"]) in taken:  # never touch or duplicate a user's list
            continue
        top = parent == "root"
        pl = db.create_playlist(p["name"], parent=None if top else parent, seq=1 if top else None)
        owned.add(pl.ID)
        for cid in p["ids"]:
            db.add_to_playlist(pl, content[cid])
        created += 1
    return created


def write(cfg, export=None):
    """Writes the queue, colours and Crate's playlists: also every exported set (`export` adds one to them) and the
    views marked exportToRekordbox."""
    src = cfg["rekordbox"]
    if names := running(src):
        return not_closed(names)
    if not (src / "master.db").exists():
        return {"error": f"Rekordbox library not found: {src / 'master.db'}"}
    queue_file, owned_file = files(cfg)
    todo, state, before = load(queue_file), load(owned_file), load(owned_file)
    pending = plist.load(cfg)["ops"]
    sets = load(sets_path(cfg)).get("sets", {})
    if export and export not in sets:
        return {"error": f"Unknown set: {export}"}
    state["sets"] = [i for i in dict.fromkeys([*state.get("sets", []), *([export] if export else [])]) if i in sets]
    views = load(cfg["state"].parent / "views.json").get("views", {})
    name = backup(src, cfg["rekordboxBackups"], owned_file)
    db = rekordbox.open_db(src / "master.db")
    try:
        if dupes := duplicate_tags(db):
            return {"error": f"My Tag names must be unique across groups; duplicated: {', '.join(dupes)}"}
        try:
            new_tags = ensure_groups(db, cfg["tagSets"])
        except ValueError as e:
            return {"error": str(e)}
        duplicates = dedupe(db)
        tags, ratings = apply_queue(db, todo)
        content = rekordbox.rows(db)
        colors = apply_colors(db, content, cfg["families"])
        genres, new_genres = apply_genres(db, content, cfg["families"]) if cfg["writeGenre"] else (0, [])
        tracks = {str(r["ID"]): rekordbox.track(r) for r in content}
        ops = plist.write_ops(db, pending, set(state.get("ids", [])))  # never touches Crate's own lists
        wanted = plan(tracks, rekordbox.vocabulary(db), cfg["families"], cfg["library"])
        library = rekordbox.library_tracks(cfg)
        cid_of = content_ids(tracks, library)
        gigs, missing = gig_lists(sets, state["sets"], views, cid_of)
        folders = [f"{sets[i]['date']} {sets[i]['name']}" for i in state["sets"]]
        if foreign := foreign_folder(db, folders, set(state.get("ids", []))):
            return {
                "error": f'Rekordbox already has a "{GIGS}/{foreign}" that Crate did not make; rename it or the set'
            }
        playlists = rebuild(db, wanted + gigs, state)
        save(owned_file, state)  # before the commit: a crash after it must not forget the playlists Crate made
        try:
            db.commit()  # pyrekordbox refuses this itself while Rekordbox runs
        except BaseException:
            save(owned_file, before)
            raise
    finally:
        db.close()

    def done(left):  # keep changes queued while this write ran
        for cid in [c for c, v in left.items() if todo.get(c) == v]:
            del left[cid]

    update(queue_file, done)
    plist.written(cfg, ops)
    rekordbox.sync(cfg)
    return {
        "ok": True,
        "backup": name,
        "playlistOps": len(ops["applied"]),
        "playlistConflicts": ops["conflicts"],
        "tags": tags,
        "ratings": ratings,
        "colors": colors,
        "genres": genres,
        "newGenres": new_genres,
        "playlists": playlists,
        "newTags": new_tags,
        "duplicates": duplicates,
        "sets": len(state["sets"]),
        "waitingForImport": waiting(cfg),
        "notInRekordbox": not_in_rekordbox(missing, library),
    }


def content_ids(tracks, library):
    """Library id -> Rekordbox content id, by path (tracks: content id -> rekordbox.track())."""
    by_path = {rekordbox.nfc(t["path"]): cid for cid, t in tracks.items() if t["path"]}
    return {i: by_path[p] for i, t in library.items() if (p := rekordbox.nfc(t.get("path") or "")) in by_path}


def playlist_write(cfg):
    """Writes only the queued playlist changes (no tags, ratings, colours, genres or Crate's playlists), with the same
    checks and backup as write()."""
    src = cfg["rekordbox"]
    if names := running(src):
        return not_closed(names)
    if not (src / "master.db").exists():
        return {"error": f"Rekordbox library not found: {src / 'master.db'}"}
    _, owned_file = files(cfg)
    pending = plist.load(cfg)["ops"]
    name = backup(src, cfg["rekordboxBackups"], owned_file)
    db = rekordbox.open_db(src / "master.db")
    try:
        ops = plist.write_ops(db, pending, set(load(owned_file).get("ids", [])))
        db.commit()
    finally:
        db.close()
    plist.written(cfg, ops)
    rekordbox.sync(cfg)
    return {"ok": True, "backup": name, "applied": len(ops["applied"]), "conflicts": ops["conflicts"]}


def not_in_rekordbox(missing, library):
    return [{"id": i, **{k: library.get(i, {}).get(k) for k in ("artist", "title")}} for i in missing]


def export_set(cfg, sid):
    """Writes only set `sid` as `02 Gigs/<date> <name>`, replacing Crate's earlier copy of that folder, and keeps
    exporting it on later writes: no tags, ratings, colours, genres or other playlists. Same checks as write()."""
    src = cfg["rekordbox"]
    if names := running(src):
        return not_closed(names)
    if not (src / "master.db").exists():
        return {"error": f"Rekordbox library not found: {src / 'master.db'}"}
    sets = load(sets_path(cfg)).get("sets", {})
    if sid not in sets:
        return {"error": f"Unknown set: {sid}"}
    _, owned_file = files(cfg)
    state, before = load(owned_file), load(owned_file)
    state["sets"] = [i for i in dict.fromkeys([*state.get("sets", []), sid]) if i in sets]
    folder = f"{sets[sid]['date']} {sets[sid]['name']}"
    name = backup(src, cfg["rekordboxBackups"], owned_file)
    db = rekordbox.open_db(src / "master.db")
    try:
        owned = set(state.get("ids", []))
        if foreign_folder(db, [folder], owned):
            return {"error": f'Rekordbox already has a "{GIGS}/{folder}" that Crate did not make; rename it or the set'}
        gigs = db.get_playlist(ParentID="root", Name=GIGS, Attribute=1).first()
        existing = [{"ID": p.ID, "ParentID": p.ParentID, "Attribute": p.Attribute} for p in db.get_playlist().all()]
        todo = [p.ID for p in db.get_playlist(ParentID=gigs.ID, Name=folder).all()] if gigs else []
        below = set(todo)
        while todo:
            kids = [p["ID"] for p in existing if p["ParentID"] == todo.pop()]
            below.update(kids)
            todo += kids
        for pid in deletable(existing, owned):
            if pid in below:
                db.delete_playlist(db.get_playlist(ID=pid))
        owned &= {p.ID for p in db.get_playlist().all()}
        library = rekordbox.library_tracks(cfg)
        tracks = {str(r["ID"]): rekordbox.track(r) for r in rekordbox.rows(db)}
        lists, missing = gig_lists(sets, [sid], {}, content_ids(tracks, library))
        playlists = create(db, lists, owned)
        state["ids"] = sorted(owned)
        save(owned_file, state)  # before the commit, as in write()
        try:
            db.commit()
        except BaseException:
            save(owned_file, before)
            raise
    finally:
        db.close()
    rekordbox.sync(cfg)
    return {
        "ok": True,
        "backup": name,
        "folder": f"{GIGS}/{folder}",
        "playlists": playlists,
        "notInRekordbox": not_in_rekordbox(missing, library),
    }
