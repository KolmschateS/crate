"""The settings-driven commands the UI calls: scan, index, apply-approved, answer, patch."""

import fcntl
import io
import json
import os
import time

import pytest
from conftest import ff
from mutagen.aiff import AIFF

from crate import settings, sort, state
from crate.cli import main


@pytest.fixture
def cfg(tmp_path):
    d = {k: tmp_path / k for k in ("src1", "src2", "library", "quarantine")}
    for p in d.values():
        p.mkdir()
    s = {
        "sources": [str(d["src1"]), str(d["src2"])],
        "library": str(d["library"]),
        "quarantine": str(d["quarantine"]),
        "state": str(tmp_path / "crate" / "state.json"),
        "libraryIndex": str(tmp_path / "crate" / "library.json"),
        "cache": str(tmp_path / "crate" / "cache"),
    }
    (tmp_path / "settings.json").write_text(json.dumps(s))
    return {**d, "file": tmp_path / "settings.json", "state": tmp_path / "crate" / "state.json",
            "index": tmp_path / "crate" / "library.json", "cache": tmp_path / "crate" / "cache"}  # fmt: skip


def run(capsys, monkeypatch, cfg, command, stdin=None, args=()):
    if stdin is not None:
        monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(stdin)))
    rc = main([command, "--settings", str(cfg["file"]), *args])
    out, err = capsys.readouterr()
    return rc, json.loads(out), [json.loads(line) for line in err.splitlines()]


def old(path):
    t = time.time() - 60
    os.utime(path, (t, t))
    return path


def test_settings_defaults_created_and_tilde_expanded(monkeypatch, tmp_path):
    monkeypatch.setenv("HOME", str(tmp_path))
    s = settings.load()
    written = json.loads((tmp_path / "Music/Crate/.crate/settings.json").read_text())
    assert written == settings.DEFAULTS
    assert s["sources"] == [
        (tmp_path / p).resolve()
        for p in ("Soulseek Downloads/complete", "Downloads", "Music/Crate/Bandcamp", "Music/Crate/Imports")
    ]
    assert s["library"] == (tmp_path / "Music/DJ").resolve()
    assert s["cache"] == (tmp_path / "Music/Crate/.crate/cache").resolve()
    assert s["rekordboxBackups"] == (tmp_path / "Music/Crate/Backups").resolve()
    assert list(s["families"]) == ["house", "techno", "electro", "trance", "break", "ambient", "function"]
    assert s["families"]["techno"] == {"color": "Blue", "symbol": "●"}


def test_first_run_with_missing_sources_and_library_scans_and_indexes_nothing(monkeypatch, capsys, tmp_path):
    monkeypatch.setenv("HOME", str(tmp_path))
    assert main(["scan"]) == 0
    assert json.loads(capsys.readouterr().out)["total"] == 0
    assert main(["index"]) == 0
    assert json.loads(capsys.readouterr().out)["total"] == 0
    assert not (tmp_path / "Music/DJ").exists()


