"""Inbox tagging: the intake store, downloadedAt, family genres in new files, carrying intake tags into the queue."""

import io
import json
import os
import shutil
import unicodedata
from datetime import UTC, datetime

import pytest
from conftest import ff
from mutagen.aiff import AIFF

from crate import rekordbox, settings, state
from crate import rekordbox_write as rw
from crate.cli import main
from crate.sort import family_genre

FAMILIES = settings.DEFAULTS["families"]
SETS = settings.DEFAULTS["tagSets"]


@pytest.fixture
def cfg(tmp_path):
    d = {k: tmp_path / k for k in ("src", "library", "quarantine", "pioneer")}
    for p in d.values():
        p.mkdir()
    crate = tmp_path / "crate"
    s = {
        "sources": [str(d["src"])],
        "library": str(d["library"]),
        "quarantine": str(d["quarantine"]),
        "state": str(crate / "state.json"),
        "libraryIndex": str(crate / "library.json"),
        "cache": str(crate / "cache"),
        "rekordbox": str(d["pioneer"]),
        "rekordboxIndex": str(crate / "rekordbox.json"),
        "rekordboxBackups": str(tmp_path / "backups"),
    }
    (tmp_path / "settings.json").write_text(json.dumps(s))
    return {**d, "file": tmp_path / "settings.json", "state": crate / "state.json", "home": crate}


def run(capsys, monkeypatch, cfg, command, stdin=None):
    if stdin is not None:
        monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(stdin)))
    rc = main([command, "--settings", str(cfg["file"])])
    return rc, json.loads(capsys.readouterr().out)


def write_state(cfg, tracks):
    cfg["state"].parent.mkdir(parents=True, exist_ok=True)
    cfg["state"].write_text(json.dumps({"tracks": tracks}))


def tracks(cfg):
    return json.loads(cfg["state"].read_text())["tracks"]


# --- intake store --------------------------------------------------------------------------------------------------


def test_intake_answer_stores_tags_and_rating_on_the_track(capsys, monkeypatch, cfg):
    write_state(cfg, {"t1": {"id": "t1"}})
    body = {"kind": "intake", "id": "t1", "myTags": ["house", "e3"], "rating": 4}
    assert run(capsys, monkeypatch, cfg, "answer", body) == (0, {"ok": True})
    assert tracks(cfg)["t1"]["intake"] == {"myTags": ["house", "e3"], "rating": 4}


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "intake", "id": "nope", "myTags": [], "rating": 0},
        {"kind": "intake", "id": "t1", "myTags": "house", "rating": 0},
        {"kind": "intake", "id": "t1", "myTags": [3], "rating": 0},
        {"kind": "intake", "id": "t1", "myTags": [], "rating": 6},
        {"kind": "intake", "id": "t1", "myTags": [], "rating": "5"},
    ],
)
def test_intake_answer_rejects_bad_bodies(capsys, monkeypatch, cfg, body):
    write_state(cfg, {"t1": {"id": "t1"}})
    rc, out = run(capsys, monkeypatch, cfg, "answer", body)
    assert rc == 1 and out["error"]
    assert "intake" not in tracks(cfg)["t1"]


def test_intake_answer_refuses_once_carried_to_rekordbox(capsys, monkeypatch, cfg):
    write_state(cfg, {"t1": {"id": "t1", "intake": {"myTags": ["house"], "rating": 0, "carried": True}}})
    rc, out = run(capsys, monkeypatch, cfg, "answer", {"kind": "intake", "id": "t1", "myTags": [], "rating": 0})
    assert rc == 1 and "carried" in out["error"]


# --- downloadedAt --------------------------------------------------------------------------------------------------


def scanned(tid, path):
    return {
        "id": tid, "path": str(path), "tags": {"artist": "A", "title": tid, "genre": "", "label": "", "year": ""},
        "codec": "mp3", "bitrate": 320000, "sample_rate": 44100, "bits": 0, "cutoff_khz": 20.0, "verdict": "ok",
        "reason": "", "spectrum": None, "spectrogram_png": None, "duplicate_of": None,
    }  # fmt: skip


