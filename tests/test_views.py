import io
import json

from crate.cli import main


def run(capsys, monkeypatch, settings, body):
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(body)))
    code = main(["view", "--settings", str(settings)])
    return code, json.loads(capsys.readouterr().out)


def setup(tmp_path):
    crate = tmp_path / "crate"
    crate.mkdir()
    path = tmp_path / "settings.json"
    path.write_text(json.dumps({"state": str(crate / "state.json")}))
    return path, crate / "views.json"


VIEW = {"name": "Peak", "filters": {"tags": {"family": ["techno"]}}, "sort": {"key": "bpm", "dir": "desc"}}
VIEW |= {"exportToRekordbox": True, "trackIds": ["1", "2"], "updatedAt": "2026-12-07T10:00:00Z"}


def test_view_stores_and_replaces_a_view_next_to_the_state(tmp_path, capsys, monkeypatch):
    settings, path = setup(tmp_path)
    assert run(capsys, monkeypatch, settings, {"id": "peak", "view": VIEW}) == (0, {"ok": True})
    assert run(capsys, monkeypatch, settings, {"id": "warm", "view": {**VIEW, "name": "Warm"}}) == (0, {"ok": True})
    assert run(capsys, monkeypatch, settings, {"id": "peak", "view": {**VIEW, "trackIds": ["3"]}}) == (0, {"ok": True})
    data = json.loads(path.read_text())
    assert data == {"views": {"peak": {**VIEW, "trackIds": ["3"]}, "warm": {**VIEW, "name": "Warm"}}}


def test_view_null_deletes(tmp_path, capsys, monkeypatch):
    settings, path = setup(tmp_path)
    run(capsys, monkeypatch, settings, {"id": "peak", "view": VIEW})
    assert run(capsys, monkeypatch, settings, {"id": "peak", "view": None}) == (0, {"ok": True})
    assert json.loads(path.read_text()) == {"views": {}}


def test_view_rejects_a_bad_body(tmp_path, capsys, monkeypatch):
    settings, path = setup(tmp_path)
    for body in (
        [],
        {"view": VIEW},
        {"id": "", "view": VIEW},
        {"id": "x", "view": []},
        {"id": "x", "view": {"name": "x"}},
    ):
        code, out = run(capsys, monkeypatch, settings, body)
        assert code == 1 and "error" in out
    assert not path.exists()
