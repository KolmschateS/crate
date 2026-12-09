import json
import os
import shutil
import subprocess
from datetime import datetime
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
    monkeypatch.setattr(rw, "running", lambda src: [])
    return path


# --- running guard -------------------------------------------------------------------------------------------------


def test_running_names_rekordbox_from_the_process_check(monkeypatch, tmp_path):
    import pyrekordbox.utils

    monkeypatch.setattr(pyrekordbox.utils, "get_rekordbox_pid", lambda: 4242)
    assert rw.running(tmp_path) == ["rekordbox"]
    monkeypatch.setattr(pyrekordbox.utils, "get_rekordbox_pid", lambda: 0)
    assert rw.running(tmp_path) == []


@pytest.mark.skipif(not (shutil.which("lsof") or os.path.exists("/usr/sbin/lsof")), reason="needs lsof")
@pytest.mark.parametrize("name", ["master.db", "master.db-wal"])
def test_running_names_any_process_holding_the_library_open(monkeypatch, tmp_path, name):
    import pyrekordbox.utils

    monkeypatch.setattr(pyrekordbox.utils, "get_rekordbox_pid", lambda: 0)
    (tmp_path / "master.db").write_bytes(b"db")
    (tmp_path / "master.db-wal").write_bytes(b"wal")
    me = Path(
        subprocess.run(
            ["ps", "-o", "comm=", "-p", str(os.getpid())], capture_output=True, text=True, check=True
        ).stdout.strip()
    )
    assert rw.running(tmp_path) == []  # lsof exit 1 = nobody
    with open(tmp_path / name, "rb"):
        assert rw.running(tmp_path) == [me.name]


@pytest.mark.parametrize(
    "argv", [["rekordbox-write"], ["playlist-write"], ["rekordbox-restore", "--name", "master-20260101-000000"]]
)
def test_writes_and_restore_refuse_while_the_library_is_open_and_take_no_backup(
    cfg, capsys, monkeypatch, tmp_path, argv
):
    (tmp_path / "pioneer" / "master.db").write_bytes(b"db")
    monkeypatch.setattr(rw, "running", lambda src: ["rekordbox", "rekordboxAgent"])
    code, out = run(capsys, *argv, "--settings", cfg)
    assert code == 1
    assert out == {"error": "Close Rekordbox first (rekordbox, rekordboxAgent still has the library open)"}
    assert not (tmp_path / "backups").exists()


def test_status_running_uses_the_library_check(cfg, capsys, monkeypatch):
    monkeypatch.setattr(rw, "running", lambda src: ["rekordboxAgent"])
    assert run(capsys, "rekordbox-status", "--settings", cfg)[1]["running"] is True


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
        "pendingPlaylistOps": 0,
        "backups": [
            {"name": "master-20261205-093000", "createdAt": "2026-12-05T09:30:00"},
            {"name": "master-20261201-100000", "createdAt": "2026-12-01T10:00:00"},
        ],
        "importPlaylist": {"path": str(tmp_path / "Import into Rekordbox.m3u8"), "count": 0},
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


def test_two_backups_in_one_second_get_a_numeric_suffix(tmp_path):
    src, dest = tmp_path / "pioneer", tmp_path / "backups"
    src.mkdir()
    (src / "master.db").write_bytes(b"db")
    now = datetime(2026, 12, 7, 2, 3, 4)
    names = [rw.backup(src, dest, tmp_path / "owned.json", now=now) for _ in range(2)]
    assert names == ["master-20261207-020304", "master-20261207-020304-2"]
    assert [b["name"] for b in rw.backups(dest)] == ["master-20261207-020304-2", "master-20261207-020304"]
    assert rw.backups(dest)[0]["createdAt"] == "2026-12-07T02:03:04"


def test_a_failed_backup_leaves_no_listed_backup(tmp_path, monkeypatch):
    src, dest = tmp_path / "pioneer", tmp_path / "backups"
    src.mkdir()
    (src / "master.db").write_bytes(b"db")
    (src / "master.db-wal").write_bytes(b"wal")
    real = shutil.copyfile

    def copy(a, b):
        if Path(a).name == "master.db-wal":
            raise OSError("disk full")
        return real(a, b)

    monkeypatch.setattr(rw.shutil, "copyfile", copy)
    with pytest.raises(OSError):
        rw.backup(src, dest, tmp_path / "owned.json")
    assert rw.backups(dest) == []
    assert not [p for p in dest.iterdir() if rw.BACKUP_NAME.fullmatch(p.name)]