def test_scan_all_sources_with_source_field_skips_partial_hidden_recent(capsys, monkeypatch, cfg, noise_wav):
    ff("-i", noise_wav, "-t", "3", cfg["src1"] / "A - One.flac")
    old(cfg["src1"] / "A - One.flac")
    (cfg["src2"] / "sub").mkdir()
    ff("-i", noise_wav, "-t", "3", cfg["src2"] / "sub" / "B - Two.wav")
    old(cfg["src2"] / "sub" / "B - Two.wav")
    ff("-i", noise_wav, "-t", "3", cfg["src2"] / "C - Fresh.flac")  # modified < 30 s ago
    for name in (".hidden.flac", "._B - Two.flac", "D.flac.part", "E.mp3.crdownload", "F.mp3.download"):
        (cfg["src2"] / name).write_bytes(b"x")
        old(cfg["src2"] / name)

    rc, out, err = run(capsys, monkeypatch, cfg, "scan")

    assert rc == 0
    assert out == {"added": 2, "updated": 0, "removed": 0, "total": 2, "cached": 0, "unzipped": 0, "zipErrors": []}
    tracks = {t["file"]: t for t in json.loads(cfg["state"].read_text())["tracks"].values()}
    assert set(tracks) == {"A - One.flac", "B - Two.wav"}
    assert tracks["A - One.flac"]["source"] == str(cfg["src1"].resolve())
    assert tracks["B - Two.wav"]["source"] == str(cfg["src2"].resolve())
    assert tracks["A - One.flac"]["proposal"]["dest"] == str(cfg["library"].resolve() / "A - One.aiff")
    assert tracks["A - One.flac"]["spectrogram_png"].startswith(str(cfg["cache"].resolve()))
    assert tracks["A - One.flac"]["size"] == (cfg["src1"] / "A - One.flac").stat().st_size
    assert [(e["event"], e["done"], e["total"]) for e in err] == [("progress", 1, 2), ("progress", 2, 2)]
    assert {e["file"] for e in err} == {"A - One.flac", "B - Two.wav"}


def test_scan_duplicate_check_uses_library_index(capsys, monkeypatch, cfg, noise_wav):
    ff("-i", noise_wav, "-t", "3", "-metadata", "initialkey=F#m", cfg["src1"] / "A - One.flac")
    old(cfg["src1"] / "A - One.flac")
    cfg["index"].parent.mkdir(parents=True)
    cfg["index"].write_text(json.dumps({"tracks": {"x": {"path": "/lib/a one.mp3", "artist": "a", "title": "ONE"}}}))
    run(capsys, monkeypatch, cfg, "scan")
    (t,) = json.loads(cfg["state"].read_text())["tracks"].values()
    assert t["duplicate_of"] == "/lib/a one.mp3"
    assert (t["key"], t["camelot"]) == ("F#m", "11A")


def test_patch_marks_corrected_and_rescan_keeps_artist_title(capsys, monkeypatch, cfg, noise_wav):
    ff("-i", noise_wav, "-t", "3", cfg["src1"] / "A - One.flac")
    old(cfg["src1"] / "A - One.flac")
    run(capsys, monkeypatch, cfg, "scan")
    (tid,) = json.loads(cfg["state"].read_text())["tracks"]
    run(capsys, monkeypatch, cfg, "patch", {"tracks": {tid: {"proposal": {"genre": "Techno"}}}})
    assert "corrected" not in json.loads(cfg["state"].read_text())["tracks"][tid]
    run(capsys, monkeypatch, cfg, "patch", {"tracks": {tid: {"artist": "Real Artist", "title": "Real Title"}}})
    assert json.loads(cfg["state"].read_text())["tracks"][tid]["corrected"] is True

    _, out, _ = run(capsys, monkeypatch, cfg, "scan")

    t = json.loads(cfg["state"].read_text())["tracks"][tid]
    assert out == {"added": 0, "updated": 1, "removed": 0, "total": 1, "cached": 1, "unzipped": 0, "zipErrors": []}
    assert (t["artist"], t["title"]) == ("Real Artist", "Real Title")


