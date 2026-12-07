import json
import shutil
from datetime import date, datetime
from pathlib import Path

import pytest

from crate import rekordbox, settings
from crate import rekordbox_write as rw
from crate.cli import main

FAMILIES = settings.DEFAULTS["families"]
SNAPSHOT = Path("~/Music/Crate/.crate/rekordbox-snapshot/master.db").expanduser()
VOCAB = {
    "family": ["ambient", "house", "techno"],
    "style": ["acid", "deep"],
    "sound": ["vocal"],
    "use": ["opener", "closer"],
}


def run(capsys, *argv, stdin=None, monkeypatch=None):
    if stdin is not None:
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
    path = tmp_path / "settings.json"
    path.write_text(json.dumps(data))
    monkeypatch.setattr(rw, "running", lambda: False)
    return path


# --- running guard -------------------------------------------------------------------------------------------------


def test_running_uses_pyrekordbox_process_check(monkeypatch):
    import pyrekordbox.utils

    monkeypatch.setattr(pyrekordbox.utils, "get_rekordbox_pid", lambda: 4242)
    assert rw.running() is True
    monkeypatch.setattr(pyrekordbox.utils, "get_rekordbox_pid", lambda: 0)
    assert rw.running() is False


@pytest.mark.parametrize("argv", [["rekordbox-write"], ["rekordbox-restore", "--name", "master-20260101-000000"]])
def test_write_and_restore_refuse_while_rekordbox_runs(cfg, capsys, monkeypatch, tmp_path, argv):
    (tmp_path / "pioneer" / "master.db").write_bytes(b"db")
    monkeypatch.setattr(rw, "running", lambda: True)
    code, out = run(capsys, *argv, "--settings", cfg)
    assert code == 1 and out == {"error": "Close Rekordbox first"}
    assert not (tmp_path / "backups").exists()


# --- backups -------------------------------------------------------------------------------------------------------


def test_backup_copies_existing_files_and_keeps_newest_20(tmp_path):
    src, dest = tmp_path / "pioneer", tmp_path / "backups"
    src.mkdir()
    (src / "master.db").write_bytes(b"db")
    (src / "master.db-wal").write_bytes(b"wal")
    (src / "masterPlaylists6.xml").write_text("<x/>")
    owned = tmp_path / "rekordbox-owned.json"
    owned.write_text("{}")
    for i in range(22):
        (dest / f"master-202601{i + 1:02d}-000000").mkdir(parents=True)
    name = rw.backup(src, dest, owned, now=datetime(2026, 12, 7, 2, 3, 4))
    assert name == "master-20261207-020304"
    names = sorted(p.name for p in dest.iterdir())
    assert len(names) == 20 and names[-1] == name and names[0] == "master-20260104-000000"
    assert sorted(p.name for p in (dest / name).iterdir()) == [
        "master.db",
        "master.db-wal",
        "masterPlaylists6.xml",
        "rekordbox-owned.json",
    ]


def test_status_lists_backups_newest_first_and_queue_count(cfg, capsys, tmp_path):
    for n in ("master-20261201-100000", "master-20261205-093000"):
        (tmp_path / "backups" / n).mkdir(parents=True)
    (tmp_path / "crate" / "rekordbox-queue.json").write_text(json.dumps({"1": {"rating": 3}, "2": {"rating": 1}}))
    code, out = run(capsys, "rekordbox-status", "--settings", cfg)
    assert code == 0
    assert out == {
        "ok": True,
        "running": False,
        "queued": 2,
        "backups": [
            {"name": "master-20261205-093000", "createdAt": "2026-12-05T09:30:00"},
            {"name": "master-20261201-100000", "createdAt": "2026-12-01T10:00:00"},
        ],
    }