def test_restore_copies_the_backups_wal_and_swaps_master_db_atomically(cfg, capsys, monkeypatch, tmp_path):
    src = tmp_path / "pioneer"
    (src / "master.db").write_bytes(b"new")
    (src / "master.db-wal").write_bytes(b"newwal")
    (src / "master.db-shm").write_bytes(b"newshm")
    old = tmp_path / "backups" / "master-20261201-100000"
    old.mkdir(parents=True)
    (old / "master.db").write_bytes(b"old")
    (old / "master.db-wal").write_bytes(b"oldwal")
    monkeypatch.setattr(rekordbox, "sync", lambda c: {"ok": True})
    real = shutil.copyfile

    def partial(a, b):  # a copy straight onto the live master.db would leave it half-written
        if Path(a).name == "master.db" and Path(a).parent == old:
            Path(b).write_bytes(b"ol")
            raise OSError("disk full")
        return real(a, b)

    monkeypatch.setattr(rw.shutil, "copyfile", partial)
    with pytest.raises(OSError):
        rw.restore(rw_cfg(cfg), old.name)
    assert (src / "master.db").read_bytes() == b"new"

    monkeypatch.setattr(rw.shutil, "copyfile", real)
    code, out = run(capsys, "rekordbox-restore", "--name", old.name, "--settings", cfg)
    assert code == 0, out
    assert (src / "master.db").read_bytes() == b"old" and (src / "master.db-wal").read_bytes() == b"oldwal"
    assert not (src / "master.db-shm").exists()
    assert sorted(p.name for p in src.iterdir()) == ["master.db", "master.db-wal"]


def rw_cfg(path):
    return settings.load(path)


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
    got = lists(rw.plan(tracks, VOCAB, FAMILIES, "/lib"))
    assert got[("01 Genre", "House", "house - acid")] == ["3", "1", "2"]
    assert got[("01 Genre", "House", "house ★5")] == ["3", "1"]
    assert got[("01 Genre", "Techno", "techno - all")] == ["2", "4"]
    assert got[("01 Genre", "Techno", "techno - acid")] == ["2"]
    assert got[("01 Genre", "Techno", "techno - deep")] == ["4"]
    assert ("01 Genre", "Techno", "techno ★5") not in got  # empty lists are not created
    assert not any(k[:2] == ("01 Genre", "Ambient") for k in got)


def test_plan_builds_use_lists():
    tracks = {"1": t(["opener"], 2), "2": t(["opener", "house"], 4)}
    got = lists(rw.plan(tracks, VOCAB, FAMILIES, "/lib"))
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
    got = lists(rw.plan(tracks, VOCAB, FAMILIES, "/lib"))
    assert sorted(got[("00 Inbox",)]) == ["1", "2"]