def test_index_is_incremental_and_never_writes_to_library(capsys, monkeypatch, cfg, noise_wav):
    lib = cfg["library"]
    ff("-i", noise_wav, "-t", "3", "-metadata", "genre=Techno", "-metadata", "label=Lbl", "-metadata", "initialkey=1m",
       lib / "A - One.flac")  # fmt: skip
    ff("-i", noise_wav, "-t", "3", "-c:a", "libmp3lame", "-b:a", "320k", lib / "B - Two.mp3")
    before = {p.name: p.stat().st_mtime_ns for p in lib.iterdir()}

    rc, out, err = run(capsys, monkeypatch, cfg, "index")

    assert rc == 0 and out == {"total": 2, "added": 2, "updated": 0, "removed": 0}
    assert len(err) == 2 and err[-1]["total"] == 2
    index = json.loads(cfg["index"].read_text())
    assert index["updatedAt"]
    one = next(t for t in index["tracks"].values() if t["file"] == "A - One.flac")
    assert (one["artist"], one["title"], one["genre"], one["label"]) == ("A", "One", "Techno", "Lbl")
    assert one["format"] == "FLAC 16/44.1" and one["verdict"] == "ok" and one["cutoffKhz"] > 20
    assert one["duration"] > 2.9 and one["spectrum"]["khz"] and one["size"] > 0 and one["mtime"]
    assert one["spectrogram_png"].startswith(str(cfg["cache"].resolve()))
    assert {"bpm", "key", "year", "reason", "path", "id"} <= one.keys()
    assert (one["key"], one["camelot"]) == ("1m", "8A")

    def boom(*a, **k):
        raise AssertionError("unchanged file analyzed again")

    monkeypatch.setattr("crate.index.analyze", boom)
    assert run(capsys, monkeypatch, cfg, "index")[1] == {"total": 2, "added": 0, "updated": 0, "removed": 0}
    monkeypatch.undo()

    (lib / "B - Two.mp3").unlink()
    assert run(capsys, monkeypatch, cfg, "index")[1] == {"total": 1, "added": 0, "updated": 0, "removed": 1}
    assert [t["file"] for t in json.loads(cfg["index"].read_text())["tracks"].values()] == ["A - One.flac"]
    assert {p.name: p.stat().st_mtime_ns for p in lib.iterdir()} == {"A - One.flac": before["A - One.flac"]}


def test_apply_approved_flat_dest_quarantine_state_and_index(capsys, monkeypatch, cfg, noise_wav, tmp_path):
    good, bad, outside = cfg["src1"] / "good.flac", cfg["src2"] / "bad.mp3", tmp_path / "outside.mp3"
    ff("-i", noise_wav, "-t", "2", good)
    bad.write_bytes(b"suspect")
    outside.write_bytes(b"x")
    existing = cfg["library"] / "Old - Track.mp3"
    existing.write_bytes(b"existing")
    cfg["state"].parent.mkdir(parents=True)
    cfg["state"].write_text(json.dumps({"tracks": {
        "g": {"id": "g", "path": str(good), "artist": "A", "title": "T", "answer": "edit",
              "proposal": {"label": "L"}, "chosenGenre": "Techno", "edit": {"year": "2024"}},
        "b": {"id": "b", "path": str(bad), "artist": "B", "title": "U", "answer": "quarantine"},
        "o": {"id": "o", "path": str(outside), "artist": "C", "title": "V", "answer": "approve"},
        "d": {"id": "d", "path": str(bad), "status": "applied", "answer": "approve"},
    }}))  # fmt: skip

    size = good.stat().st_size
    rc, out, _ = run(capsys, monkeypatch, cfg, "apply-approved")

    dest = cfg["library"].resolve() / "A - T.aiff"
    res = {r["id"]: r for r in out["results"]}
    assert rc == 0 and set(res) == {"g", "b", "o"}
    assert res["g"] == {"id": "g", "action": "library", "status": "ok", "dest": str(dest), "freed": size}
    assert (out["deleted"], out["freedBytes"]) == (1, size)
    assert res["b"]["action"] == "quarantine" and res["b"]["status"] == "ok"
    assert res["o"]["status"] == "error" and res["o"]["error"] and outside.exists()
    assert dest.exists() and not good.exists()
    tags = AIFF(dest).tags
    assert (str(tags["TCON"]), str(tags["TPUB"]), str(tags["TDRC"])) == ("Techno", "L", "2024")
    assert (cfg["quarantine"] / "bad.mp3").read_bytes() == b"suspect"
    assert existing.read_bytes() == b"existing"
    tracks = json.loads(cfg["state"].read_text())["tracks"]
    assert (tracks["g"]["status"], tracks["g"]["path"]) == ("applied", str(dest))
    assert tracks["b"]["status"] == "quarantined"
    assert tracks["o"]["error"] and "status" not in tracks["o"]
    index = json.loads(cfg["index"].read_text())["tracks"]
    assert [t["path"] for t in index.values()] == [str(dest)]


