"""Read-only bridge to Rekordbox: reads a copy of master.db, writes rekordbox.json and Rekordbox XML playlists.
Never opens, writes or locks anything in the Rekordbox folder or the library (writing lives in rekordbox_write)."""

import logging
import os
import shutil
import unicodedata
import xml.etree.ElementTree as ET
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

from crate import store
from crate.vocab import camelot

DB_FILES = ("master.db", "master.db-wal", "master.db-shm")
# Rekordbox's fixed track colour IDs (djmdColor.ID; the user may rename them, the IDs stay).
# djmdPlaylist.Attribute; anything else (none seen so far) is shown as a list.
KINDS = {1: "folder", 4: "smart"}
COLORS = {"1": "Pink", "2": "Red", "3": "Orange", "4": "Yellow", "5": "Green", "6": "Aqua", "7": "Blue", "8": "Purple"}


def nfc(path):
    return unicodedata.normalize("NFC", path)


def snapshot(src_dir, dest_dir):
    """Copy master.db and its WAL/SHM files (those that exist) into dest_dir; return the copied master.db."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    for name in DB_FILES:
        (dest_dir / name).unlink(missing_ok=True)
        if (src_dir / name).exists():
            shutil.copyfile(src_dir / name, dest_dir / name)
    return dest_dir / "master.db"


def open_db(db_path):
    from pyrekordbox import MasterDatabase

    logging.getLogger("pyrekordbox").setLevel(logging.CRITICAL)  # after import: its logger module sets WARNING
    return MasterDatabase(path=str(db_path))


def vocabulary(db):
    """My Tags as {group: [names]} in Rekordbox's order."""
    from pyrekordbox.masterdb.models import DjmdMyTag

    tags = db.get_my_tag().order_by(DjmdMyTag.Seq).all()
    return {g.Name: [t.Name for t in tags if t.ParentID == g.ID] for g in tags if g.ParentID == "root"}


def stamp(dt):
    return dt.isoformat(timespec="seconds") if dt else None


def rows(db):
    """Content rows as dicts, with the track's My Tag names, the date it was added to Rekordbox and when it or its
    My Tags last changed."""
    names = {t.ID: t.Name for t in db.get_my_tag().all()}
    my_tags, tagged = {}, {}
    for s in db.get_my_tag_songs().all():
        if s.MyTagID in names:
            my_tags.setdefault(str(s.ContentID), []).append(names[s.MyTagID])
            tagged[str(s.ContentID)] = max(filter(None, (tagged.get(str(s.ContentID)), s.updated_at)), default=None)
    fields = ("ID", "FolderPath", "Title", "ArtistName", "BPM", "KeyName", "GenreName", "Rating", "ColorID")
    out = []
    for c in db.get_content().all():
        added = c.StockDate or (c.created_at and c.created_at.date().isoformat())
        updated = stamp(max(filter(None, (c.updated_at, tagged.get(str(c.ID)))), default=None))
        row = {**{f: getattr(c, f) for f in fields}, "added": added, "updated": updated}
        out.append({**row, "MyTags": my_tags.get(str(c.ID), [])})
    return out


def playlists(db):
    """The playlist tree: folders, lists with their content IDs in order, smart lists (membership not stored)."""
    from pyrekordbox.masterdb.models import DjmdPlaylist, DjmdSongPlaylist

    songs = {}
    for s in db.get_playlist_songs().order_by(DjmdSongPlaylist.TrackNo).all():
        songs.setdefault(s.PlaylistID, []).append(str(s.ContentID))
    out = []
    for p in db.get_playlist().order_by(DjmdPlaylist.Seq).all():
        kind = KINDS.get(p.Attribute, "list")
        ids = songs.get(p.ID, []) if kind == "list" else []
        out.append({"id": p.ID, "name": p.Name, "parentId": p.ParentID, "kind": kind, "seq": p.Seq, "trackIds": ids})
    return out


def read(db_path, fn=None):
    """Opens the copy at db_path; returns (content rows, My Tag vocabulary), or fn(db)."""
    db = open_db(db_path)
    try:
        return fn(db) if fn else (rows(db), vocabulary(db))
    finally:
        db.close()