def test_merge_sets_downloaded_at_when_first_seen_and_keeps_it(tmp_path):
    path, f = tmp_path / "state.json", tmp_path / "new.mp3"
    f.write_bytes(b"x")
    before = datetime.now(UTC).replace(microsecond=0)
    state.merge(path, [scanned("n", f)], tmp_path / "lib")
    first = json.loads(path.read_text())["tracks"]["n"]["downloadedAt"]
    assert datetime.fromisoformat(first) >= before
    state.merge(path, [scanned("n", f)], tmp_path / "lib")
    assert json.loads(path.read_text())["tracks"]["n"]["downloadedAt"] == first


def test_merge_keeps_the_files_bpm_and_key(tmp_path):
    path, f = tmp_path / "state.json", tmp_path / "new.mp3"
    f.write_bytes(b"x")
    t = scanned("n", f)
    t["tags"].update(bpm="128", key="8A")
    state.merge(path, [t, scanned("m", f)], tmp_path / "lib")
    tracks = json.loads(path.read_text())["tracks"]
    assert (tracks["n"]["bpm"], tracks["n"]["key"]) == ("128", "8A")
    assert (tracks["m"]["bpm"], tracks["m"]["key"]) == (None, None)


def test_merge_falls_back_to_file_mtime_for_tracks_seen_before(tmp_path):
    path, f = tmp_path / "state.json", tmp_path / "old.mp3"
    f.write_bytes(b"x")
    os.utime(f, (1_700_000_000, 1_700_000_000))
    path.write_text(json.dumps({"tracks": {"o": {"id": "o", "status": "proposed"}}}))
    state.merge(path, [scanned("o", f)], tmp_path / "lib")
    assert json.loads(path.read_text())["tracks"]["o"]["downloadedAt"] == "2023-11-14T22:13:20+00:00"


# --- genre in new AIFF files ---------------------------------------------------------------------------------------


def test_family_genre_joins_families_in_family_order_capitalised():
    assert family_genre(["deep", "techno", "house"], FAMILIES) == "House / Techno"
    assert family_genre(["deep"], FAMILIES) == ""


def test_apply_writes_intake_families_as_genre_else_the_chosen_genre(capsys, monkeypatch, cfg, noise_wav):
    files = {k: cfg["src"] / f"{k}.flac" for k in ("f", "c")}
    for p in files.values():
        ff("-i", noise_wav, "-t", "1", "-metadata", "genre=FileGenre", p)
    existing = cfg["library"] / "Old - Track.aiff"
    existing.write_bytes(b"existing")
    write_state(cfg, {
        "f": {"id": "f", "path": str(files["f"]), "artist": "A", "title": "F", "answer": "approve",
              "chosenGenre": "Deep House", "intake": {"myTags": ["techno", "deep", "house"], "rating": 3}},
        "c": {"id": "c", "path": str(files["c"]), "artist": "A", "title": "C", "answer": "approve",
              "chosenGenre": "Deep House", "intake": {"myTags": ["deep"], "rating": 0}},
    })  # fmt: skip

    run(capsys, monkeypatch, cfg, "apply-approved")

    lib = cfg["library"].resolve()
    assert str(AIFF(lib / "A - F.aiff").tags["TCON"]) == "House / Techno"
    assert str(AIFF(lib / "A - C.aiff").tags["TCON"]) == "Deep House"
    assert existing.read_bytes() == b"existing"


# --- carrying intake tags into the Rekordbox queue -----------------------------------------------------------------


def rb_track(path, tags=(), rating=0):
    return {"path": path, "myTags": list(tags), "rating": rating}