def test_answer_validates_and_writes(capsys, monkeypatch, cfg):
    cfg["state"].parent.mkdir(parents=True)
    cfg["state"].write_text(json.dumps({"tracks": {"t1": {"id": "t1"}}, "questions": {"q1": {"options": ["Y"]}}}))
    for bad in (
        {"kind": "track", "id": "t1", "answer": "delete"},
        {"kind": "track", "id": "nope", "answer": "approve"},
        {"kind": "question", "id": "q1", "answer": "N"},
        {"kind": "track", "id": "t1", "answer": "edit", "edit": "x"},
        {"kind": "track", "id": "t1", "answer": "skip", "note": 3},
        ["not", "an", "object"],
    ):
        rc, out, _ = run(capsys, monkeypatch, cfg, "answer", bad)
        assert rc == 1 and out["error"], bad
    assert "answer" not in json.loads(cfg["state"].read_text())["tracks"]["t1"]

    rc, out, _ = run(
        capsys,
        monkeypatch,
        cfg,
        "answer",
        {"kind": "track", "id": "t1", "answer": "edit", "edit": {"genre": "G", "x": 1}},
    )
    assert (rc, out) == (0, {"ok": True})
    assert run(capsys, monkeypatch, cfg, "answer", {"kind": "question", "id": "q1", "answer": "Y", "note": "n"})[1] == {
        "ok": True
    }
    s = json.loads(cfg["state"].read_text())
    assert (s["tracks"]["t1"]["answer"], s["tracks"]["t1"]["edit"]) == ("edit", {"genre": "G"})
    assert (s["questions"]["q1"]["answer"], s["questions"]["q1"]["note"]) == ("Y", "n")


def test_patch_takes_json_argument_without_reading_stdin(capsys, monkeypatch, cfg):
    monkeypatch.setattr("sys.stdin", io.StringIO("not json"))
    change = {"questions": {"q1": {"order": 1, "title": "Genre?", "options": ["Techno", "House"]}}}

    rc = main(["patch", "--settings", str(cfg["file"]), "--json", json.dumps(change)])

    assert rc == 0
    assert json.loads(cfg["state"].read_text())["questions"]["q1"]["title"] == "Genre?"


def write_tracks(cfg, tracks):
    cfg["state"].parent.mkdir(parents=True, exist_ok=True)
    cfg["state"].write_text(json.dumps({"tracks": tracks}))


def test_genre_answer_sets_and_clears_chosen_genre(capsys, monkeypatch, cfg):
    write_tracks(cfg, {"t1": {"id": "t1"}})
    for bad in (
        {"kind": "genre", "id": "nope", "genre": "House"},
        {"kind": "genre", "id": "t1", "genre": 3},
        {"kind": "genre", "id": "t1", "genre": "x" * 61},
    ):
        rc, out, _ = run(capsys, monkeypatch, cfg, "answer", bad)
        assert rc == 1 and out["error"], bad
    assert run(capsys, monkeypatch, cfg, "answer", {"kind": "genre", "id": "t1", "genre": "Tech House"})[1] == {
        "ok": True
    }
    assert json.loads(cfg["state"].read_text())["tracks"]["t1"]["chosenGenre"] == "Tech House"
    run(capsys, monkeypatch, cfg, "answer", {"kind": "genre", "id": "t1", "genre": ""})
    assert "chosenGenre" not in json.loads(cfg["state"].read_text())["tracks"]["t1"]


