import io
import json

from crate import settings
from crate.cli import main

ENGINE = [
    "analyze",
    "answer",
    "apply",
    "apply-approved",
    "audio-models",
    "audio-status",
    "bandcamp-cookie",
    "bandcamp-download",
    "bandcamp-sync",
    "commands",
    "compass",
    "discogs-collection",
    "discogs-release",
    "discogs-wants",
    "dupes",
    "gig-build",
    "gig-check",
    "gig-context",
    "gig-migrate",
    "gig-save",
    "import-list",
    "import-move",
    "index",
    "lookup",
    "map",
    "patch",
    "playlist-changes",
    "playlist-ops",
    "playlist-redo",
    "playlist-undo",
    "playlist-write",
    "playlists-view",
    "rekordbox-playlist",
    "rekordbox-queue",
    "rekordbox-restore",
    "rekordbox-status",
    "rekordbox-sync",
    "rekordbox-write",
    "scan",
    "settings-set",
    "similar",
    "suggest",
    "tagcheck",
    "tagcheck-ignore",
    "token",
    "view",
    "views-export",
    "vinyl-note",
    "vocab",
    "wantlist-like",
]


def test_commands_lists_every_command_with_its_flags_and_stdin(capsys):
    assert main(["commands"]) == 0
    out = json.loads(capsys.readouterr().out)["commands"]
    assert sorted(out) == ENGINE
    assert out["playlist-ops"] == {"flags": ["--settings"], "stdin": True}
    assert out["discogs-release"]["flags"] == ["--settings", "id"]
    assert out["token"] == {"flags": ["--settings", "--set", "--status", "--clear"], "stdin": False}
    assert "--settings" not in out["apply"]["flags"]


def test_invalid_json_stdin_answers_one_error_shape(capsys, monkeypatch):
    for command, error in (("answer", "invalid JSON object"), ("rekordbox-queue", "invalid JSON")):
        monkeypatch.setattr("sys.stdin", io.StringIO("{nope"))
        assert main([command]) == 1
        assert json.loads(capsys.readouterr().out) == {"error": error}


def settings_set(monkeypatch, f, body):
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(body)))
    return main(["settings-set", "--settings", str(f)])


def test_settings_set_saves_the_settings_page_keys_and_keeps_the_rest(tmp_path, capsys, monkeypatch):
    f = tmp_path / "settings.json"
    f.write_text(json.dumps({"library": "~/Old", "rekordbox": "~/rb"}))
    page = {"sources": ["~/S"], "library": "~/DJ", "quarantine": "~/Q", "bandcampFan": "fan"}
    assert settings_set(monkeypatch, f, {**page, "state": "/elsewhere"}) == 0
    saved = json.loads(f.read_text())
    assert saved == {"rekordbox": "~/rb", **page}
    assert json.loads(capsys.readouterr().out) == saved


def test_settings_set_starts_a_missing_file_from_the_defaults(tmp_path, capsys, monkeypatch):
    f = tmp_path / "crate" / "settings.json"
    assert settings_set(monkeypatch, f, {"library": "~/DJ"}) == 0
    assert json.loads(f.read_text()) == {**settings.DEFAULTS, "library": "~/DJ"}
    assert settings_set(monkeypatch, f, ["nope"]) == 1
    assert "error" in json.loads(capsys.readouterr().out.splitlines()[-1])
