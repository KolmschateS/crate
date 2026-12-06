"""crate token and crate lookup against a fake Discogs API (no live calls)."""

import io
import itertools
import json
import urllib.error
from urllib.parse import parse_qs, urlparse

import pytest

from crate.cli import main

TOKEN = "s3cret-token-value"
RELEASE = {
    "id": 123,
    "title": "The EP",
    "year": 2001,
    "artists": [{"name": "Some Artist (3)", "join": ""}],
    "labels": [{"name": "Label (2)", "catno": "LB001"}],
    "styles": ["Tech House", "Deep House", "Minimal", "Techno"],
    "genres": ["Electronic"],
    "tracklist": [{"position": "A1", "title": "Deep Tune"}, {"position": "B1", "title": "Other Tune"}],
}


@pytest.fixture
def cfg(tmp_path):
    s = {k: str(tmp_path / k) for k in ("library", "quarantine", "cache")}
    s.update(sources=[str(tmp_path / "src")], state=str(tmp_path / "state.json"), libraryIndex=str(tmp_path / "i.json"))
    (tmp_path / "settings.json").write_text(json.dumps(s))
    return {"file": tmp_path / "settings.json", "state": tmp_path / "state.json", "token": tmp_path / "discogs-token"}


@pytest.fixture
def api(monkeypatch):
    """Fake Discogs: routes[path] is a dict body, or a list of bodies/exceptions served in turn."""
    fake = {"routes": {}, "requests": [], "clock": [0.0], "sleeps": []}

    def urlopen(req, timeout=None):
        u = urlparse(req.full_url)
        fake["requests"].append((fake["clock"][0], u.path, parse_qs(u.query), dict(req.header_items())))
        r = fake["routes"].get(u.path, {"results": []})
        if isinstance(r, list):
            r = r.pop(0)
        if isinstance(r, Exception):
            raise r
        return io.BytesIO(json.dumps(r).encode())

    def sleep(s):
        fake["sleeps"].append(s)
        fake["clock"][0] += s

    monkeypatch.setattr("crate.discogs.urlopen", urlopen)
    monkeypatch.setattr("crate.discogs.sleep", sleep)
    monkeypatch.setattr("crate.discogs.monotonic", lambda: fake["clock"][0])
    return fake


def run(capsys, monkeypatch, cfg, *argv, stdin=None):
    if stdin is not None:
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    rc = main([argv[0], "--settings", str(cfg["file"]), *argv[1:]])
    out, err = capsys.readouterr()
    return rc, json.loads(out), err


def track(tid, title, artist="Some Artist", folder="/dl/src/rel", **extra):
    return {"id": tid, "path": f"{folder}/{tid}.flac", "source": "/dl/src", "artist": artist, "title": title,
            "status": "proposed", "verdict": "ok", "proposal": {"dest": "x"}, "sources": [], **extra}  # fmt: skip


def write_state(cfg, *tracks):
    cfg["state"].write_text(json.dumps({"tracks": {t["id"]: t for t in tracks}}))


def test_token_set_status_clear_with_600_perms_and_never_printed(capsys, monkeypatch, cfg):
    assert run(capsys, monkeypatch, cfg, "token", "--status")[1] == {"set": False}

    rc, out, err = run(capsys, monkeypatch, cfg, "token", "--set", stdin=TOKEN + "\n")

    assert rc == 0 and TOKEN not in json.dumps(out) + err
    assert cfg["token"].read_text() == TOKEN
    assert cfg["token"].stat().st_mode & 0o777 == 0o600
    assert run(capsys, monkeypatch, cfg, "token", "--status")[1] == {"set": True}
    run(capsys, monkeypatch, cfg, "token", "--clear")
    assert not cfg["token"].exists()
    assert run(capsys, monkeypatch, cfg, "token", "--status")[1] == {"set": False}


def test_lookup_without_token_errors(capsys, monkeypatch, cfg, api):
    write_state(cfg, track("t1", "Deep Tune"))
    assert run(capsys, monkeypatch, cfg, "lookup")[:2] == (1, {"error": "no Discogs token"})
    assert api["requests"] == []


def test_lookup_matches_tracklist_groups_release_and_suggests_genres(capsys, monkeypatch, cfg, api):
    cfg["token"].write_text(TOKEN)
    api["routes"] = {"/database/search": {"results": [{"id": 123}]}, "/releases/123": RELEASE}
    write_state(
        cfg,
        track("t1", "Deep Tune (Original Mix)"),
        track("t2", "Other Tune", artist="some artist"),
        track("t3", "Broken", verdict="broken"),
        track("t4", "Done", discogs={"match": False}),
        track("t5", "Old", status="applied"),
    )

    rc, out, err = run(capsys, monkeypatch, cfg, "lookup")

    assert (rc, out) == (0, {"looked": 2, "matched": 2, "possible": 0, "unmatched": 0})
    assert [p for _, p, _, _ in api["requests"]] == ["/database/search", "/releases/123"]  # t2 from the same release
    _, _, query, headers = api["requests"][0]
    assert (query["artist"], query["track"], query["type"]) == (["Some Artist"], ["Deep Tune"], ["release"])
    assert headers["Authorization"] == f"Discogs token={TOKEN}"
    assert headers["User-agent"] == "Crate/1.0 +local"
    tracks = json.loads(cfg["state"].read_text())["tracks"]
    t1 = tracks["t1"]
    assert t1["discogs"] == {
        "match": True,
        "releaseId": 123,
        "url": "https://www.discogs.com/release/123",
        "title": "The EP",
        "label": "Label",
        "catno": "LB001",
        "year": 2001,
        "styles": ["Tech House", "Deep House", "Minimal", "Techno"],
        "genres": ["Electronic"],
        "matchedTrack": "Deep Tune",
    }
    assert t1["genreSuggestions"] == ["Tech House", "Deep House", "Minimal"]
    assert t1["sources"] == [{"label": "Discogs", "url": "https://www.discogs.com/release/123"}]
    assert t1["proposal"] == {"dest": "x", "label": "Label", "year": 2001}
    assert t1["confidence"] == "high"
    assert (t1["artist"], t1["title"], t1["corrected"]) == ("Some Artist", "Deep Tune", True)
    assert (tracks["t2"]["artist"], tracks["t2"]["discogs"]["matchedTrack"]) == ("Some Artist", "Other Tune")
    assert not any("chosenGenre" in t for t in tracks.values())
    assert "discogs" not in tracks["t3"] and "discogs" not in tracks["t5"]
    assert [json.loads(line)["done"] for line in err.splitlines()] == [1, 2]
    assert TOKEN not in err + cfg["state"].read_text()