def test_restore_backs_up_current_state_then_copies_backup_back(cfg, capsys, monkeypatch, tmp_path):
    src = tmp_path / "pioneer"
    (src / "master.db").write_bytes(b"new")
    (src / "master.db-wal").write_bytes(b"newwal")
    old = tmp_path / "backups" / "master-20261201-100000"
    old.mkdir(parents=True)
    (old / "master.db").write_bytes(b"old")
    (old / "rekordbox-owned.json").write_text('{"ids": ["1"]}')
    synced = []
    monkeypatch.setattr(rekordbox, "sync", lambda c: synced.append(1) or {"ok": True})
    code, out = run(capsys, "rekordbox-restore", "--name", old.name, "--settings", cfg)
    assert code == 0 and out == {"ok": True, "restored": old.name}
    assert (src / "master.db").read_bytes() == b"old"
    assert not (src / "master.db-wal").exists()  # a newer WAL must never be replayed onto the restored db
    assert json.loads((tmp_path / "crate" / "rekordbox-owned.json").read_text()) == {"ids": ["1"]}
    safety = [p for p in (tmp_path / "backups").iterdir() if p.name != old.name]
    assert len(safety) == 1 and (safety[0] / "master.db-wal").read_bytes() == b"newwal"
    assert synced == [1]


def test_restoring_the_oldest_of_20_backups_survives_rotation(cfg, capsys, monkeypatch, tmp_path):
    (tmp_path / "pioneer" / "master.db").write_bytes(b"new")
    for i in range(20):
        (tmp_path / "backups" / f"master-202601{i + 1:02d}-000000").mkdir(parents=True)
        (tmp_path / "backups" / f"master-202601{i + 1:02d}-000000" / "master.db").write_bytes(b"old")
    monkeypatch.setattr(rekordbox, "sync", lambda c: {"ok": True})
    code, _ = run(capsys, "rekordbox-restore", "--name", "master-20260101-000000", "--settings", cfg)
    assert code == 0 and (tmp_path / "pioneer" / "master.db").read_bytes() == b"old"


@pytest.mark.parametrize("name", ["../pioneer", "nope", "master-20990101-000000"])
def test_restore_rejects_unknown_backup(cfg, capsys, tmp_path, name):
    (tmp_path / "pioneer" / "master.db").write_bytes(b"db")
    code, out = run(capsys, "rekordbox-restore", "--name", name, "--settings", cfg)
    assert code == 1 and out == {"error": f"Unknown backup: {name}"}
    assert (tmp_path / "pioneer" / "master.db").read_bytes() == b"db"


# --- queue ---------------------------------------------------------------------------------------------------------


def test_queue_merge_moves_tags_between_add_and_remove_and_keeps_rating():
    q = rw.merge_queue({}, {"1": {"myTags": {"add": ["house", "acid"]}, "rating": 4}})
    assert q == {"1": {"myTags": {"add": ["house", "acid"], "remove": []}, "rating": 4}}
    q = rw.merge_queue(q, {"1": {"myTags": {"remove": ["house"]}}})
    assert q == {"1": {"myTags": {"add": ["acid"], "remove": ["house"]}, "rating": 4}}
    q = rw.merge_queue(q, {"1": {"myTags": {"add": ["house"]}, "rating": 0}})
    assert q == {"1": {"myTags": {"add": ["acid", "house"], "remove": []}, "rating": 0}}


def test_queue_null_clears_a_track_and_empty_entries_are_dropped():
    q = {"1": {"myTags": {"add": ["house"], "remove": []}}, "2": {"myTags": {"add": [], "remove": []}, "rating": 2}}
    assert rw.merge_queue(q, {"1": None, "2": {"myTags": {"remove": ["x"]}}}) == {
        "2": {"myTags": {"add": [], "remove": ["x"]}, "rating": 2}
    }
    assert rw.merge_queue({"3": {"rating": 1}}, {"3": {"myTags": {"add": []}}}) == {"3": {"rating": 1}}
    assert rw.merge_queue({}, {"4": {"myTags": {"add": []}}}) == {}


