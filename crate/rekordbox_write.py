"""Writes My Tags, ratings, track colours and Crate's own playlists into Rekordbox's master.db.
Only while Rekordbox is closed, and always after a backup. Never touches cues, beatgrids, analysis, file paths or
playlists Crate did not create (except the one-time move of the old `01 Genre` children into `99 Legacy`)."""

import json
import re
import shutil
from datetime import date, datetime
from uuid import uuid4

from crate import rekordbox
from crate.state import save

BACKUP_FILES = (*rekordbox.DB_FILES, "masterPlaylists6.xml")
KEEP = 20
COLOR_IDS = {name: cid for cid, name in rekordbox.COLORS.items()}
NOT_CLOSED = {"error": "Close Rekordbox first"}
BACKUP_NAME = re.compile(r"master-(\d{8}-\d{6})")
DAY_DUMP = re.compile(r"(\d{1,2})-(\d{1,2})-(\d{4}) dump")
DAILY_DAYS = 60


def running():
    from pyrekordbox import utils

    return bool(utils.get_rekordbox_pid())


def files(cfg):
    folder = cfg["rekordboxIndex"].parent
    return folder / "rekordbox-queue.json", folder / "rekordbox-owned.json"


def load(path):
    return json.loads(path.read_text()) if path.exists() else {}


# --- backups -------------------------------------------------------------------------------------------------------


def backup(src, dest, owned, now=None, protect=None):
    """Copy master.db (+ WAL/SHM, masterPlaylists6.xml, Crate's ownership file) into dest/master-<ts>/; keep the
    newest KEEP backups (never `protect`). Returns the backup's name."""
    name = f"master-{now or datetime.now():%Y%m%d-%H%M%S}"
    folder = dest / name
    folder.mkdir(parents=True)
    for f in [src / n for n in BACKUP_FILES] + [owned]:
        if f.exists():
            shutil.copyfile(f, folder / f.name)
    old = sorted(p for p in dest.iterdir() if BACKUP_NAME.fullmatch(p.name) and p.name != protect)
    for p in old[: max(0, len(old) - KEEP)]:
        shutil.rmtree(p)
    return name


def backups(dest):
    found = [p.name for p in dest.iterdir() if p.is_dir() and BACKUP_NAME.fullmatch(p.name)] if dest.exists() else []
    return [
        {"name": n, "createdAt": datetime.strptime(n[7:], "%Y%m%d-%H%M%S").isoformat()}
        for n in sorted(found, reverse=True)
    ]


def restore(cfg, name):
    if running():
        return NOT_CLOSED
    dest, src = cfg["rekordboxBackups"], cfg["rekordbox"]
    folder = dest / name
    if not BACKUP_NAME.fullmatch(name) or not (folder / "master.db").is_file():
        return {"error": f"Unknown backup: {name}"}
    _, owned = files(cfg)
    backup(src, dest, owned, protect=name)
    # Files missing from the backup are removed: a newer WAL must never be replayed onto the restored db.
    for target in [src / n for n in BACKUP_FILES] + [owned]:
        if (folder / target.name).exists():
            shutil.copyfile(folder / target.name, target)
        else:
            target.unlink(missing_ok=True)
    rekordbox.sync(cfg)
    return {"ok": True, "restored": name}


def status(cfg):
    queue, _ = files(cfg)
    return {"ok": True, "running": running(), "queued": len(load(queue)), "backups": backups(cfg["rekordboxBackups"])}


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
    # shortcut: no lock; one local user clicking chips. Lock if the queue gets other writers.
    out = merge_queue(load(path), change)
    if isinstance(out, str):
        return {"error": out}
    save(path, out)
    return {"ok": True, "queued": len(out)}


# --- pure planning -------------------------------------------------------------------------------------------------


def family_of(tags, families):
    return next((f for f in families if f in tags), None)


def canonical(name):
    """A day dump's name without leading zeros ("08-10-2026 dump" == "8-10-2026 dump")."""
    m = DAY_DUMP.fullmatch(name)
    return f"{int(m[1])}-{int(m[2])}-{m[3]} dump" if m else name


def plan(tracks, vocab, families, library, today):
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
            daily = (today - d).days < DAILY_DAYS
            name = f"{d.day}-{d.month}-{d.year} dump" if daily else f"{d:%Y-%m} dump"
            dumps.setdefault(name, (d if daily else d.replace(day=1), []))[1].append(i)
    for name, (_, ids) in sorted(dumps.items(), key=lambda kv: kv[1][0], reverse=True):
        add(["98 Smarts"], name, ids)
    return out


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
    state["ids"] = sorted(owned)
    return created


def write(cfg):
    if running():
        return NOT_CLOSED
    src = cfg["rekordbox"]
    if not (src / "master.db").exists():
        return {"error": f"Rekordbox library not found: {src / 'master.db'}"}
    queue_file, owned_file = files(cfg)
    todo, state = load(queue_file), load(owned_file)
    name = backup(src, cfg["rekordboxBackups"], owned_file)
    db = rekordbox.open_db(src / "master.db")
    try:
        tags, ratings = apply_queue(db, todo)
        content = rekordbox.rows(db)
        colors = apply_colors(db, content, cfg["families"])
        tracks = {str(r["ID"]): rekordbox.track(r) for r in content}
        wanted = plan(tracks, rekordbox.vocabulary(db), cfg["families"], cfg["library"], date.today())
        playlists = rebuild(db, wanted, state)
        db.commit()  # pyrekordbox refuses this itself while Rekordbox runs
    finally:
        db.close()
    save(owned_file, state)
    left = load(queue_file)  # keep changes queued while this write ran
    save(queue_file, {cid: v for cid, v in left.items() if todo.get(cid) != v})
    rekordbox.sync(cfg)
    return {"ok": True, "backup": name, "tags": tags, "ratings": ratings, "colors": colors, "playlists": playlists}
