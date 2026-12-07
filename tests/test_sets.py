import fcntl
import json
import shutil
import threading
import time
from pathlib import Path

import pytest

from crate import rekordbox, sets, settings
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


def body(**over):
    return {
        "name": "Paradiso",
        "date": "2026-12-12",
        "description": "",
        "tracks": [{"id": "a", "section": "opener"}],
        **over,
    }


# --- the sets store ------------------------------------------------------------------------------------------------


def test_set_save_creates_and_updates_a_set(cfg, capsys, monkeypatch, tmp_path):
    code, out = run(capsys, monkeypatch, "set-save", "--settings", cfg, stdin=json.dumps(body()))
    assert code == 0 and out["ok"]
    sid = out["id"]
    saved = json.loads((tmp_path / "crate" / "sets.json").read_text())["sets"][sid]
    assert saved["name"] == "Paradiso" and saved["date"] == "2026-12-12"
    assert saved["tracks"] == [{"id": "a", "section": "opener", "note": ""}]
    assert saved["createdAt"] == saved["updatedAt"]
    tracks = [{"id": "b", "section": "start", "note": "long blend"}, {"id": "a", "section": "close"}]
    code, out = run(capsys, monkeypatch, "set-save", "--settings", cfg, stdin=json.dumps(body(id=sid, tracks=tracks)))
    assert code == 0 and out == {"ok": True, "id": sid}
    again = json.loads((tmp_path / "crate" / "sets.json").read_text())["sets"][sid]
    assert [t["id"] for t in again["tracks"]] == ["b", "a"] and again["tracks"][0]["note"] == "long blend"
    assert again["createdAt"] == saved["createdAt"]


def test_set_save_keeps_constraints_and_the_planner_fields(cfg, capsys, monkeypatch, tmp_path):
    planned = [{"id": "a", "section": "opener", "locked": True, "why": "124 BPM", "alts": [{"id": "b", "why": "x"}]}]
    out = run(capsys, monkeypatch, "set-save", "--settings", cfg,
              stdin=json.dumps(body(constraints={"durationMin": 60}, tracks=planned)))[1]  # fmt: skip
    saved = json.loads((tmp_path / "crate" / "sets.json").read_text())["sets"][out["id"]]
    assert saved["constraints"] == {"durationMin": 60} and saved["tracks"] == [{**planned[0], "note": ""}]
    run(capsys, monkeypatch, "set-save", "--settings", cfg, stdin=json.dumps(body(id=out["id"])))
    again = json.loads((tmp_path / "crate" / "sets.json").read_text())["sets"][out["id"]]
    assert again["constraints"] == {"durationMin": 60} and again["tracks"] == [
        {"id": "a", "section": "opener", "note": ""}
    ]


@pytest.mark.parametrize(
    "bad",
    [
        {"name": ""},
        {"constraints": []},
        {"tracks": [{"id": "a", "section": "start", "locked": "yes"}]},
        {"tracks": [{"id": "a", "section": "start", "alts": [{"id": 1}]}]},
        {"date": "12-12-2026"},
        {"date": "2026-02-30"},
        {"tracks": [{"id": "a", "section": "warmup"}]},
        {"tracks": [{"id": "vinyl:1:A1", "section": "start"}]},  # digital library tracks only
        {"tracks": "a"},
        {"id": "../x"},
    ],
)
def test_set_save_rejects_bad_sets(cfg, capsys, monkeypatch, bad):
    code, out = run(capsys, monkeypatch, "set-save", "--settings", cfg, stdin=json.dumps(body(**bad)))
    assert code == 1 and "error" in out


def test_set_delete_removes_a_set(cfg, capsys, monkeypatch, tmp_path):
    sid = run(capsys, monkeypatch, "set-save", "--settings", cfg, stdin=json.dumps(body()))[1]["id"]
    assert run(capsys, monkeypatch, "set-delete", "--settings", cfg, "--id", sid) == (0, {"ok": True})
    assert json.loads((tmp_path / "crate" / "sets.json").read_text())["sets"] == {}