def test_carry_merges_intake_into_the_queue_without_overwriting_rekordbox(cfg):
    c = settings.load(cfg["file"])
    lib = str(cfg["library"])
    write_state(cfg, {
        "a": {"id": "a", "status": "applied", "path": f"{lib}/A.aiff",
              "intake": {"myTags": ["house", "deep", "e3", "dark"], "rating": 4}},
        "b": {"id": "b", "status": "applied", "path": f"{lib}/B.aiff", "intake": {"myTags": ["techno"], "rating": 5}},
        "w": {"id": "w", "status": "applied", "path": f"{lib}/W.aiff", "intake": {"myTags": ["house"], "rating": 2}},
        "d": {"id": "d", "status": "applied", "path": f"{lib}/D.aiff",
              "intake": {"myTags": ["ambient"], "rating": 1, "carried": True}},
        "p": {"id": "p", "status": "proposed", "path": f"{lib}/P.aiff", "intake": {"myTags": ["trance"], "rating": 1}},
    })  # fmt: skip
    queue, _ = rw.files(c)
    queue.parent.mkdir(parents=True, exist_ok=True)
    queue.write_text(json.dumps({"1": {"myTags": {"add": [], "remove": ["deep"]}}}))
    rb = {
        "1": rb_track(f"{lib}/A.aiff", ["house", "e2"]),  # family already set, energy taken, user removed deep
        "2": rb_track(f"{lib}/B.aiff", rating=3),  # rating already set
        "4": rb_track(f"{lib}/D.aiff"),
        "5": rb_track(f"{lib}/P.aiff"),
    }

    assert rw.carry(c, rb) == 2

    assert json.loads(queue.read_text()) == {
        "1": {"myTags": {"add": ["dark"], "remove": ["deep"]}, "rating": 4},
        "2": {"myTags": {"add": ["techno"], "remove": []}},
    }
    t = tracks(cfg)
    assert t["a"]["intake"]["carried"] and t["b"]["intake"]["carried"]
    assert "carried" not in t["w"]["intake"]  # not imported in Rekordbox yet: still waiting
    assert "carried" not in t["p"]["intake"]


def test_carry_respects_a_queued_one_of_tag(cfg):
    c = settings.load(cfg["file"])
    lib = str(cfg["library"])
    write_state(cfg, {"a": {"id": "a", "status": "applied", "path": f"{lib}/A.aiff",
                            "intake": {"myTags": ["e3"], "rating": 0}}})  # fmt: skip
    queue, _ = rw.files(c)
    queue.parent.mkdir(parents=True, exist_ok=True)
    queue.write_text(json.dumps({"1": {"myTags": {"add": ["e5"], "remove": []}}}))
    assert rw.carry(c, {"1": rb_track(f"{lib}/A.aiff")}) == 1
    assert json.loads(queue.read_text()) == {"1": {"myTags": {"add": ["e5"], "remove": []}}}
    assert tracks(cfg)["a"]["intake"]["carried"]


def test_sync_carries_intake_tags(cfg, capsys, monkeypatch):
    (cfg["pioneer"] / "master.db").write_bytes(b"db")
    path = str(cfg["library"].resolve() / "A.aiff")
    write_state(
        cfg, {"a": {"id": "a", "status": "applied", "path": path, "intake": {"myTags": ["house"], "rating": 3}}}
    )
    keys = ("ID", "FolderPath", "Title", "ArtistName", "BPM", "KeyName", "GenreName", "Rating", "ColorID", "added")
    row = {**dict(zip(keys, (7, path, "T", "A", 0, None, None, 0, None, None))), "MyTags": []}
    monkeypatch.setattr(rekordbox, "read", lambda db, fn=None: [] if fn else ([row], {"family": ["house"]}))
    rc, out = run(capsys, monkeypatch, cfg, "rekordbox-sync")
    assert rc == 0 and out["carried"] == 1
    assert json.loads((cfg["home"] / "rekordbox-queue.json").read_text()) == {
        "7": {"myTags": {"add": ["house"], "remove": []}, "rating": 3}
    }


