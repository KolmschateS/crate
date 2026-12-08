import io
import json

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