def test_apply_approved_tags_genre_only_from_dj_choice(capsys, monkeypatch, cfg, noise_wav):
    files = {k: cfg["src1"] / f"{k}.flac" for k in ("c", "n", "e")}
    for p in files.values():
        ff("-i", noise_wav, "-t", "1", "-metadata", "genre=FileGenre", p)
    proposal = {"genre": "Techno", "label": "L"}
    write_tracks(cfg, {
        "c": {"id": "c", "path": str(files["c"]), "artist": "A", "title": "C", "answer": "approve",
              "proposal": proposal, "chosenGenre": "Deep House"},
        "n": {"id": "n", "path": str(files["n"]), "artist": "A", "title": "N", "answer": "approve",
              "proposal": proposal, "genreSuggestions": ["Techno"]},
        "e": {"id": "e", "path": str(files["e"]), "artist": "A", "title": "E", "answer": "edit",
              "proposal": proposal, "chosenGenre": "Deep House", "edit": {"genre": "Electro"}},
    })  # fmt: skip

    run(capsys, monkeypatch, cfg, "apply-approved")

    lib = cfg["library"].resolve()
    assert str(AIFF(lib / "A - C.aiff").tags["TCON"]) == "Deep House"
    assert "TCON" not in AIFF(lib / "A - N.aiff").tags
    assert str(AIFF(lib / "A - N.aiff").tags["TPUB"]) == "L"
    assert str(AIFF(lib / "A - E.aiff").tags["TCON"]) == "Electro"


def test_bulk_answer_validates_all_ids_then_writes_all(capsys, monkeypatch, cfg):
    write_tracks(cfg, {
        "a": {"id": "a", "status": "proposed"}, "b": {"id": "b", "status": "in_library"},
        "x": {"id": "x", "status": "applied"}, "q": {"id": "q", "status": "quarantined"},
    })  # fmt: skip
    for bad in (
        {"kind": "bulk", "ids": ["a", "nope"], "answer": "approve"},
        {"kind": "bulk", "ids": ["a", "x"], "answer": "approve"},
        {"kind": "bulk", "ids": ["a", "q"], "answer": "skip"},
        {"kind": "bulk", "ids": ["a"], "answer": "edit"},
        {"kind": "bulk", "ids": "a", "answer": "approve"},
        {"kind": "bulk", "ids": [], "answer": "approve"},
    ):
        rc, out, _ = run(capsys, monkeypatch, cfg, "answer", bad)
        assert rc == 1 and out["error"], bad
    assert not any("answer" in t for t in json.loads(cfg["state"].read_text())["tracks"].values())

    rc, out, _ = run(capsys, monkeypatch, cfg, "answer", {"kind": "bulk", "ids": ["a", "b"], "answer": "quarantine"})

    assert (rc, out) == (0, {"ok": True, "count": 2})
    tracks = json.loads(cfg["state"].read_text())["tracks"]
    assert (tracks["a"]["answer"], tracks["b"]["answer"]) == ("quarantine", "quarantine")


def test_scan_marks_library_duplicates_in_library_and_sets_source_name(capsys, monkeypatch, cfg, noise_wav):
    complete = cfg["src1"] / "complete"
    complete.mkdir()
    s = json.loads(cfg["file"].read_text())
    s["sources"] = [str(complete), str(cfg["src2"])]
    cfg["file"].write_text(json.dumps(s))
    old(ff("-i", noise_wav, "-t", "3", complete / "A - One.flac") or complete / "A - One.flac")
    old(ff("-i", noise_wav, "-t", "3", cfg["src2"] / "B - Two.flac") or cfg["src2"] / "B - Two.flac")
    ff("-i", noise_wav, "-t", "3", cfg["library"] / "A - One.wav")

    run(capsys, monkeypatch, cfg, "scan")

    tracks = {t["file"]: t for t in json.loads(cfg["state"].read_text())["tracks"].values()}
    one, two = tracks["A - One.flac"], tracks["B - Two.flac"]
    assert (one["status"], one["inLibrary"]) == ("in_library", True)
    assert two["status"] == "proposed" and not two.get("inLibrary")
    assert (one["sourceName"], two["sourceName"]) == ("src1", "src2")