def test_waiting_counts_applied_intakes_not_carried_yet(cfg):
    write_state(cfg, {
        "a": {"id": "a", "status": "applied", "intake": {"myTags": ["house"], "rating": 0}},
        "b": {"id": "b", "status": "applied", "intake": {"myTags": ["house"], "rating": 0, "carried": True}},
        "c": {"id": "c", "status": "applied", "intake": {"myTags": [], "rating": 0}},
        "d": {"id": "d", "status": "proposed", "intake": {"myTags": ["house"], "rating": 0}},
    })  # fmt: skip
    assert rw.waiting(settings.load(cfg["file"])) == 1


# --- import playlist for tracks Rekordbox does not have yet --------------------------------------------------------


def import_m3u8(cfg):
    return cfg["state"].parent.parent / "Import into Rekordbox.m3u8"


def test_import_playlist_lists_applied_tracks_rekordbox_lacks(cfg):
    lib = cfg["library"]
    for n in ("Né.aiff", "In.aiff", "New2.aiff", "Prop.aiff"):
        (lib / n).write_bytes(b"x")
    nfd, nfc = (unicodedata.normalize(f, str(lib / "Né.aiff")) for f in ("NFD", "NFC"))
    write_state(cfg, {
        "a": {"id": "a", "status": "applied", "path": nfd, "artist": "Arté", "title": "One"},
        "b": {"id": "b", "status": "applied", "path": str(lib / "In.aiff"), "artist": "B", "title": "Two"},
        "c": {"id": "c", "status": "applied", "path": str(lib / "Gone.aiff"), "artist": "C", "title": "Three"},
        "d": {"id": "d", "status": "applied", "path": str(lib / "New2.aiff"), "artist": "D", "title": "Four"},
        "p": {"id": "p", "answer": "approve", "path": str(lib / "Prop.aiff"), "artist": "P", "title": "Five"},
    })  # fmt: skip
    (cfg["home"] / "rekordbox.json").write_text(json.dumps({"tracks": {"1": rb_track(str(lib / "In.aiff"))}}))
    (cfg["home"] / "library.json").write_text(json.dumps({"tracks": {"x": {"path": nfc, "duration": 301.6}}}))

    out = rw.import_playlist(settings.load(cfg["file"]))

    assert out == {"path": str(import_m3u8(cfg)), "count": 2}
    assert import_m3u8(cfg).read_text(encoding="utf-8") == (
        f"#EXTM3U\n#EXTINF:302,Arté - One\n{nfc}\n#EXTINF:-1,D - Four\n{lib / 'New2.aiff'}\n"
    )


def test_import_playlist_deletes_the_file_when_nothing_is_left(cfg):
    write_state(cfg, {})
    import_m3u8(cfg).write_text("#EXTM3U\n")
    assert rw.import_playlist(settings.load(cfg["file"])) == {"path": str(import_m3u8(cfg)), "count": 0}
    assert not import_m3u8(cfg).exists()


def test_sync_rewrites_the_import_playlist(cfg, capsys, monkeypatch):
    (cfg["pioneer"] / "master.db").write_bytes(b"db")
    path = cfg["library"] / "A.aiff"
    path.write_bytes(b"x")
    write_state(cfg, {"a": {"id": "a", "status": "applied", "path": str(path), "artist": "A", "title": "T"}})
    rw.import_playlist(settings.load(cfg["file"]))
    assert import_m3u8(cfg).exists()
    keys = ("ID", "FolderPath", "Title", "ArtistName", "BPM", "KeyName", "GenreName", "Rating", "ColorID", "added")
    row = {**dict(zip(keys, (7, str(path), "T", "A", 0, None, None, 0, None, None))), "MyTags": []}
    monkeypatch.setattr(rekordbox, "read", lambda db, fn=None: [] if fn else ([row], {}))
    assert run(capsys, monkeypatch, cfg, "rekordbox-sync")[0] == 0
    assert not import_m3u8(cfg).exists()


def test_apply_approved_writes_the_import_playlist(cfg, capsys, monkeypatch):
    path = cfg["library"] / "A.aiff"
    path.write_bytes(b"x")
    write_state(cfg, {"a": {"id": "a", "status": "applied", "path": str(path), "artist": "A", "title": "T"}})
    run(capsys, monkeypatch, cfg, "apply-approved")
    assert import_m3u8(cfg).read_text() == f"#EXTM3U\n#EXTINF:-1,A - T\n{path}\n"