def test_set_save_waits_for_the_lock(cfg, tmp_path):
    c = settings.load(cfg)
    path = sets.path(c)
    done = []
    with open(f"{path}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        t = threading.Thread(target=lambda: done.append(sets.save_set(c, body())))
        t.start()
        time.sleep(0.3)
        assert done == []
    t.join(5)
    assert done[0]["ok"] and done[0]["id"] in json.loads(path.read_text())["sets"]


# --- planning the gig and view lists -------------------------------------------------------------------------------


def test_gig_lists_follow_section_order_and_set_order():
    s = {
        "name": "Paradiso",
        "date": "2026-12-12",
        "tracks": [
            {"id": "c", "section": "middle"},
            {"id": "a", "section": "opener"},
            {"id": "x", "section": "middle"},
            {"id": "b", "section": "middle"},
            {"id": "d", "section": "close"},
        ],
    }
    views = {
        "v1": {"name": "Peak", "trackIds": ["b", "y"], "exportToRekordbox": True},
        "v2": {"name": "Off", "trackIds": ["a"], "exportToRekordbox": False},
    }
    cid = {"a": "1", "b": "2", "c": "3", "d": "4"}
    lists, missing = rw.gig_lists({"s1": s}, ["s1"], views, cid)
    assert lists == [
        {"path": ["02 Gigs", "2026-12-12 Paradiso"], "name": "opener", "ids": ["1"]},
        {"path": ["02 Gigs", "2026-12-12 Paradiso"], "name": "middle", "ids": ["3", "2"]},
        {"path": ["02 Gigs", "2026-12-12 Paradiso"], "name": "close", "ids": ["4"]},
        {"path": ["04 Crates"], "name": "Peak", "ids": ["2"]},
    ]
    assert missing == ["x", "y"]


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


def save(cfg, **over):
    return sets.save_set(settings.load(cfg), body(**over))["id"]


SET_TRACKS = [
    {"id": "l0", "section": "opener"},
    {"id": "l3", "section": "middle"},
    {"id": "gone", "section": "middle"},
    {"id": "l1", "section": "middle"},
    {"id": "l2", "section": "close"},
]


@needs_snapshot
def test_set_export_writes_an_owned_gig_folder_in_section_and_set_order(copy, cfg, capsys, monkeypatch, tmp_path):
    db, cid = copy
    before = tree(db)
    sid = save(cfg, name="Test gig", date="2026-12-31", tracks=SET_TRACKS)
    code, out = run(capsys, monkeypatch, "set-export", "--settings", cfg, "--id", sid)
    assert code == 0, out
    assert out["notInRekordbox"] == [{"id": "gone", "artist": "Nobody", "title": "Gone"}]
    assert (tmp_path / "backups" / out["backup"] / "master.db").exists()
    after = tree(db)
    owned = set(json.loads((tmp_path / "crate" / "rekordbox-owned.json").read_text())["ids"])
    gigs = child(after, "root", "02 Gigs")
    folder = child(after, gigs, "2026-12-31 Test gig")
    assert folder in owned and after[folder]["folder"]
    lists = [(p["name"], p["ids"]) for pid, p in after.items() if p["parent"] == folder]
    assert lists == [("opener", [cid["l0"]]), ("middle", [cid["l3"], cid["l1"]]), ("close", [cid["l2"]])]
    assert all(pid in owned for pid, p in after.items() if p["parent"] == folder)
    for pid, p in before.items():  # every playlist that was there survives unchanged (the user's 02 Gigs included)
        assert after[pid]["name"] == p["name"] and after[pid]["ids"] == p["ids"]
    # Only this set's folder is written: no genre lists, tags, colours or other playlists.
    new = {pid for pid in after if pid not in before}
    assert new - {gigs} == {folder} | {pid for pid, p in after.items() if p["parent"] == folder}
    assert "tags" not in out and "colors" not in out and out["folder"] == "02 Gigs/2026-12-31 Test gig"

    # A re-export replaces Crate's own copy; a later write keeps exporting the set.
    sets.save_set(settings.load(cfg), body(id=sid, name="Test gig", date="2026-12-31", tracks=SET_TRACKS[:2]))
    code, out = run(capsys, monkeypatch, "rekordbox-write", "--settings", cfg)
    assert code == 0, out
    again = tree(db)
    folders = [pid for pid, p in again.items() if p["parent"] == gigs and p["name"] == "2026-12-31 Test gig"]
    assert len(folders) == 1 and folders[0] != folder
    assert [(p["name"], p["ids"]) for p in again.values() if p["parent"] == folders[0]] == [
        ("opener", [cid["l0"]]),
        ("middle", [cid["l3"]]),
    ]


def test_set_export_checks_the_set_and_rekordbox_before_a_backup(cfg, capsys, monkeypatch, tmp_path):
    (tmp_path / "pioneer" / "master.db").write_text("")
    assert run(capsys, monkeypatch, "set-export", "--settings", cfg, "--id", "nope") == (
        1,
        {"error": "Unknown set: nope"},
    )
    monkeypatch.setattr(rw, "running", lambda src: ["rekordbox"])
    code, out = run(capsys, monkeypatch, "set-export", "--settings", cfg, "--id", save(cfg))
    assert code == 1 and out["error"].startswith("Close Rekordbox first")
    assert not (tmp_path / "backups").exists()


@needs_snapshot
def test_set_export_refuses_a_folder_crate_does_not_own(copy, cfg, capsys, monkeypatch, tmp_path):
    db, _ = copy
    t = tree(db)
    gigs = child(t, "root", "02 Gigs")
    mine = next((p["name"] for p in t.values() if p["parent"] == gigs and p["folder"]), None) if gigs else None
    if not mine:
        pytest.skip("the snapshot has no folder of its own in 02 Gigs")
    date, name = mine.split(" ", 1)
    sid = save(cfg, name=name, date=date, tracks=SET_TRACKS)
    code, out = run(capsys, monkeypatch, "set-export", "--settings", cfg, "--id", sid)
    assert code == 1 and out["error"].startswith(f'Rekordbox already has a "02 Gigs/{mine}" that Crate did not make')
    assert tree(db) == t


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
