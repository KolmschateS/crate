import json
import shutil
from pathlib import Path

import pytest

from crate import rekordbox
from crate import rekordbox_write as rw
from crate.cli import main

SNAPSHOT = Path("~/Music/Crate/.crate/rekordbox-snapshot/master.db").expanduser()
needs_snapshot = pytest.mark.skipif(not SNAPSHOT.exists(), reason="no Rekordbox snapshot on this machine")


def run(capsys, monkeypatch, *argv, stdin=""):
    import io

    monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    code = main([str(a) for a in argv])
    return code, json.loads(capsys.readouterr().out)


@pytest.fixture
def cfg(tmp_path, monkeypatch):
    crate = tmp_path / "crate"
    crate.mkdir()
    (tmp_path / "pioneer").mkdir()
    data = {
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
    (crate / "library.json").write_text(
        json.dumps({"tracks": {"a": {"path": "/x/a.aiff"}, "b": {"path": "/x/b.aiff"}}})
    )
    path = tmp_path / "settings.json"
    path.write_text(json.dumps(data))
    monkeypatch.setattr(rw, "running", lambda src: [])  # tests only: the copy is never the real library
    return path


# --- view lists ----------------------------------------------------------------------------------------------------


def test_view_lists_follow_view_order_and_list_missing_tracks():
    views = {
        "v1": {"name": "Peak", "trackIds": ["b", "y"], "exportToRekordbox": True},
        "v2": {"name": "Off", "trackIds": ["a"], "exportToRekordbox": False},
    }
    lists, missing = rw.view_lists(views, {"a": "1", "b": "2"})
    assert lists == [{"path": ["04 Crates"], "name": "Peak", "ids": ["2"]}]
    assert missing == ["y"]


def test_set_commands_are_gone(cfg, capsys, monkeypatch):
    for cmd in ("set-save", "set-delete", "set-export"):
        with pytest.raises(SystemExit):
            main([cmd, "--settings", str(cfg)])


# --- export on a copy of the real library --------------------------------------------------------------------------


@pytest.fixture
def copy(cfg, tmp_path, monkeypatch):
    import pyrekordbox.masterdb.database

    shutil.copyfile(SNAPSHOT, tmp_path / "pioneer" / "master.db")
    # pyrekordbox refuses to commit while the real Rekordbox runs, even on a copy: tests only.
    monkeypatch.setattr(pyrekordbox.masterdb.database, "get_rekordbox_pid", lambda: 0)
    rows = [r for r in rekordbox.read(tmp_path / "pioneer" / "master.db")[0] if r["FolderPath"]][:12]
    lib = {
        f"l{i}": {"path": r["FolderPath"], "artist": r["ArtistName"], "title": r["Title"]} for i, r in enumerate(rows)
    }
    lib["gone"] = {"path": "/nowhere/gone.aiff", "artist": "Nobody", "title": "Gone"}
    (tmp_path / "crate" / "library.json").write_text(json.dumps({"tracks": lib}))
    return tmp_path / "pioneer" / "master.db", {k: str(r["ID"]) for k, r in zip(lib, rows)}


def tree(db_path):
    db = rekordbox.open_db(db_path)
    try:
        from pyrekordbox.masterdb.models import DjmdPlaylist

        out = {}
        for p in db.get_playlist().order_by(DjmdPlaylist.Seq).all():
            songs = sorted(db.get_playlist_songs(PlaylistID=p.ID).all(), key=lambda s: s.TrackNo)
            out[p.ID] = {
                "name": p.Name,
                "parent": p.ParentID,
                "folder": p.Attribute == 1,
                "ids": [str(s.ContentID) for s in songs],
            }
        return out
    finally:
        db.close()


def child(t, parent, name):
    return next((pid for pid, p in t.items() if p["parent"] == parent and p["name"] == name), None)


@needs_snapshot
def test_views_export_adds_and_removes_owned_crate_lists(copy, cfg, capsys, monkeypatch, tmp_path):
    db, cid = copy
    views = tmp_path / "crate" / "views.json"
    views.write_text(
        json.dumps(
            {
                "views": {
                    "v1": {"name": "Warm", "trackIds": ["l4", "gone", "l5"], "exportToRekordbox": True},
                    "v2": {"name": "Peak", "trackIds": ["l6"], "exportToRekordbox": True},
                    "v3": {"name": "Private", "trackIds": ["l7"], "exportToRekordbox": False},
                }
            }
        )
    )
    code, out = run(capsys, monkeypatch, "views-export", "--settings", cfg)
    assert code == 0, out
    assert [m["id"] for m in out["notInRekordbox"]] == ["gone"]
    t = tree(db)
    crates = child(t, "root", "04 Crates")
    assert [(p["name"], p["ids"]) for p in t.values() if p["parent"] == crates] == [
        ("Warm", [cid["l4"], cid["l5"]]),
        ("Peak", [cid["l6"]]),
    ]
    data = json.loads(views.read_text())
    data["views"]["v2"]["exportToRekordbox"] = False
    views.write_text(json.dumps(data))
    code, out = run(capsys, monkeypatch, "views-export", "--settings", cfg)
    assert code == 0, out
    t = tree(db)
    crates = child(t, "root", "04 Crates")
    assert [p["name"] for p in t.values() if p["parent"] == crates] == ["Warm"]