def track(row):
    path = nfc(row["FolderPath"] or "")
    return {
        "path": path,
        "title": row["Title"] or None,
        "artist": row["ArtistName"] or None,
        "bpm": row["BPM"] / 100 if row["BPM"] else None,
        "key": row["KeyName"] or None,
        "camelot": camelot(row["KeyName"]),
        "genre": row["GenreName"] or None,
        "rating": row["Rating"] or 0,
        "exists": os.path.exists(path),
        "myTags": list(dict.fromkeys(row["MyTags"])),  # Rekordbox can hold the same tag twice on a track
        "color": COLORS.get(str(row["ColorID"])),
        "added": row["added"] or None,
        "updated": row.get("updated"),
    }


def not_imported(library_tracks, rekordbox_tracks):
    """Library index tracks whose NFC path is not among the Rekordbox NFC paths."""
    known = {nfc(t["path"]) for t in rekordbox_tracks.values()}
    return [t for t in library_tracks.values() if nfc(t["path"]) not in known]


def build_xml(tracks, name):
    root = ET.Element("DJ_PLAYLISTS", Version="1.0.0")
    ET.SubElement(root, "PRODUCT", Name="Crate", Version="1", Company="")
    coll = ET.SubElement(root, "COLLECTION", Entries=str(len(tracks)))
    for i, t in enumerate(tracks, 1):
        attrs = {
            "TrackID": str(i),
            "Name": t.get("title") or Path(t.get("file") or t["path"]).stem,
            "Artist": t.get("artist"),
            "Genre": t.get("genre"),
            "Label": t.get("label"),
            "Year": t.get("year"),
            "Location": "file://localhost" + quote(t["path"], safe="/"),
        }
        ET.SubElement(coll, "TRACK", {k: str(v) for k, v in attrs.items() if v not in (None, "")})
    top = ET.SubElement(ET.SubElement(root, "PLAYLISTS"), "NODE", Type="0", Name="ROOT", Count="1")
    node = ET.SubElement(top, "NODE", Name=name, Type="1", KeyType="0", Entries=str(len(tracks)))
    for i in range(1, len(tracks) + 1):
        ET.SubElement(node, "TRACK", Key=str(i))
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="unicode")


def library_tracks(cfg):
    path = cfg["libraryIndex"]
    return store.read(path, {"tracks": {}})["tracks"]


def sync(cfg):
    src = cfg["rekordbox"]
    if not (src / "master.db").exists():
        return {"error": f"Rekordbox library not found: {src / 'master.db'}"}
    index = cfg["rekordboxIndex"]
    copy = snapshot(src, index.parent / "rekordbox-snapshot")
    (content, tags), lists = read(copy), read(copy, playlists)
    tracks = {str(r["ID"]): track(r) for r in content}
    updated = datetime.now(UTC).isoformat(timespec="seconds")
    data = {"updatedAt": updated, "source": str(src), "tracks": tracks, "tags": tags, "playlists": lists}
    data.update(families=cfg["families"], tagSets=cfg["tagSets"])
    store.write(index, data)
    from crate.rekordbox_write import carry, import_playlist  # rekordbox_write imports this module

    return {
        "ok": True,
        "carried": carry(cfg, tracks),
        "tracks": len(tracks),
        "missing": sum(not t["exists"] for t in tracks.values()),
        "notImported": len(not_imported(library_tracks(cfg), tracks)),
        "updatedAt": updated,
        "importPlaylist": import_playlist(cfg),
    }


def playlist(cfg, name=None):
    index = cfg["rekordboxIndex"]
    if not index.exists():
        return {"error": "Sync Rekordbox first"}
    now = datetime.now()
    name = name or f"Crate {now:%Y-%m-%d}"
    todo = not_imported(library_tracks(cfg), store.read(index, {})["tracks"])
    if not todo:
        return {"ok": True, "path": None, "count": 0, "name": name}
    out = cfg["rekordboxExport"] / f"crate-{now:%Y%m%d-%H%M%S}.xml"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build_xml(todo, name), encoding="utf-8")
    return {"ok": True, "path": str(out), "count": len(todo), "name": name}