@pytest.mark.parametrize(
    "change",
    [
        [],
        {"1": 5},
        {"x": {"rating": 1}},
        {"1": {"rating": 6}},
        {"1": {"rating": True}},
        {"1": {"myTags": {"add": [1]}}},
    ],
)
def test_queue_rejects_invalid_changes(change):
    assert isinstance(rw.merge_queue({}, change), str)


def test_queue_cli_merges_from_stdin(cfg, capsys, monkeypatch, tmp_path):
    body = json.dumps({"7": {"myTags": {"add": ["house"]}, "rating": 5}})
    code, out = run(capsys, "rekordbox-queue", "--settings", cfg, stdin=body, monkeypatch=monkeypatch)
    assert code == 0 and out == {"ok": True, "queued": 1}
    code, out = run(capsys, "rekordbox-queue", "--settings", cfg, stdin='{"7": null}', monkeypatch=monkeypatch)
    assert code == 0 and out == {"ok": True, "queued": 0}
    code, out = run(capsys, "rekordbox-queue", "--settings", cfg, stdin="nope", monkeypatch=monkeypatch)
    assert code == 1 and "error" in out


# --- colours -------------------------------------------------------------------------------------------------------


def test_first_family_in_settings_order_wins():
    assert rw.family_of(["deep", "techno", "house"], FAMILIES) == "house"
    assert rw.family_of(["function", "ambient"], FAMILIES) == "ambient"
    assert rw.family_of(["deep"], FAMILIES) is None


def test_family_colours_map_to_rekordbox_colour_ids():
    ids = {f: rw.COLOR_IDS[v["color"]] for f, v in FAMILIES.items()}
    assert ids == {
        "house": "4",
        "techno": "7",
        "electro": "8",
        "trance": "1",
        "break": "3",
        "ambient": "6",
        "function": "5",
    }
    assert "2" not in ids.values()  # Red stays reserved


# --- playlist plan -------------------------------------------------------------------------------------------------


def t(tags, rating=0, bpm=None, path="/lib/x.aiff", added=None):
    return {"path": path, "myTags": tags, "rating": rating, "bpm": bpm, "added": added}


def lists(plan):
    return {(*p["path"], p["name"]): p["ids"] for p in plan}


def test_plan_builds_family_style_and_star_lists_sorted_by_rating_then_bpm():
    tracks = {
        "1": t(["house", "acid"], 5, 125),
        "2": t(["house", "acid", "techno"], 3, 120),
        "3": t(["house", "acid"], 5, 118),
        "4": t(["techno", "deep"], 0),
        "5": t(["deep"], 5),
    }
    got = lists(rw.plan(tracks, VOCAB, FAMILIES, "/lib", date(2026, 12, 7)))
    assert got[("01 Genre", "House", "house - acid")] == ["3", "1", "2"]
    assert got[("01 Genre", "House", "house ★5")] == ["3", "1"]
    assert got[("01 Genre", "Techno", "techno - acid")] == ["2"]
    assert got[("01 Genre", "Techno", "techno - deep")] == ["4"]
    assert ("01 Genre", "Techno", "techno ★5") not in got  # empty lists are not created
    assert not any(k[:2] == ("01 Genre", "Ambient") for k in got)


def test_plan_builds_use_lists():
    tracks = {"1": t(["opener"], 2), "2": t(["opener", "house"], 4)}
    got = lists(rw.plan(tracks, VOCAB, FAMILIES, "/lib", date(2026, 12, 7)))
    assert got[("01 Genre", "Use", "opener")] == ["2", "1"]
    assert ("01 Genre", "Use", "closer") not in got


def test_plan_inbox_holds_library_tracks_without_family_or_rating():
    tracks = {
        "1": t(["house"], 0),
        "2": t(["deep"], 4),
        "3": t(["house"], 4),
        "4": t([], 0, path="/elsewhere/x.aiff"),
        "5": t([], 0, path="/library-other/x.aiff"),
    }
    got = lists(rw.plan(tracks, VOCAB, FAMILIES, "/lib", date(2026, 12, 7)))
    assert sorted(got[("00 Inbox",)]) == ["1", "2"]