def test_lookup_release_without_track_is_possible_and_leaves_proposal(capsys, monkeypatch, cfg, api):
    cfg["token"].write_text(TOKEN)
    api["routes"] = {"/database/search": {"results": [{"id": 123}]}, "/releases/123": RELEASE}
    write_state(cfg, track("t1", "Unknown Song", artist="Somebody"))

    rc, out, _ = run(capsys, monkeypatch, cfg, "lookup")

    assert (rc, out) == (0, {"looked": 1, "matched": 0, "possible": 1, "unmatched": 0})
    t1 = json.loads(cfg["state"].read_text())["tracks"]["t1"]
    assert t1["discogs"]["match"] == "possible"
    assert (t1["discogs"]["releaseId"], t1["discogs"]["matchedTrack"]) == (123, None)
    assert t1["proposal"] == {"dest": "x"} and t1["sources"] == []
    assert not {"confidence", "genreSuggestions", "corrected"} & t1.keys()
    assert (t1["artist"], t1["title"]) == ("Somebody", "Unknown Song")


def test_lookup_prefers_earliest_non_various_release_and_stops_early(capsys, monkeypatch, cfg, api):
    cfg["token"].write_text(TOKEN)
    comp = {**RELEASE, "id": 1, "year": 2010, "title": "Comp", "artists": [{"name": "Various"}]}
    original = {**RELEASE, "id": 2, "year": 1999, "title": "Original"}
    hits = [{"id": 1, "year": "2010"}, {"id": 2, "year": "1999"}, {"id": 3, "year": "2005"}]
    api["routes"] = {"/database/search": {"results": hits}, "/releases/1": comp, "/releases/2": original}
    write_state(cfg, track("t1", "Deep Tune"))

    run(capsys, monkeypatch, cfg, "lookup")

    assert [p for _, p, _, _ in api["requests"]] == ["/database/search", "/releases/1", "/releases/2"]
    t1 = json.loads(cfg["state"].read_text())["tracks"]["t1"]
    assert (t1["discogs"]["releaseId"], t1["proposal"]["year"]) == (2, 1999)


def test_lookup_search_without_results_returns_clean_error(capsys, monkeypatch, cfg, api):
    cfg["token"].write_text(TOKEN)
    api["routes"] = {"/database/search": {"message": "odd"}}
    write_state(cfg, track("t1", "Deep Tune"))

    rc, out, _ = run(capsys, monkeypatch, cfg, "lookup")

    assert rc == 1 and out["error"]
    assert "discogs" not in json.loads(cfg["state"].read_text())["tracks"]["t1"]


def test_lookup_unmatched_falls_back_to_q_and_writes_no_match(capsys, monkeypatch, cfg, api):
    cfg["token"].write_text(TOKEN)
    write_state(cfg, track("t1", "Nothing", folder="/dl/src"), track("t2", "Nada", folder="/dl/src"))

    rc, out, _ = run(capsys, monkeypatch, cfg, "lookup", "--limit", "1")

    assert (rc, out) == (0, {"looked": 1, "matched": 0, "possible": 0, "unmatched": 1})
    assert [q.get("q") for _, _, q, _ in api["requests"]] == [None, ["Some Artist Nothing"]]
    tracks = json.loads(cfg["state"].read_text())["tracks"]
    assert tracks["t1"]["discogs"] == {"match": False} and "discogs" not in tracks["t2"]
    assert "genreSuggestions" not in tracks["t1"]


def test_lookup_keeps_60_per_minute_and_honours_429_retry_after(capsys, monkeypatch, cfg, api):
    cfg["token"].write_text(TOKEN)
    busy = urllib.error.HTTPError("u", 429, "Too Many Requests", {"Retry-After": "7"}, None)
    api["routes"] = {"/database/search": [busy, {"results": [{"id": 123}]}], "/releases/123": RELEASE}
    write_state(cfg, track("t1", "Deep Tune"))

    run(capsys, monkeypatch, cfg, "lookup")

    times = [t for t, _, _, _ in api["requests"]]
    assert len(times) == 3 and 7 in api["sleeps"]
    assert all(b - a >= 1.0 for a, b in itertools.pairwise(times)), times
    assert json.loads(cfg["state"].read_text())["tracks"]["t1"]["discogs"]["match"] is True