def test_rescan_moves_existing_proposed_duplicate_to_in_library(capsys, monkeypatch, cfg, noise_wav):
    old(ff("-i", noise_wav, "-t", "3", cfg["src1"] / "A - One.flac") or cfg["src1"] / "A - One.flac")
    run(capsys, monkeypatch, cfg, "scan")
    (tid,) = json.loads(cfg["state"].read_text())["tracks"]
    ff("-i", noise_wav, "-t", "3", cfg["library"] / "A - One.wav")

    run(capsys, monkeypatch, cfg, "scan")

    t = json.loads(cfg["state"].read_text())["tracks"][tid]
    assert (t["status"], t["inLibrary"], t["sourceName"]) == ("in_library", True, "src1")


def test_rescan_copies_old_proposal_genre_into_suggestions(capsys, monkeypatch, cfg, noise_wav):
    old(ff("-i", noise_wav, "-t", "3", cfg["src1"] / "A - One.flac") or cfg["src1"] / "A - One.flac")
    run(capsys, monkeypatch, cfg, "scan")
    (tid,) = json.loads(cfg["state"].read_text())["tracks"]
    run(capsys, monkeypatch, cfg, "patch", {"tracks": {tid: {"proposal": {"genre": "Techno"}}}})

    run(capsys, monkeypatch, cfg, "scan")

    t = json.loads(cfg["state"].read_text())["tracks"][tid]
    assert t["genreSuggestions"] == ["Techno"] and "chosenGenre" not in t


def counting_analyze(monkeypatch):
    """Wraps crate.scan.analyze; returns the list of analyzed file names."""
    from crate import scan as scan_mod

    real, seen = scan_mod.analyze, []

    def wrapped(path, cache, fast=False):
        seen.append(path.name)
        return real(path, cache, fast)

    monkeypatch.setattr("crate.scan.analyze", wrapped)
    return seen


def two_files(cfg, noise_wav):
    for name in ("A - One.flac", "B - Two.flac"):
        old(ff("-i", noise_wav, "-t", "3", cfg["src1"] / name) or cfg["src1"] / name)


def test_second_scan_reuses_cached_analysis(capsys, monkeypatch, cfg, noise_wav):
    two_files(cfg, noise_wav)
    run(capsys, monkeypatch, cfg, "scan")
    first = json.loads(cfg["state"].read_text())["tracks"]
    cache = json.loads((cfg["state"].parent / "scan-cache.json").read_text())
    assert len(cache) == 2
    analyzed = counting_analyze(monkeypatch)

    rc, out, err = run(capsys, monkeypatch, cfg, "scan")

    assert rc == 0 and analyzed == [] and err == []
    assert out == {"added": 0, "updated": 2, "removed": 0, "total": 2, "cached": 2, "unzipped": 0, "zipErrors": []}
    second = json.loads(cfg["state"].read_text())["tracks"]
    keys = ("format", "cutoffKhz", "verdict", "reason", "spectrum", "spectrogram_png", "artist", "title")
    assert {i: {k: t[k] for k in keys} for i, t in second.items()} == {
        i: {k: t[k] for k in keys} for i, t in first.items()
    }


def test_scan_reanalyzes_touched_file_and_drops_deleted(capsys, monkeypatch, cfg, noise_wav):
    two_files(cfg, noise_wav)
    run(capsys, monkeypatch, cfg, "scan")
    t = time.time() - 45
    os.utime(cfg["src1"] / "A - One.flac", (t, t))
    (cfg["src1"] / "B - Two.flac").unlink()
    analyzed = counting_analyze(monkeypatch)

    _, out, err = run(capsys, monkeypatch, cfg, "scan")

    assert analyzed == ["A - One.flac"]
    assert [(e["done"], e["total"]) for e in err] == [(1, 1)]
    assert out == {"added": 0, "updated": 1, "removed": 1, "total": 1, "cached": 0, "unzipped": 0, "zipErrors": []}
    cache = json.loads((cfg["state"].parent / "scan-cache.json").read_text())
    assert [p.rsplit("/", 1)[1] for p in cache] == ["A - One.flac"]


