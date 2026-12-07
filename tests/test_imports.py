"""Import from Downloads: list audio and zips in the importFrom folders and move picked ones into the Imports folder."""

import errno
import io
import json
import os

import pytest

from crate import imports, settings
from crate.cli import main


@pytest.fixture
def cfg(tmp_path):
    dl, out = tmp_path / "dl", tmp_path / "imports"
    dl.mkdir()
    f = tmp_path / "settings.json"
    s = {k: str(tmp_path / k) for k in ("library", "quarantine", "cache")}
    s.update(sources=[], state=str(tmp_path / "state.json"), libraryIndex=str(tmp_path / "i.json"))
    s.update(bandcamp=str(tmp_path / "bc"), imports=str(out), importFrom=[str(dl)])
    f.write_text(json.dumps(s))
    return {"file": f, "dl": dl.resolve(), "out": out.resolve(), "dir": tmp_path}


def put(path, data=b"x"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def run(capsys, monkeypatch, cfg, command, stdin=...):
    if stdin is not ...:
        monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(stdin)))
    rc = main([command, "--settings", str(cfg["file"])])
    return rc, json.loads(capsys.readouterr().out)


def test_import_from_defaults_to_downloads_as_a_list(home):
    s = settings.load(home / "settings.json")
    assert s["importFrom"] == [(home / "Downloads").resolve()]
    assert s["imports"] == (home / "Music/Crate/Imports").resolve()


def test_list_shows_audio_and_zips_up_to_three_folders_deep(capsys, monkeypatch, cfg):
    dl = cfg["dl"]
    put(dl / "a.mp3", b"123")
    put(dl / "Album.zip")
    put(dl / "Label" / "EP" / "CD1" / "b.flac")
    for skipped in ("doc.pdf", ".hidden.mp3", ".cache/c.mp3", "Tool.app/Contents/d.mp3", "1/2/3/4/deep.mp3"):
        put(dl / skipped)
    os.symlink(put(cfg["dir"] / "outside" / "secret.mp3"), dl / "link.mp3")

    rc, out = run(capsys, monkeypatch, cfg, "import-list")

    assert rc == 0
    files = {f["name"]: f for f in out["files"]}
    assert set(files) == {"a.mp3", "Album.zip", "b.flac"}
    a = files["a.mp3"]
    assert (a["path"], a["folder"], a["size"]) == (str(dl / "a.mp3"), "", 3)
    assert a["mtime"] == pytest.approx((dl / "a.mp3").stat().st_mtime)
    assert files["b.flac"]["folder"] == os.path.join("Label", "EP", "CD1")


def test_move_puts_loose_files_in_imports_and_subfolder_files_in_their_folder(capsys, monkeypatch, cfg):
    dl, out = cfg["dl"], cfg["out"]
    paths = [
        put(dl / "a.mp3"),
        put(dl / "Album.zip"),
        put(dl / "Label" / "EP" / "1.aiff"),
        put(dl / "Label" / "EP" / "2.aiff"),
    ]

    rc, res = run(capsys, monkeypatch, cfg, "import-move", {"paths": [str(p) for p in paths]})

    assert rc == 0 and res["failed"] == [] and len(res["moved"]) == 4
    assert sorted(str(p.relative_to(out)) for p in out.rglob("*") if p.is_file()) == [
        "Album.zip", os.path.join("EP", "1.aiff"), os.path.join("EP", "2.aiff"), "a.mp3"
    ]  # fmt: skip
    assert not any(p.exists() for p in paths)


def test_move_never_overwrites(capsys, monkeypatch, cfg):
    put(cfg["out"] / "a.mp3", b"old")
    put(cfg["dl"] / "a.mp3", b"new")

    run(capsys, monkeypatch, cfg, "import-move", {"paths": [str(cfg["dl"] / "a.mp3")]})

    assert (cfg["out"] / "a.mp3").read_bytes() == b"old" and (cfg["out"] / "a (2).mp3").read_bytes() == b"new"


def test_move_refuses_paths_outside_import_folders_and_other_kinds(capsys, monkeypatch, cfg):
    dl = cfg["dl"]
    secret = put(cfg["dir"] / "outside" / "secret.mp3")
    os.symlink(secret, dl / "link.mp3")
    os.symlink(secret.parent, dl / "linkdir")
    bad = [secret, dl / "link.mp3", dl / "linkdir" / "secret.mp3", dl / ".." / "outside" / "secret.mp3",
           put(dl / "doc.pdf"), dl / "missing.mp3", dl]  # fmt: skip

    _, res = run(capsys, monkeypatch, cfg, "import-move", {"paths": [str(p) for p in bad]})

    assert res["moved"] == [] and [f["path"] for f in res["failed"]] == [str(p) for p in bad]
    assert secret.exists() and (dl / "doc.pdf").exists() and not cfg["out"].exists()


def test_move_copies_across_disks_then_removes_the_original(capsys, monkeypatch, cfg):
    src = put(cfg["dl"] / "a.mp3", b"bytes")

    def cross_device(a, b):
        raise OSError(errno.EXDEV, "Invalid cross-device link")

    monkeypatch.setattr("crate.imports.os.rename", cross_device)

    rc, res = run(capsys, monkeypatch, cfg, "import-move", {"paths": [str(src)]})

    assert rc == 0 and res["failed"] == []
    assert (cfg["out"] / "a.mp3").read_bytes() == b"bytes" and not src.exists()


def test_move_across_disks_removes_a_partial_copy_when_the_copy_fails(capsys, monkeypatch, cfg):
    src = put(cfg["dl"] / "a.mp3", b"bytes")

    def cross_device(a, b):
        raise OSError(errno.EXDEV, "Invalid cross-device link")

    def broken_copy(a, b):
        put(b, b"by")
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr("crate.imports.os.rename", cross_device)
    monkeypatch.setattr("crate.imports.shutil.copy2", broken_copy)

    rc, res = run(capsys, monkeypatch, cfg, "import-move", {"paths": [str(src)]})

    assert rc == 0 and res["moved"] == [] and "No space" in res["failed"][0]["error"]
    assert src.read_bytes() == b"bytes" and not (cfg["out"] / "a.mp3").exists()


@pytest.mark.parametrize("body", [None, {"paths": "a.mp3"}, {"paths": [1]}])
def test_move_refuses_a_bad_body(capsys, monkeypatch, cfg, body):
    assert run(capsys, monkeypatch, cfg, "import-move", body)[0] == 1


def test_list_and_move_with_a_missing_import_folder(capsys, monkeypatch, cfg):
    cfg["dl"].rmdir()
    assert run(capsys, monkeypatch, cfg, "import-list") == (0, {"files": []})
    assert imports.move(settings.load(cfg["file"]), []) == {"moved": [], "failed": []}