def test_plan_dumps_per_day_for_60_days_then_per_month_newest_first():
    tracks = {
        "1": t([], added="2026-12-04"),
        "2": t([], added="2026-10-09"),  # 59 days ago
        "3": t([], added="2026-10-08"),  # 60 days ago: monthly
        "4": t([], added="2026-10-01"),
        "5": t([], added="2025-08-15"),
        "6": t([], added=None),
    }
    plan = [p for p in rw.plan(tracks, VOCAB, FAMILIES, "/lib", date(2026, 12, 7)) if p["path"] == ["98 Smarts"]]
    assert [(p["name"], sorted(p["ids"])) for p in plan] == [
        ("4-12-2026 dump", ["1"]),
        ("9-10-2026 dump", ["2"]),
        ("2026-10 dump", ["3", "4"]),
        ("2025-08 dump", ["5"]),
    ]


def test_dump_names_match_with_or_without_leading_zeros():
    assert rw.canonical("08-10-2026 dump") == rw.canonical("8-10-2026 dump") == "8-10-2026 dump"
    assert rw.canonical("Unprocessed") == "Unprocessed"


def test_deletable_keeps_owned_folders_that_hold_user_playlists():
    pls = [
        {"ID": "F1", "ParentID": "root", "Attribute": 1},
        {"ID": "P1", "ParentID": "F1", "Attribute": 0},
        {"ID": "P2", "ParentID": "F1", "Attribute": 0},
        {"ID": "F2", "ParentID": "root", "Attribute": 1},
        {"ID": "P3", "ParentID": "F2", "Attribute": 0},
        {"ID": "P4", "ParentID": "root", "Attribute": 0},
        {"ID": "P5", "ParentID": "root", "Attribute": 0},
    ]
    assert rw.deletable(pls, {"F1", "P1", "F2", "P3", "P4", "GONE"}) == ["F2", "P1", "P4"]


# --- against a copy of the real library ----------------------------------------------------------------------------

needs_snapshot = pytest.mark.skipif(not SNAPSHOT.exists(), reason="no Rekordbox snapshot on this machine")


@pytest.fixture
def copy(cfg, tmp_path, monkeypatch):
    import pyrekordbox.masterdb.database

    shutil.copyfile(SNAPSHOT, tmp_path / "pioneer" / "master.db")
    cfg.write_text(json.dumps({**json.loads(cfg.read_text()), "library": "~/Music/DJ"}))  # only read, for 00 Inbox
    # pyrekordbox refuses to commit while the real Rekordbox runs, even on a copy: tests only.
    monkeypatch.setattr(pyrekordbox.masterdb.database, "get_rekordbox_pid", lambda: 0)
    return tmp_path / "pioneer" / "master.db"


def tree(db_path):
    db = rekordbox.open_db(db_path)
    try:
        return {p.ID: (p.Name, p.ParentID, p.Attribute, p.SmartList) for p in db.get_playlist().all()}
    finally:
        db.close()


def songs(db_path):
    db = rekordbox.open_db(db_path)
    try:
        out = {}
        for s in db.get_playlist_songs().all():
            out.setdefault(s.PlaylistID, set()).add(s.ContentID)
        return out
    finally:
        db.close()