def test_plan_dumps_per_day_for_the_whole_history_newest_first():
    tracks = {
        "1": t([], added="2026-12-04"),
        "2": t([], added="2026-10-08"),
        "3": t([], added="2026-10-08"),
        "4": t([], added="2025-08-15"),
        "5": t([], added=None),
    }
    plan = [p for p in rw.plan(tracks, VOCAB, FAMILIES, "/lib") if p["path"] == ["98 Smarts"]]
    assert [(p["name"], sorted(p["ids"])) for p in plan] == [
        ("4-12-2026 dump", ["1"]),
        ("8-10-2026 dump", ["2", "3"]),
        ("15-8-2025 dump", ["4"]),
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


# --- write, with a fake db ------------------------------------------------------------------------------------------


class FakeTag:
    def __init__(self, name, parent):
        self.Name, self.ParentID = name, parent


class FakeDb:
    def __init__(self, tags=(), on_commit=None):
        self.tags, self.on_commit, self.committed = list(tags), on_commit, False

    def get_my_tag(self):
        return type("Q", (), {"all": lambda _: self.tags})()

    def commit(self):
        if self.on_commit:
            self.on_commit()
        self.committed = True

    def close(self):
        pass


@pytest.fixture
def fake_write(cfg, tmp_path, monkeypatch):
    (tmp_path / "pioneer" / "master.db").write_bytes(b"db")
    owned = tmp_path / "crate" / "rekordbox-owned.json"
    owned.write_text(json.dumps({"ids": ["OLD"], "migrated": False}))
    monkeypatch.setattr(rw, "apply_queue", lambda db, q: (0, 0))
    monkeypatch.setattr(rw, "new_tags", lambda db, sets: {})
    monkeypatch.setattr(rw, "ensure_groups", lambda db, sets: 0)
    monkeypatch.setattr(rw, "dedupe", lambda db: 0)
    monkeypatch.setattr(rekordbox, "rows", lambda db: [])
    monkeypatch.setattr(rw, "apply_colors", lambda db, c, f: 0)
    monkeypatch.setattr(rw, "apply_genres", lambda db, c, f: (0, []))
    monkeypatch.setattr(rekordbox, "vocabulary", lambda db: {})
    monkeypatch.setattr(rw, "plan", lambda *a: [])
    monkeypatch.setattr(rw.plist, "write_ops", lambda db, entries, owned: {"applied": [], "ids": {}, "conflicts": 0})
    monkeypatch.setattr(rekordbox, "sync", lambda c: {"ok": True})

    def rebuild(db, wanted, state):
        state.update(ids=["NEW"], migrated=True)
        return 1

    monkeypatch.setattr(rw, "rebuild", rebuild)

    def use(db):
        monkeypatch.setattr(rekordbox, "open_db", lambda p: db)
        return db

    return owned, use


# Ownership each entry point holds when it commits (only write() rebuilds Crate's playlists).
ENTRY_OWNED = {
    "rekordbox-write": {"ids": ["NEW"], "migrated": True},
    "playlist-write": {"ids": ["OLD"], "migrated": False},
}


@pytest.mark.parametrize("command", ENTRY_OWNED)
def test_every_write_saves_ownership_before_commit(cfg, capsys, fake_write, command):
    owned, use = fake_write
    seen = []
    use(FakeDb(on_commit=lambda: seen.append(json.loads(owned.read_text()))))
    code, out = run(capsys, command, "--settings", cfg)
    assert code == 0, out
    assert seen == [ENTRY_OWNED[command]]


@pytest.mark.parametrize("command", ENTRY_OWNED)
def test_every_write_restores_ownership_when_commit_fails(cfg, fake_write, monkeypatch, command):
    owned, use = fake_write
    synced = []
    monkeypatch.setattr(rekordbox, "sync", lambda c: synced.append(1))

    def boom():
        owned.write_text(json.dumps({"ids": ["HALF"]}))  # whatever was saved before the commit
        raise RuntimeError("commit failed")

    use(FakeDb(on_commit=boom))
    with pytest.raises(RuntimeError):
        main([command, "--settings", str(cfg)])
    assert json.loads(owned.read_text()) == {"ids": ["OLD"], "migrated": False}
    assert synced == []


def test_write_refuses_my_tag_names_used_in_two_groups_before_the_backup(cfg, capsys, fake_write, tmp_path):
    _, use = fake_write
    tags = [FakeTag("family", "root"), FakeTag("style", "root"), FakeTag("acid", "f"), FakeTag("acid", "s")]
    db = use(FakeDb(tags))
    code, out = run(capsys, "rekordbox-write", "--settings", cfg)
    assert code == 1 and out == {"error": "My Tag names must be unique across groups; duplicated: acid"}
    assert not db.committed
    assert rw.backups(tmp_path / "backups") == []


# --- the session every write goes through --------------------------------------------------------------------------


def test_session_backs_up_before_the_steps_change_anything(cfg, fake_write, tmp_path):
    _, use = fake_write
    use(FakeDb())
    seen = []

    def steps(db, owned):
        seen.append([b["name"] for b in rw.backups(tmp_path / "backups")])
        return {"done": 1}, None

    out = rw.session(settings.load(cfg), steps)
    assert seen == [[out["backup"]]]
    assert out == {"ok": True, "backup": out["backup"], "done": 1}


def test_session_check_refuses_before_the_backup_and_runs_no_steps(cfg, fake_write, tmp_path):
    _, use = fake_write
    db = use(FakeDb())
    out = rw.session(settings.load(cfg), lambda db, owned: pytest.fail("steps ran"), check=lambda db: "no good")
    assert out == {"error": "no good"}
    assert not db.committed
    assert rw.backups(tmp_path / "backups") == []


def test_session_refuses_a_missing_library_without_a_backup(cfg, tmp_path):
    out = rw.session(settings.load(cfg), lambda db, owned: pytest.fail("steps ran"))
    assert out == {"error": f"Rekordbox library not found: {tmp_path / 'pioneer' / 'master.db'}"}
    assert rw.backups(tmp_path / "backups") == []


def test_session_saves_ownership_before_commit_then_runs_after_and_syncs(cfg, fake_write, monkeypatch):
    owned, use = fake_write
    order = []
    monkeypatch.setattr(rekordbox, "sync", lambda c: order.append("sync"))
    use(FakeDb(on_commit=lambda: order.append(("commit", json.loads(owned.read_text())))))

    def steps(db, state):
        state["ids"] = ["NEW"]
        return {}, lambda: order.append("after")

    assert rw.session(settings.load(cfg), steps)["ok"]
    assert order == [("commit", {"ids": ["NEW"], "migrated": False}), "after", "sync"]


def test_session_restores_ownership_when_commit_fails_and_does_not_sync(cfg, fake_write, monkeypatch):
    owned, use = fake_write
    synced = []
    monkeypatch.setattr(rekordbox, "sync", lambda c: synced.append(1))

    def boom():
        raise RuntimeError("commit failed")

    use(FakeDb(on_commit=boom))

    def steps(db, state):
        state["ids"] = ["NEW"]
        return {}, lambda: pytest.fail("after ran")

    with pytest.raises(RuntimeError):
        rw.session(settings.load(cfg), steps)
    assert json.loads(owned.read_text()) == {"ids": ["OLD"], "migrated": False}
    assert synced == []


def test_write_takes_the_queue_and_keeps_changes_queued_meanwhile(cfg, fake_write):
    _, use = fake_write
    c = settings.load(cfg)
    path, _ = rw.files(c)
    path.write_text(json.dumps({"1": {"rating": 3}}))
    during = []

    def commit():  # the DJ queues track 2 while the write runs
        during.append(json.loads(path.read_text()))
        rw.queue(c, {"2": {"rating": 1}})

    use(FakeDb(on_commit=commit))
    assert rw.write(c)["ok"]
    assert during == [{}]
    assert json.loads(path.read_text()) == {"2": {"rating": 1}}


def test_write_puts_the_queue_back_under_newer_changes_when_the_commit_fails(cfg, fake_write):
    _, use = fake_write
    c = settings.load(cfg)
    path, _ = rw.files(c)
    path.write_text(json.dumps({"1": {"rating": 3, "myTags": {"add": ["a"], "remove": []}}}))

    def boom():
        rw.queue(c, {"1": {"myTags": {"add": ["b"]}}, "2": {"rating": 1}})
        raise RuntimeError("commit failed")

    use(FakeDb(on_commit=boom))
    with pytest.raises(RuntimeError):
        rw.write(c)
    assert json.loads(path.read_text()) == {
        "1": {"rating": 3, "myTags": {"add": ["a", "b"], "remove": []}},
        "2": {"rating": 1},
    }
    assert not path.with_name("rekordbox-queue.taken.json").exists()


def test_write_keeps_the_queue_empty_when_the_sync_after_the_commit_fails(cfg, fake_write, monkeypatch):
    _, use = fake_write
    c = settings.load(cfg)
    path, _ = rw.files(c)
    path.write_text(json.dumps({"1": {"rating": 3}}))

    def boom(c):
        raise RuntimeError("sync failed")

    monkeypatch.setattr(rekordbox, "sync", boom)
    use(FakeDb())
    with pytest.raises(RuntimeError):
        rw.write(c)
    assert json.loads(path.read_text()) == {}
    assert not path.with_name("rekordbox-queue.taken.json").exists()


def test_edits_taken_by_a_killed_write_come_back_on_the_next_read_and_write(cfg, fake_write, monkeypatch):
    _, use = fake_write
    c = settings.load(cfg)
    path, _ = rw.files(c)
    taken = path.with_name("rekordbox-queue.taken.json")
    taken.write_text(json.dumps({"1": {"rating": 3, "myTags": {"add": ["a"], "remove": []}}}))  # killed after the take
    path.write_text(json.dumps({"1": {"myTags": {"add": ["b"], "remove": []}}}))  # queued after the kill
    assert rw.status(c)["queued"] == 1
    applied = []
    monkeypatch.setattr(rw, "apply_queue", lambda db, q: applied.append(json.loads(json.dumps(q))) or (0, 0))
    use(FakeDb())
    assert rw.write(c)["ok"]
    assert applied == [{"1": {"rating": 3, "myTags": {"add": ["a", "b"], "remove": []}}}]
    assert json.loads(path.read_text()) == {} and not taken.exists()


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
    if any(n == "01 Genre (old)" for n, *_ in before.values()):
        pytest.skip("the snapshot was already written by Crate; this test needs a library before its first write")
    before_songs = songs(copy)
    untagged = next(r for r in before_rows if not r["MyTags"] and r["Rating"] == 0)
    tagged = next(r for r in before_rows if "house" in r["MyTags"] and len(r["MyTags"]) > 1)
    drop = next(n for n in tagged["MyTags"] if n != "house")
    a, b = str(untagged["ID"]), str(tagged["ID"])
    # e3 does not exist yet: the write adds the tag sets' tags first, then applies the queue.
    queue = {a: {"myTags": {"add": ["techno", "acid", "e3"]}, "rating": 4}, b: {"myTags": {"remove": [drop]}}}
    run(capsys, "rekordbox-queue", "--settings", cfg, stdin=json.dumps(queue), monkeypatch=monkeypatch)

    code, out = run(capsys, "rekordbox-write", "--settings", cfg)
    assert code == 0, out
    assert out["tags"] == 4 and out["ratings"] == 1 and out["colors"] >= 1 and out["playlists"] > 0
    assert out["newTags"] == 12
    assert (tmp_path / "backups" / out["backup"] / "master.db").exists()
    assert json.loads((tmp_path / "crate" / "rekordbox-queue.json").read_text()) == {}

    rows = {str(r["ID"]): r for r in rekordbox.read(copy)[0]}
    assert sorted(rows[a]["MyTags"]) == ["acid", "e3", "techno"] and rows[a]["Rating"] == 4
    assert rows[a]["ColorID"] == "7"
    assert drop not in rows[b]["MyTags"] and rows[b]["ColorID"] == "4"
    assert all(len(r["MyTags"]) == len(set(r["MyTags"])) for r in rows.values())
    no_family = [r for r in before_rows if not rw.family_of(r["MyTags"], FAMILIES) and str(r["ID"]) != a]
    assert all(rows[str(r["ID"])]["ColorID"] == r["ColorID"] for r in no_family)
    index = json.loads((tmp_path / "crate" / "rekordbox.json").read_text())
    assert sorted(index["tracks"][a]["myTags"]) == ["acid", "e3", "techno"]
    assert len(index["tags"]) == 4 and index["tags"]["use"][-9:-4] == ["e1", "e2", "e3", "e4", "e5"]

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
    assert (out2["newTags"], out2["duplicates"]) == (0, 0)
    again = tree(copy)
    owned2 = set(json.loads((tmp_path / "crate" / "rekordbox-owned.json").read_text())["ids"])
    assert not owned & owned2
    assert {pid: v for pid, v in again.items() if pid not in owned2} == {
        pid: v for pid, v in after.items() if pid not in owned
    }


def my_tags(db_path):
    from pyrekordbox.masterdb.models import DjmdMyTag

    cols = ("ID", "Seq", "Name", "Attribute", "ParentID", "UUID", "usn", "rb_local_usn", "created_at", "updated_at")
    db = rekordbox.open_db(db_path)
    try:
        return {t.ID: dict(zip(cols, (getattr(t, c) for c in cols))) for t in db.query(DjmdMyTag).all()}
    finally:
        db.close()


@needs_snapshot
def test_tag_set_tags_are_stored_like_rekordbox_stores_my_tags_and_created_once(copy):
    before = my_tags(copy)
    if any(t["Name"] == "e1" for t in before.values()):
        pytest.skip("the snapshot already has Crate's tag sets")
    sets = settings.DEFAULTS["tagSets"]
    db = rekordbox.open_db(copy)
    try:
        assert rw.ensure_groups(db, sets) == 12
        db.commit()
    finally:
        db.close()
    after = my_tags(copy)
    assert {i: after[i] for i in before} == before  # existing categories and tags untouched
    new = [t for i, t in after.items() if i not in before]
    assert all(t["ParentID"] != "root" for t in new)  # never a new category
    for t in new:
        assert t["Attribute"] == 0 and t["ID"].isdigit() and len(t["UUID"]) == 36 and t["rb_local_usn"]
    db = rekordbox.open_db(copy)
    try:
        vocab = rekordbox.vocabulary(db)
        assert rw.ensure_groups(db, sets) == 0
    finally:
        db.close()
    assert len(vocab) == 4
    assert vocab["use"][-9:] == ["e1", "e2", "e3", "e4", "e5", "tool", "track", "long intro", "long outro"]
    assert vocab["sound"][-3:] == ["dark", "neutral", "bright"]


class TagDb:
    def __init__(self, rows):
        self.rows = rows

    def get_my_tag(self):
        return type("Q", (), {"all": lambda _: list(self.rows)})()

    def add(self, row):
        self.rows.append(row)

    def generate_unused_id(self, table, is_28_bit=True):
        return 1000 + len(self.rows)


def categories(*extra):
    from pyrekordbox.masterdb.models import DjmdMyTag

    return [
        DjmdMyTag(ID=str(i), Seq=i, Name=n, Attribute=1, ParentID="root")
        for i, n in enumerate(["family", "style", "sound", "use"], 1)
    ] + [DjmdMyTag(ID=str(50 + i), Seq=1, Name=n, Attribute=0, ParentID=g) for i, (n, g) in enumerate(extra)]


def test_ensure_groups_adds_missing_set_tags_inside_existing_categories_only():
    db = TagDb(categories(("dark", "2"), ("tool", "4")))
    assert rw.ensure_groups(db, settings.DEFAULTS["tagSets"]) == 10  # "dark" is already a style, "tool" a use
    assert [t.Name for t in db.rows if t.ParentID == "root"] == ["family", "style", "sound", "use"]
    assert [t.Name for t in db.rows if t.ParentID == "3"] == ["neutral", "bright"]
    assert [t.Name for t in db.rows if t.ParentID == "4"] == ["tool", "e1", "e2", "e3", "e4", "e5"] + [
        "track",
        "long intro",
        "long outro",
    ]
    assert [t.Seq for t in db.rows if t.ParentID == "3"] == [1, 2]
    assert [t.Seq for t in db.rows if t.ParentID == "4"] == list(range(1, 10))


def test_ensure_groups_never_creates_a_category():
    db = TagDb(categories()[:3])
    with pytest.raises(ValueError, match='My Tag category "use" is missing'):
        rw.ensure_groups(db, settings.DEFAULTS["tagSets"])
    assert len(db.rows) == 3


def test_ensure_groups_refuses_to_pass_rekordbox_128_tag_limit():
    db = TagDb(categories(*((f"t{i}", "2") for i in range(117))))
    with pytest.raises(ValueError, match="128"):
        rw.ensure_groups(db, settings.DEFAULTS["tagSets"])
    assert len(db.rows) == 4 + 117


def test_write_reports_a_tag_set_error_before_the_backup(cfg, capsys, fake_write, monkeypatch, tmp_path):
    _, use = fake_write
    db = use(FakeDb())

    def missing(db, sets):
        raise ValueError('My Tag category "use" is missing')

    monkeypatch.setattr(rw, "new_tags", missing)
    code, out = run(capsys, "rekordbox-write", "--settings", cfg)
    assert code == 1 and out == {"error": 'My Tag category "use" is missing'}
    assert not db.committed
    assert rw.backups(tmp_path / "backups") == []


@needs_snapshot
def test_dedupe_keeps_one_row_per_track_and_tag(copy):
    from collections import Counter

    db = rekordbox.open_db(copy)
    try:
        pairs = Counter((s.ContentID, s.MyTagID) for s in db.get_my_tag_songs().all())
        extra = sum(n - 1 for n in pairs.values())
        assert rw.dedupe(db) == extra
        db.commit()
        assert Counter((s.ContentID, s.MyTagID) for s in db.get_my_tag_songs().all()) == dict.fromkeys(pairs, 1)
    finally:
        db.close()


# --- playlist changes ----------------------------------------------------------------------------------------------


def test_status_counts_pending_playlist_changes(cfg, capsys, tmp_path):
    (tmp_path / "crate" / "playlist-ops.json").write_text(json.dumps({"ops": [{"id": "a"}, {"id": "b"}], "undone": []}))
    assert run(capsys, "rekordbox-status", "--settings", cfg)[1]["pendingPlaylistOps"] == 2


def test_write_applies_playlist_changes_and_keeps_conflicts_and_new_ones(cfg, capsys, fake_write, monkeypatch):
    from crate import playlists as pl

    _, use = fake_write
    use(FakeDb())
    c = settings.load(cfg)
    ops = [{"id": "a", "op": {"type": "rename", "id": "tmp:x"}}, {"id": "b", "op": {"type": "rename", "id": "9"}}]
    pl.path(c).write_text(json.dumps({"ops": ops, "undone": [{"id": "z"}]}))

    def write_ops(db, entries, owned):
        assert [e["id"] for e in entries] == ["a", "b"] and owned == {"OLD"}
        pl.path(c).write_text(json.dumps({"ops": [*ops, {"id": "c", "op": {"listId": "tmp:x"}}], "undone": []}))
        return {"applied": ["a"], "ids": {"tmp:x": "123"}, "conflicts": 1}

    monkeypatch.setattr(pl, "write_ops", write_ops)
    code, out = run(capsys, "rekordbox-write", "--settings", cfg)
    assert code == 0 and (out["playlistOps"], out["playlistConflicts"]) == (1, 1)
    left = json.loads(pl.path(c).read_text())
    assert left == {"ops": [{**ops[1], "names": {}}, {"id": "c", "op": {"listId": "123"}, "names": {}}], "undone": []}


def view_shape(v):
    """The tree without ids: (path, seq, kind, trackIds) in tree order."""
    by = {n["id"]: n for n in v["nodes"]}

    def path(n):
        return (*path(by[n["parentId"]]), n["name"]) if n["parentId"] in by else (n["name"],)

    return [(path(n), n["seq"], n["kind"], n["trackIds"]) for n in v["nodes"]]


@needs_snapshot
def test_playlist_write_on_a_copy_gives_the_tree_the_view_showed(copy, cfg, capsys, monkeypatch, tmp_path):
    from crate import playlists as pl

    c = settings.load(cfg)
    rekordbox.sync(c)
    base, _, _ = pl.context(c)
    lists = [n for n in base if n["kind"] == "list" and len(n["trackIds"]) >= 3]
    mine, inner = lists[0], next(n for n in lists[1:] if n["parentId"] != "root")
    gone = next(n for n in lists if n["id"] not in (mine["id"], inner["id"]))
    pid = mine["id"]

    def do(*ops):
        out = pl.add(c, {"ops": list(ops)})
        assert out.get("ok"), out
        return {n["id"]: n for n in pl.show(c)["nodes"]}

    def entry(ids, p):
        return dict(zip(("trackId", "occurrence"), pl.ident(ids, p), strict=True))

    do(
        {"type": "createFolder", "tempId": "tmp:f", "name": "Crate test", "parentId": "root", "index": 0},
        {"type": "createList", "tempId": "tmp:l", "name": "warmup", "parentId": "tmp:f", "index": 0},
        {"type": "addTracks", "listId": "tmp:l", "trackIds": mine["trackIds"][:3], "index": 0},
    )
    ids = do({"type": "addTracks", "listId": pid, "trackIds": [mine["trackIds"][0]], "index": 1})[pid]["trackIds"]
    ids = do({"type": "moveTracks", "listId": pid, "entries": [entry(ids, 2)], "toIndex": 0})[pid]["trackIds"]
    do(
        {"type": "removeTracks", "listId": pid, "entries": [entry(ids, len(ids) - 1)]},
        {"type": "rename", "id": pid, "name": "renamed by Crate"},
        {"type": "moveNode", "id": pid, "parentId": "tmp:f", "index": 1},
        {"type": "duplicate", "id": "tmp:l", "tempId": "tmp:d", "parentId": "root", "index": 1},
        {"type": "setOrder", "listId": "tmp:d", "trackIds": mine["trackIds"][:3][::-1]},
        {"type": "moveNode", "id": inner["id"], "parentId": "root", "index": 0},
        {"type": "deleteNode", "id": gone["id"]},
    )
    want = pl.show(c)
    assert want["pending"] == 12 and want["conflicts"] == []

    code, out = run(capsys, "playlist-write", "--settings", cfg)
    assert code == 0, out
    assert (out["applied"], out["conflicts"]) == (12, 0)
    assert (tmp_path / "backups" / out["backup"] / "master.db").exists()
    got = pl.show(c)  # rekordbox.json was synced again from the written copy
    assert got["pending"] == 0
    assert view_shape(got) == view_shape(want)
    after = tree(copy)
    assert gone["id"] not in after and gone["id"] not in songs(copy)
    assert "root" not in after  # moving to the top level adds no "root" row
