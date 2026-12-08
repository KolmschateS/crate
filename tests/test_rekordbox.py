import json
import shutil
import unicodedata
import xml.etree.ElementTree as ET

from crate import rekordbox
from crate.cli import main
from tests.test_rekordbox_write import SNAPSHOT, needs_snapshot

NFC = unicodedata.normalize("NFC", "/m/Beyoncé.aiff")
NFD = unicodedata.normalize("NFD", "/m/Beyoncé.aiff")


def run(capsys, *argv):
    code = main([str(a) for a in argv])
    return code, json.loads(capsys.readouterr().out)


def setup(tmp_path, library_tracks):
    crate = tmp_path / "crate"
    crate.mkdir()
    (crate / "library.json").write_text(json.dumps({"updatedAt": "x", "tracks": library_tracks}))
    cfg = {
        "sources": [],
        "library": str(tmp_path / "lib"),
        "quarantine": str(tmp_path / "q"),
        "state": str(crate / "state.json"),
        "libraryIndex": str(crate / "library.json"),
        "cache": str(crate / "cache"),
        "rekordbox": str(tmp_path / "pioneer"),
        "rekordboxIndex": str(crate / "rekordbox.json"),
        "rekordboxExport": str(tmp_path / "export"),
        "rekordboxBackups": str(tmp_path / "backups"),
    }
    path = tmp_path / "settings.json"
    path.write_text(json.dumps(cfg))
    return path


def test_snapshot_copies_files_and_leaves_source_untouched(tmp_path):
    src, dest = tmp_path / "pioneer", tmp_path / "snap"
    src.mkdir()
    (src / "master.db").write_bytes(b"db")
    (src / "master.db-wal").write_bytes(b"wal")
    before = {p.name: (p.stat().st_mtime_ns, p.read_bytes()) for p in src.iterdir()}
    db = rekordbox.snapshot(src, dest)
    assert db == dest / "master.db"
    assert (dest / "master.db").read_bytes() == b"db"
    assert (dest / "master.db-wal").read_bytes() == b"wal"
    assert not (dest / "master.db-shm").exists()
    assert {p.name: (p.stat().st_mtime_ns, p.read_bytes()) for p in src.iterdir()} == before


def test_nfd_and_nfc_paths_match():
    assert rekordbox.not_imported({"a": {"path": NFC}}, {"1": {"path": NFD}}) == []


def test_not_imported_lists_library_tracks_missing_from_rekordbox():
    lib = {"a": {"path": "/m/a.aiff"}, "b": {"path": "/m/b.aiff"}, "c": {"path": NFD}}
    out = rekordbox.not_imported(lib, {"1": {"path": "/m/a.aiff"}})
    assert [t["path"] for t in out] == ["/m/b.aiff", NFD]


def test_xml_links_playlist_to_collection_and_quotes_location():
    tracks = [
        {"path": "/m/A & B/x y.aiff", "file": "x y.aiff", "artist": "A & B", "title": "X", "year": 2020},
        {"path": NFD, "file": "Beyoncé.aiff", "artist": "", "title": None},
    ]
    root = ET.fromstring(rekordbox.build_xml(tracks, "Crate test"))
    coll = root.find("COLLECTION")
    assert coll.get("Entries") == "2"
    t1, t2 = coll.findall("TRACK")
    assert t1.get("TrackID") == "1" and t1.get("Artist") == "A & B" and t1.get("Year") == "2020"
    assert t1.get("Location") == "file://localhost/m/A%20%26%20B/x%20y.aiff"
    assert t2.get("Name") == "Beyoncé" and "Artist" not in t2.attrib
    node = root.find("PLAYLISTS/NODE/NODE")
    assert node.get("Name") == "Crate test" and node.get("Entries") == "2"
    assert [k.get("Key") for k in node.findall("TRACK")] == ["1", "2"]


def test_playlist_without_sync_is_an_error(tmp_path, capsys):
    settings = setup(tmp_path, {})
    code, out = run(capsys, "rekordbox-playlist", "--settings", settings)
    assert code == 1 and out == {"error": "Sync Rekordbox first"}


def test_playlist_with_zero_tracks_writes_no_file(tmp_path, capsys):
    settings = setup(tmp_path, {"a": {"path": NFC, "file": "Beyoncé.aiff"}})
    (tmp_path / "crate" / "rekordbox.json").write_text(json.dumps({"tracks": {"1": {"path": NFD}}}))
    code, out = run(capsys, "rekordbox-playlist", "--settings", settings, "--name", "X")
    assert code == 0 and out == {"ok": True, "path": None, "count": 0, "name": "X"}
    assert not (tmp_path / "export").exists()


def test_playlist_writes_xml_for_new_tracks(tmp_path, capsys):
    settings = setup(tmp_path, {"a": {"path": "/m/a.aiff", "file": "a.aiff"}, "b": {"path": "/m/b.aiff"}})
    (tmp_path / "crate" / "rekordbox.json").write_text(json.dumps({"tracks": {"1": {"path": "/m/a.aiff"}}}))
    code, out = run(capsys, "rekordbox-playlist", "--settings", settings)
    assert code == 0 and out["count"] == 1 and out["name"].startswith("Crate ")
    root = ET.parse(out["path"]).getroot()
    assert root.find("COLLECTION/TRACK").get("Location") == "file://localhost/m/b.aiff"