def test_scan_reanalyzes_when_cached_spectrogram_is_missing(capsys, monkeypatch, cfg, noise_wav):
    two_files(cfg, noise_wav)
    run(capsys, monkeypatch, cfg, "scan")
    png = next(t for t in json.loads(cfg["state"].read_text())["tracks"].values() if t["file"] == "B - Two.flac")
    os.remove(png["spectrogram_png"])
    analyzed = counting_analyze(monkeypatch)

    _, out, _ = run(capsys, monkeypatch, cfg, "scan")

    assert analyzed == ["B - Two.flac"] and out["cached"] == 1
    assert os.path.exists(png["spectrogram_png"])


def test_scan_no_cache_reanalyzes_all(capsys, monkeypatch, cfg, noise_wav):
    two_files(cfg, noise_wav)
    run(capsys, monkeypatch, cfg, "scan")
    analyzed = counting_analyze(monkeypatch)

    _, out, _ = run(capsys, monkeypatch, cfg, "scan", args=["--no-cache"])

    assert sorted(analyzed) == ["A - One.flac", "B - Two.flac"] and out["cached"] == 0


def write_state(path, tracks=None, questions=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"meta": {"title": "T"}, "tracks": tracks or {}, "questions": questions or {}}))


def test_patch_keeps_dj_answers(monkeypatch, capsys, tmp_path):
    path = tmp_path / "state.json"
    write_state(
        path, {"t1": {"id": "t1", "proposal": {"genre": "", "dest": "d"}}}, {"q1": {"id": "q1", "options": ["A"]}}
    )
    assert state.answer(path, {"kind": "track", "id": "t1", "answer": "approve", "note": "n"}) is None
    assert state.answer(path, {"kind": "question", "id": "q1", "answer": "A"}) is None
    patch = {
        "meta": {"summary": "S"},
        "tracks": {
            "t1": {"proposal": {"genre": "Techno"}, "confidence": "high", "answer": "skip", "edit": {}, "note": "x"},
            "ghost": {"confidence": "low"},
        },
        "questions": {"q1": None, "q2": {"title": "New?", "options": ["Y", "N"], "answer": "Y"}},
    }
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(patch)))
    main(["patch", "--state", str(path)])
    summary = json.loads(capsys.readouterr().out)
    s = json.loads(path.read_text())
    t = s["tracks"]["t1"]
    assert (t["answer"], t["note"], "edit" in t) == ("approve", "n", False)
    assert t["proposal"] == {"genre": "Techno", "dest": "d"} and t["confidence"] == "high"
    assert "ghost" not in s["tracks"] and summary["skipped"] == ["ghost"]
    assert "q1" not in s["questions"] and "answer" not in s["questions"]["q2"]
    assert s["meta"]["summary"] == "S"


def test_update_holds_cross_process_lock(tmp_path):
    path = tmp_path / "state.json"

    def fn(data):
        with open(str(path) + ".lock") as other, pytest.raises(BlockingIOError):
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)

    state.update(path, fn)


def test_apply_approved_skips_already_quarantined_tracks(capsys, monkeypatch, cfg):
    f = cfg["src1"] / "back.mp3"
    f.write_bytes(b"x")
    write_state(cfg["state"], {"t1": {"id": "t1", "path": str(f), "status": "quarantined", "answer": "quarantine"}})
    assert run(capsys, monkeypatch, cfg, "apply-approved")[1]["results"] == []
    assert f.exists()