def test_status_reports_the_import_playlist(cfg, capsys, monkeypatch):
    write_state(cfg, {})
    _, out = run(capsys, monkeypatch, cfg, "rekordbox-status")
    assert out["importPlaylist"] == {"path": str(import_m3u8(cfg)), "count": 0}


# --- genre field in Rekordbox --------------------------------------------------------------------------------------

SNAPSHOT = rw.Path("~/Music/Crate/.crate/rekordbox-snapshot/master.db").expanduser()


@pytest.mark.skipif(not SNAPSHOT.exists(), reason="no Rekordbox snapshot on this machine")
def test_apply_genres_on_a_copy_sets_family_genre_and_adds_genre_rows_once(tmp_path):
    copy = tmp_path / "master.db"
    shutil.copyfile(SNAPSHOT, copy)
    db = rekordbox.open_db(copy)
    try:
        content = rekordbox.rows(db)
        tagged = [r for r in content if rw.family_of(r["MyTags"], FAMILIES)]
        untagged = {str(r["ID"]): r["GenreName"] for r in content if not rw.family_of(r["MyTags"], FAMILIES)}
        set_count, added = rw.apply_genres(db, content, FAMILIES)
        expected = {str(r["ID"]): family_genre(r["MyTags"], FAMILIES) for r in tagged}
        assert set_count == sum(r["GenreName"] != expected[str(r["ID"])] for r in tagged)
        names = [g.Name for g in db.get_genre().all()]
        assert len(names) == len(set(names))  # one row per name
        assert set(added) <= set(expected.values()) and len(added) == len(set(added))
        by_id = {str(c.ID): c for c in db.get_content().all()}
        assert all(by_id[i].GenreName == g for i, g in expected.items())
        assert all(by_id[i].GenreName == g for i, g in untagged.items())
        db.flush()
        assert rw.apply_genres(db, rekordbox.rows(db), FAMILIES) == (0, [])
    finally:
        db.rollback()
        db.close()


@pytest.mark.skipif(not SNAPSHOT.exists(), reason="no Rekordbox snapshot on this machine")
@pytest.mark.parametrize("write_genre", [True, False])
def test_write_on_a_copy_sets_genres_unless_switched_off(cfg, capsys, monkeypatch, write_genre):
    import pyrekordbox.masterdb.database

    db_path = cfg["pioneer"] / "master.db"
    shutil.copyfile(SNAPSHOT, db_path)
    cfg["file"].write_text(json.dumps({**json.loads(cfg["file"].read_text()), "writeGenre": write_genre}))
    monkeypatch.setattr(rw, "running", lambda src: [])
    # pyrekordbox refuses to commit while the real Rekordbox runs, even on a copy: tests only.
    monkeypatch.setattr(pyrekordbox.masterdb.database, "get_rekordbox_pid", lambda: 0)
    # The snapshot may already carry family genres from an earlier write: clear them on the copy so the write has work.
    db = rekordbox.open_db(db_path)
    by_id = {str(c.ID): c for c in db.get_content().all()}
    for r in rekordbox.rows(db):
        if rw.family_of(r["MyTags"], FAMILIES):
            by_id[str(r["ID"])].Genre = None
    db.commit()
    db.close()
    before = {r["ID"]: r["GenreName"] for r in rekordbox.read(db_path)[0]}
    rc, out = run(capsys, monkeypatch, cfg, "rekordbox-write")
    assert rc == 0, out
    rows = rekordbox.read(db_path)[0]
    if write_genre:
        fam = [r for r in rows if rw.family_of(r["MyTags"], FAMILIES)]
        assert all(r["GenreName"] == family_genre(r["MyTags"], FAMILIES) for r in fam)
        assert out["genres"] > 0 and isinstance(out["newGenres"], list)
    else:
        assert {r["ID"]: r["GenreName"] for r in rows} == before
        assert (out["genres"], out["newGenres"]) == (0, [])