@needs_snapshot
def test_write_on_a_copy_applies_queue_colours_and_playlists(copy, cfg, capsys, monkeypatch, tmp_path):
    before_rows, _ = rekordbox.read(copy)
    before = tree(copy)
    before_songs = songs(copy)
    untagged = next(r for r in before_rows if not r["MyTags"] and r["Rating"] == 0)
    tagged = next(r for r in before_rows if "house" in r["MyTags"] and len(r["MyTags"]) > 1)
    drop = next(n for n in tagged["MyTags"] if n != "house")
    a, b = str(untagged["ID"]), str(tagged["ID"])
    queue = {a: {"myTags": {"add": ["techno", "acid"]}, "rating": 4}, b: {"myTags": {"remove": [drop]}}}
    run(capsys, "rekordbox-queue", "--settings", cfg, stdin=json.dumps(queue), monkeypatch=monkeypatch)

    code, out = run(capsys, "rekordbox-write", "--settings", cfg)
    assert code == 0, out
    assert out["tags"] == 3 and out["ratings"] == 1 and out["colors"] >= 1 and out["playlists"] > 0
    assert (tmp_path / "backups" / out["backup"] / "master.db").exists()
    assert json.loads((tmp_path / "crate" / "rekordbox-queue.json").read_text()) == {}

    rows = {str(r["ID"]): r for r in rekordbox.read(copy)[0]}
    assert sorted(rows[a]["MyTags"]) == ["acid", "techno"] and rows[a]["Rating"] == 4
    assert rows[a]["ColorID"] == "7"
    assert drop not in rows[b]["MyTags"] and rows[b]["ColorID"] == "4"
    no_family = [r for r in before_rows if not rw.family_of(r["MyTags"], FAMILIES) and str(r["ID"]) != a]
    assert all(rows[str(r["ID"])]["ColorID"] == r["ColorID"] for r in no_family)
    index = json.loads((tmp_path / "crate" / "rekordbox.json").read_text())
    assert sorted(index["tracks"][a]["myTags"]) == ["acid", "techno"]

    after = tree(copy)
    after_songs = songs(copy)
    owned = set(json.loads((tmp_path / "crate" / "rekordbox-owned.json").read_text())["ids"])
    names = {pid: n for pid, (n, *_) in after.items()}
    genre = next(pid for pid, (n, parent, *_) in after.items() if n == "01 Genre" and parent == "root")
    legacy = next(pid for pid, (n, parent, *_) in after.items() if n == "99 Legacy" and parent == "root")
    old = next(pid for pid, (n, parent, *_) in after.items() if n == "01 Genre (old)" and parent == legacy)
    assert old not in owned
    moved = [pid for pid, (_, parent, *_) in before.items() if parent == genre]
    assert moved and all(after[pid][1] == old for pid in moved)  # moved, never deleted
    for pid, (name, parent, attr, smart) in before.items():  # every user playlist survives unchanged
        assert pid in after and after[pid][0] == name and after[pid][2:] == (attr, smart)
        assert after[pid][1] == (old if pid in moved else parent)
        assert after_songs.get(pid) == before_songs.get(pid)
    house = next(pid for pid in owned if names[pid] == "House" and after[pid][1] == genre)
    assert any(after[pid][1] == house and names[pid].startswith("house - ") for pid in owned)
    assert any(names[pid] == "00 Inbox" and after[pid][1] == "root" for pid in owned)
    assert after_songs[next(pid for pid in owned if names[pid] == "00 Inbox")]
    smarts = next(pid for pid, (n, parent, *_) in after.items() if n == "98 Smarts" and parent == "root")
    dumps = [rw.canonical(n) for pid, (n, parent, *_) in after.items() if parent == smarts]
    assert len(dumps) == len(set(dumps))  # the user's own day lists are never duplicated

    # A second write rebuilds only Crate's own playlists and does not migrate again.
    code, out2 = run(capsys, "rekordbox-write", "--settings", cfg)
    assert code == 0 and out2["playlists"] == out["playlists"] and out2["tags"] == 0 and out2["colors"] == 0
    again = tree(copy)
    owned2 = set(json.loads((tmp_path / "crate" / "rekordbox-owned.json").read_text())["ids"])
    assert not owned & owned2
    assert {pid: v for pid, v in again.items() if pid not in owned2} == {
        pid: v for pid, v in after.items() if pid not in owned
    }