def test_merge_resets_done_track_back_in_inbox(tmp_path):
    path = tmp_path / "state.json"
    write_state(
        path, {"t1": {"id": "t1", "status": "applied", "answer": "approve", "edit": {"genre": "G"}, "error": "e"}}
    )
    scanned = {
        "id": "t1", "path": str(tmp_path / "A - B.mp3"), "tags": {"artist": "A", "title": "B", "genre": "", "label": "", "year": ""},
        "codec": "mp3", "bitrate": 320000, "sample_rate": 44100, "bits": 0, "cutoff_khz": 20.0, "verdict": "ok",
        "reason": "", "spectrum": None, "spectrogram_png": None, "duplicate_of": None,
    }  # fmt: skip
    state.merge(path, [scanned], tmp_path)
    t = json.loads(path.read_text())["tracks"]["t1"]
    assert t["status"] == "proposed"
    assert not {"answer", "edit", "error"} & t.keys()


def test_apply_keeps_source_when_the_aiff_duration_does_not_match(monkeypatch, cfg, noise_wav):
    src = cfg["src1"] / "x.flac"
    ff("-i", noise_wav, "-t", "2", src)
    real = sort.probe
    monkeypatch.setattr("crate.sort.probe", lambda p: {**real(p), "duration": 9.0} if p.suffix == ".aiff" else real(p))
    [r] = sort.apply(
        [{"action": "library", "path": str(src), "artist": "A", "title": "T"}],
        [cfg["src1"]],
        cfg["library"],
        cfg["quarantine"],
    )
    assert r["status"] == "error" and "duration" in r["error"]
    assert src.exists() and not list(cfg["library"].iterdir())


def test_apply_keeps_source_with_delete_originals_off(cfg, noise_wav):
    src = cfg["src1"] / "x.flac"
    ff("-i", noise_wav, "-t", "1", src)
    [r] = sort.apply(
        [{"action": "library", "path": str(src), "artist": "A", "title": "T"}],
        [cfg["src1"]],
        cfg["library"],
        cfg["quarantine"],
        delete=False,
    )
    assert r["status"] == "ok" and "freed" not in r and src.exists()


def test_apply_never_deletes_a_source_inside_the_library(tmp_path, noise_wav):
    lib = tmp_path / "src" / "lib"
    lib.mkdir(parents=True)
    src = lib / "x.flac"
    ff("-i", noise_wav, "-t", "1", src)
    [r] = sort.apply(
        [{"action": "library", "path": str(src), "artist": "A", "title": "T"}], [tmp_path / "src"], lib, tmp_path / "q"
    )
    assert r["status"] == "ok" and "freed" not in r and src.exists()


def test_apply_removes_emptied_folders_but_not_the_source_root(cfg, noise_wav):
    album = cfg["src1"] / "Artist" / "Album"
    album.mkdir(parents=True)
    ff("-i", noise_wav, "-t", "1", album / "x.flac")
    (cfg["src1"] / "Other").mkdir()
    (cfg["src1"] / "Other" / "y.mp3").write_bytes(b"y")
    plan = [{"action": "library", "path": str(album / "x.flac"), "artist": "A", "title": "T"},
            {"action": "quarantine", "path": str(cfg["src1"] / "Other" / "y.mp3")}]  # fmt: skip
    assert [r["status"] for r in sort.apply(plan, [cfg["src1"]], cfg["library"], cfg["quarantine"])] == ["ok", "ok"]
    assert cfg["src1"].is_dir() and not list(cfg["src1"].iterdir())


def test_delete_originals_setting_defaults_to_true_and_is_passed_to_apply(capsys, monkeypatch, cfg, noise_wav):
    assert settings.load(cfg["file"])["deleteOriginals"] is True
    s = json.loads(cfg["file"].read_text())
    cfg["file"].write_text(json.dumps({**s, "deleteOriginals": False}))
    src = cfg["src1"] / "x.flac"
    ff("-i", noise_wav, "-t", "1", src)
    write_state(cfg["state"], {"t": {"id": "t", "path": str(src), "artist": "A", "title": "T", "answer": "approve"}})
    _, out, _ = run(capsys, monkeypatch, cfg, "apply-approved")
    assert out["results"][0]["status"] == "ok" and (out["deleted"], out["freedBytes"]) == (0, 0) and src.exists()