def test_sync_writes_index_and_counts(tmp_path, capsys, monkeypatch):
    settings = setup(tmp_path, {"a": {"path": "/m/a.aiff"}, "b": {"path": "/m/b.aiff"}})
    (tmp_path / "pioneer").mkdir()
    (tmp_path / "pioneer" / "master.db").write_bytes(b"db")
    song = tmp_path / "song.aiff"
    song.write_bytes(b"")
    keys = ("ID", "FolderPath", "Title", "ArtistName", "BPM", "KeyName", "GenreName", "Rating", "ColorID", "added")
    rows = [
        dict(zip(keys, r))
        for r in [
            (1, NFD, "T", "A", 12800, "1m", None, 3, "7", "2026-12-04"),
            (2, str(song), None, None, 0, None, "", 0, "0", None),
            (3, "/m/a.aiff", None, None, 0, None, None, 0, None, None),
        ]
    ]
    rows[0]["MyTags"] = ["techno", "deep"]
    rows[0]["updated"] = "2026-12-05T10:00:00"
    rows[1]["MyTags"] = rows[2]["MyTags"] = []
    tags = {"family": ["techno"], "style": ["deep"]}
    lists = [{"id": "9", "name": "00 Inbox", "parentId": "root", "kind": "list", "seq": 1, "trackIds": ["1"]}]
    fake = {None: (rows, tags), rekordbox.playlists: lists}
    monkeypatch.setattr(
        rekordbox, "read", lambda db, fn=None: fake[fn] if db.parent.name == "rekordbox-snapshot" else []
    )
    code, out = run(capsys, "rekordbox-sync", "--settings", settings)
    assert code == 0
    assert {k: out[k] for k in ("ok", "tracks", "missing", "notImported")} == {
        "ok": True,
        "tracks": 3,
        "missing": 2,
        "notImported": 1,
    }
    data = json.loads((tmp_path / "crate" / "rekordbox.json").read_text())
    assert data["source"] == str(tmp_path / "pioneer")
    assert data["tags"] == tags
    assert data["playlists"] == lists
    assert data["families"]["techno"] == {"color": "Blue", "symbol": "●"}
    assert data["tagSets"]["energy"] == {"category": "use", "tags": ["e1", "e2", "e3", "e4", "e5"], "oneOf": True}
    assert data["tracks"]["1"] == {
        "path": NFC,
        "title": "T",
        "artist": "A",
        "bpm": 128.0,
        "key": "1m",
        "camelot": "8A",
        "genre": None,
        "rating": 3,
        "exists": False,
        "myTags": ["techno", "deep"],
        "color": "Blue",
        "added": "2026-12-04",
        "updated": "2026-12-05T10:00:00",
    }
    assert data["tracks"]["2"]["bpm"] is None and data["tracks"]["2"]["exists"] is True
    assert data["tracks"]["2"]["genre"] is None and data["tracks"]["2"]["color"] is None
    assert data["tracks"]["3"]["color"] is None and data["tracks"]["3"]["added"] is None
    assert data["tracks"]["3"]["updated"] is None and data["tracks"]["3"]["camelot"] is None


def test_sync_without_master_db_is_an_error(tmp_path, capsys):
    settings = setup(tmp_path, {})
    code, out = run(capsys, "rekordbox-sync", "--settings", settings)
    assert code == 1 and out == {"error": f"Rekordbox library not found: {tmp_path / 'pioneer' / 'master.db'}"}


def test_track_lists_each_my_tag_once():
    row = {"FolderPath": "/m/x.aiff", "Title": None, "ArtistName": None, "BPM": 0, "KeyName": None, "GenreName": None}
    row.update(Rating=0, ColorID=None, added=None, MyTags=["house", "deep", "house"])
    assert rekordbox.track(row)["myTags"] == ["house", "deep"]


@needs_snapshot
def test_read_exports_the_playlist_tree_from_a_copy(tmp_path):
    for name in rekordbox.DB_FILES:
        if (SNAPSHOT.parent / name).exists():
            shutil.copyfile(SNAPSHOT.parent / name, tmp_path / name)
    lists = rekordbox.read(tmp_path / "master.db", rekordbox.playlists)
    by_id = {p["id"]: p for p in lists}
    assert all(set(p) == {"id", "name", "parentId", "kind", "seq", "trackIds"} for p in lists)
    assert {p["kind"] for p in lists} <= {"folder", "list", "smart"}
    assert all(p["parentId"] == "root" or p["parentId"] in by_id for p in lists)
    assert all(p["trackIds"] == [] for p in lists if p["kind"] != "list")
    assert any(p["kind"] == "smart" for p in lists), "the snapshot has a smart list"
    db = rekordbox.open_db(tmp_path / "master.db")
    try:
        songs = {}
        for s in db.get_playlist_songs().all():
            songs.setdefault(s.PlaylistID, set()).add(str(s.ContentID))
    finally:
        db.close()
    full = [p for p in lists if p["kind"] == "list" and p["trackIds"]]
    assert full and all(set(p["trackIds"]) == songs[p["id"]] for p in full)
    rows, _ = rekordbox.read(tmp_path / "master.db")
    assert any(r["updated"] for r in rows) and all(r["updated"] is None or r["updated"][4] == "-" for r in rows)
    assert all(isinstance(t, str) for p in full for t in p["trackIds"])
