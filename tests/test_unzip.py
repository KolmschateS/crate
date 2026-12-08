"""Zips in the Bandcamp and Imports folders are unpacked on scan; the zip goes to the Trash."""

import json
import os
import time
import zipfile

import pytest
from conftest import ff

from crate import bandcamp
from crate.cli import main


def make_zip(path, entries, age=60):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        for name, data in entries.items():
            z.writestr(name, data)
    t = time.time() - age
    os.utime(path, (t, t))
    return path


def names(folder):
    return sorted(p.name for p in folder.iterdir())


def test_unzip_extracts_audio_and_art_flat_and_trashes_the_zip(tmp_path, home):
    z = make_zip(tmp_path / "bc" / "Artist - EP.zip", {
        "01 Intro.aiff": b"one", "cd2/02 Deep.flac": b"two", "cover.jpg": b"jpg", "../../evil.mp3": b"evil",
        "notes.txt": b"no", "__MACOSX/._01 Intro.aiff": b"meta", ".DS_Store": b"ds", "art/": b"",
    })  # fmt: skip
    zip_mtime = z.stat().st_mtime

    out = bandcamp.unzip([tmp_path / "bc"])

    folder = tmp_path / "bc" / "Artist - EP"
    assert out == {"unzipped": 1, "zipErrors": []}
    assert names(folder) == ["01 Intro.aiff", "02 Deep.flac", "cover.jpg", "evil.mp3"]
    assert not (tmp_path / "evil.mp3").exists() and not z.exists()
    assert (home / ".Trash" / "Artist - EP.zip").exists()
    assert all(p.stat().st_mtime == pytest.approx(zip_mtime) for p in folder.iterdir())


def test_unzip_keeps_same_names_and_never_overwrites_a_folder_or_the_trash(tmp_path, home):
    (tmp_path / "bc" / "EP").mkdir(parents=True)
    (home / ".Trash" / "EP.zip").write_bytes(b"older")
    make_zip(tmp_path / "bc" / "EP.zip", {"cd1/01 A.aiff": b"one", "cd2/01 A.aiff": b"two"})

    bandcamp.unzip([tmp_path / "bc"])

    assert names(tmp_path / "bc") == ["EP", "EP (2)"]
    assert names(tmp_path / "bc" / "EP (2)") == ["01 A (2).aiff", "01 A.aiff"]
    assert sorted(p.read_bytes() for p in (tmp_path / "bc" / "EP (2)").iterdir()) == [b"one", b"two"]
    assert (home / ".Trash" / "EP.zip").read_bytes() == b"older" and (home / ".Trash" / "EP (2).zip").exists()


def test_unzip_finds_nested_zips_but_skips_hidden_folders(tmp_path):
    make_zip(tmp_path / "in" / "label" / "Rel.zip", {"a.mp3": b"a"})
    hidden = make_zip(tmp_path / "in" / ".cache" / "Skip.zip", {"a.mp3": b"a"})

    assert bandcamp.unzip([tmp_path / "in", tmp_path / "missing"])["unzipped"] == 1

    assert names(tmp_path / "in" / "label" / "Rel") == ["a.mp3"] and hidden.exists()


def test_corrupt_zip_is_left_in_place_and_reported(tmp_path, home):
    bad = tmp_path / "bc" / "Broken.zip"
    bad.parent.mkdir()
    bad.write_bytes(b"PK\x03\x04 not really a zip")

    out = bandcamp.unzip([tmp_path / "bc"])

    assert out["unzipped"] == 0 and out["zipErrors"][0]["file"] == str(bad) and out["zipErrors"][0]["error"]
    assert names(tmp_path / "bc") == ["Broken.zip"] and names(home / ".Trash") == []


def test_zip_without_audio_or_art_is_reported_and_kept(tmp_path, home):
    z = make_zip(tmp_path / "bc" / "Notes.zip", {"notes.txt": b"no", "__MACOSX/._a.aiff": b"meta"})

    out = bandcamp.unzip([tmp_path / "bc"])

    assert out["unzipped"] == 0 and out["zipErrors"] == [{"file": str(z), "error": "No audio in zip"}]
    assert names(tmp_path / "bc") == ["Notes.zip"] and names(home / ".Trash") == []


def test_zip_over_the_size_cap_is_refused_without_a_folder(tmp_path, monkeypatch):
    monkeypatch.setattr("crate.bandcamp.MAX_UNZIP", 10)
    big = make_zip(tmp_path / "bc" / "Big.zip", {"a.aiff": b"x" * 11})

    out = bandcamp.unzip([tmp_path / "bc"])

    assert out["unzipped"] == 0 and len(out["zipErrors"]) == 1
    assert names(tmp_path / "bc") == ["Big.zip"] and big.exists()


def test_scan_unzips_bandcamp_and_imports_but_not_other_sources(capsys, tmp_path, noise_wav, home):
    ff("-i", noise_wav, "-t", "3", tmp_path / "t.flac")
    track = (tmp_path / "t.flac").read_bytes()
    src = tmp_path / "src"
    make_zip(tmp_path / "bc" / "Bought.zip", {"A - Bought.flac": track})
    make_zip(tmp_path / "imports" / "Promo.zip", {"B - Promo.flac": track})
    other = make_zip(src / "Other.zip", {"C - Other.flac": track})
    s = {k: str(tmp_path / k) for k in ("library", "quarantine", "cache", "imports")}
    s.update(bandcamp=str(tmp_path / "bc"), state=str(tmp_path / "state.json"), libraryIndex=str(tmp_path / "i.json"))
    s["sources"] = [str(src), s["bandcamp"], s["imports"]]
    (tmp_path / "settings.json").write_text(json.dumps(s))

    assert main(["scan", "--settings", str(tmp_path / "settings.json")]) == 0

    out = json.loads(capsys.readouterr().out)
    assert (out["unzipped"], out["zipErrors"], out["total"]) == (2, [], 2)
    files = {t["file"] for t in json.loads((tmp_path / "state.json").read_text())["tracks"].values()}
    assert files == {"A - Bought.flac", "B - Promo.flac"}
    assert other.exists() and names(home / ".Trash") == ["Bought.zip", "Promo.zip"]
