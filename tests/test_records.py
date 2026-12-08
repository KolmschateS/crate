"""crate discogs-wants / discogs-collection / discogs-release and local likes and notes, against a fake Discogs."""

import io
import json
import urllib.error

import pytest

from crate.cli import main

TOKEN = "s3cret-token-value"


def basic(rid, title, artist="Some Artist (2)", **extra):
    return {
        "id": rid,
        "title": title,
        "year": 2001,
        "artists": [{"name": artist, "anv": "", "join": ""}],
        "labels": [{"name": "Label (3)", "catno": f"LB{rid}"}],
        "formats": [{"name": "Vinyl", "qty": "1", "descriptions": ['12"', "33 ⅓ RPM"]}],
        "thumb": f"https://i.discogs.com/{rid}.jpg",
        "styles": ["Deep House"],
        **extra,
    }


def page(key, n, pages, *items):
    return {"pagination": {"page": n, "pages": pages}, key: items}


@pytest.fixture
def home(tmp_path):
    crate = tmp_path / "crate"
    crate.mkdir()
    s = {k: str(tmp_path / k) for k in ("library", "quarantine", "cache")}
    s.update(sources=[], state=str(crate / "state.json"), libraryIndex=str(crate / "library.json"))
    (crate / "settings.json").write_text(json.dumps(s))
    (crate / "discogs-token").write_text(TOKEN)
    return crate


def run(capsys, monkeypatch, home, *argv, stdin=None):
    if stdin is not None:
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    rc = main([argv[0], "--settings", str(home / "settings.json"), *argv[1:]])
    out, err = capsys.readouterr()
    return rc, json.loads(out), err


def read(home, name):
    return json.loads((home / name).read_text())


def test_wants_fetches_all_pages_and_keeps_likes(capsys, monkeypatch, home, api):
    (home / "wantlist.json").write_text(json.dumps({"items": {"9": {"title": "Gone"}}, "likes": {"1": True}}))
    api["routes"] = {
        "/oauth/identity": {"username": "dj"},
        "/users/dj/wants": [
            page("wants", 1, 2, {"id": 1, "date_added": "2024-03-01T10:00:00-08:00", "basic_information": basic(1, "First EP", year=0)}),
            page("wants", 2, 2, {"id": 2, "basic_information": basic(2, "Second EP")}),
        ],
    }

    rc, out, err = run(capsys, monkeypatch, home, "discogs-wants")

    assert (rc, out) == (0, {"ok": True, "username": "dj", "items": 2})
    assert TOKEN not in json.dumps(out) + err
    assert [(p, q.get("page"), q.get("per_page")) for _, p, q, _ in api["requests"]] == [
        ("/oauth/identity", None, None),
        ("/users/dj/wants", ["1"], ["100"]),
        ("/users/dj/wants", ["2"], ["100"]),
    ]
    data = read(home, "wantlist.json")
    assert data["username"] == "dj" and data["updatedAt"]
    assert data["likes"] == {"1": True}
    assert data["items"] == {
        "1": {
            "artist": "Some Artist",
            "title": "First EP",
            "label": "Label",
            "catno": "LB1",
            "year": None,
            "formats": ['Vinyl, 12", 33 ⅓ RPM'],
            "styles": ["Deep House"],
            "thumb": "https://i.discogs.com/1.jpg",
            "uri": "https://www.discogs.com/release/1",
            "added": "2024-03-01T10:00:00-08:00",
        },
        "2": {**data["items"]["2"], "title": "Second EP", "year": 2001, "added": None},
    }
    assert '"done": 2' in err  # one progress line per page


def test_wants_without_token_errors(capsys, monkeypatch, home, api):
    (home / "discogs-token").unlink()
    assert run(capsys, monkeypatch, home, "discogs-wants")[:2] == (1, {"error": "no Discogs token"})
    assert api["requests"] == []


def test_wants_http_error_keeps_the_file(capsys, monkeypatch, home, api):
    (home / "wantlist.json").write_text(json.dumps({"items": {"1": {"title": "Kept"}}}))
    api["routes"] = {"/oauth/identity": urllib.error.HTTPError("u", 401, "no", {}, None)}
    assert run(capsys, monkeypatch, home, "discogs-wants")[:2] == (1, {"error": "Discogs HTTP 401"})
    assert read(home, "wantlist.json")["items"] == {"1": {"title": "Kept"}}


FIELDS = {
    "fields": [
        {"id": 1, "name": "Media Condition", "type": "dropdown"},
        {"id": 2, "name": "Sleeve Condition", "type": "dropdown"},
        {"id": 3, "name": "Notes", "type": "textarea"},
    ]
}


def test_collection_keeps_folder_names_and_notes(capsys, monkeypatch, home, api):
    note = {"rpm": {"A": 33}, "tracks": {"A1": {"bpm": "124"}}, "note": "x"}
    (home / "vinyl.json").write_text(json.dumps({"items": {"9": {"title": "Sold"}}, "notes": {"9": note}}))
    api["routes"] = {
        "/oauth/identity": {"username": "dj"},
        "/users/dj/collection/fields": FIELDS,
        "/users/dj/collection/folders": {
            "folders": [{"id": 0, "name": "All"}, {"id": 1, "name": "Uncategorized"}, {"id": 5, "name": "Booth"}]
        },
        "/users/dj/collection/folders/0/releases": page(
            "releases",
            1,
            1,
            {"id": 1, "folder_id": 5, "basic_information": basic(1, "First EP")},
            {"id": 2, "folder_id": 1, "basic_information": basic(2, "Second EP")},
        ),
    }

    rc, out, _ = run(capsys, monkeypatch, home, "discogs-collection")

    assert (rc, out) == (0, {"ok": True, "username": "dj", "items": 2, "conditions": 0})
    data = read(home, "vinyl.json")
    assert data["notes"] == {"9": note}
    assert set(data["items"]) == {"1", "2"}
    assert data["items"]["1"]["folder"] == "Booth"
    assert data["items"]["2"]["folder"] == "Uncategorized"
    assert data["items"]["1"]["styles"] == ["Deep House"]
    assert "condition" not in data["items"]["1"] and "discogsNotes" not in data["items"]["1"]


def test_collection_maps_condition_and_notes_fields(capsys, monkeypatch, home, api):
    notes = [
        {"field_id": 1, "value": "Very Good Plus (VG+)"},
        {"field_id": 2, "value": "Generic"},
        {"field_id": 3, "value": "slight warp"},
    ]
    api["routes"] = {
        "/oauth/identity": {"username": "dj"},
        "/users/dj/collection/fields": FIELDS,
        "/users/dj/collection/folders": {"folders": []},
        "/users/dj/collection/folders/0/releases": page(
            "releases",
            1,
            1,
            {"id": 1, "notes": notes, "basic_information": basic(1, "First EP")},
            {"id": 2, "notes": [{"field_id": 1, "value": "Mint (M)"}], "basic_information": basic(2, "Second EP")},
        ),
    }

    rc, out, _ = run(capsys, monkeypatch, home, "discogs-collection")

    assert rc == 0, out
    items = read(home, "vinyl.json")["items"]
    assert items["1"]["condition"] == {"media": "Very Good Plus (VG+)", "sleeve": "Generic"}
    assert items["1"]["discogsNotes"] == "slight warp"
    assert items["2"]["condition"] == {"media": "Mint (M)", "sleeve": None}
    assert "discogsNotes" not in items["2"]
    assert out["conditions"] == 2


def test_collection_sync_migrates_old_notes_with_a_cached_tracklist(capsys, monkeypatch, home, api):
    (home / "vinyl.json").write_text(json.dumps({"notes": {"1": {"family": "techno", "note": "x"}}}))
    (home / "releases.json").write_text(json.dumps({"1": {"tracks": [{"position": "A1"}, {"position": "A2"}]}}))
    api["routes"] = {
        "/oauth/identity": {"username": "dj"},
        "/users/dj/collection/fields": FIELDS,
        "/users/dj/collection/folders": {"folders": []},
        "/users/dj/collection/folders/0/releases": page("releases", 1, 1),
    }
    assert run(capsys, monkeypatch, home, "discogs-collection")[0] == 0
    assert read(home, "vinyl.json")["notes"]["1"] == {
        "note": "x",
        "tracks": {"A1": {"tags": ["techno"]}, "A2": {"tags": ["techno"]}},
    }


def test_old_record_family_and_styles_move_onto_every_track_once(capsys, monkeypatch, home, api):
    old = {"family": "house", "styles": ["deep", "acid"], "tracks": {"A1": {"bpm": "124", "tags": ["acid"]}}}
    notes = {"7": old, "8": {"styles": ["dub"]}, "9": {"styles": []}}
    (home / "vinyl.json").write_text(json.dumps({"items": {}, "notes": notes}))
    (home / "releases.json").write_text(json.dumps({"9": {"tracks": [{"position": "A1"}]}}))
    api["routes"] = {"/releases/7": RELEASE}

    assert run(capsys, monkeypatch, home, "discogs-release", "7")[0] == 0

    notes = read(home, "vinyl.json")["notes"]
    assert notes["7"] == {
        "tracks": {"A1": {"bpm": "124", "tags": ["acid", "house", "deep"]}, "B1": {"tags": ["house", "deep", "acid"]}}
    }
    assert notes["8"] == {"styles": ["dub"]}  # tracklist unknown yet: kept until it is fetched
    assert notes["9"] == {}


RELEASE = {
    "id": 7,
    "title": "The EP",
    "thumb": "https://i.discogs.com/7.jpg",
    "artists": [{"name": "Main (2)", "join": ""}],
    "styles": ["Techno"],
    "tracklist": [
        {"position": "", "title": "Side A", "type_": "heading"},
        {"position": "A1", "title": "Tune", "type_": "track"},
        {
            "position": "B1",
            "title": "Tune (Bob Remix)",
            "type_": "track",
            "artists": [{"name": "Guest", "join": ""}],
            "extraartists": [{"name": "Bob (4)", "role": "Remix"}, {"name": "Eve", "role": "Producer"}],
        },
    ],
}


def test_release_caches_and_prints_the_tracklist(capsys, monkeypatch, home, api):
    api["routes"] = {"/releases/7": RELEASE}

    rc, out, _ = run(capsys, monkeypatch, home, "discogs-release", "7")

    assert rc == 0
    assert out == {
        "id": 7,
        "title": "The EP",
        "artist": "Main",
        "styles": ["Techno"],
        "thumb": "https://i.discogs.com/7.jpg",
        "tracks": [
            {"position": "A1", "title": "Tune", "artist": "Main", "remix": None},
            {"position": "B1", "title": "Tune (Bob Remix)", "artist": "Guest", "remix": "Bob"},
        ],
    }
    assert read(home, "releases.json") == {"7": out}


def test_release_404_errors(capsys, monkeypatch, home, api):
    api["routes"] = {"/releases/7": urllib.error.HTTPError("u", 404, "gone", {}, None)}
    assert run(capsys, monkeypatch, home, "discogs-release", "7")[:2] == (1, {"error": "Discogs HTTP 404"})


def test_like_toggles_locally(capsys, monkeypatch, home, api):
    (home / "wantlist.json").write_text(json.dumps({"items": {"1": {}}}))
    assert run(capsys, monkeypatch, home, "wantlist-like", stdin='{"id": "1", "liked": true}')[:2] == (0, {"ok": True})
    assert read(home, "wantlist.json")["likes"] == {"1": True}
    run(capsys, monkeypatch, home, "wantlist-like", stdin='{"id": "1", "liked": false}')
    assert read(home, "wantlist.json") == {"items": {"1": {}}, "likes": {}}
    assert api["requests"] == []  # never written to Discogs


def test_note_replaces_one_release_note(capsys, monkeypatch, home):
    (home / "vinyl.json").write_text(json.dumps({"items": {}, "notes": {"2": {"note": "keep"}}}))
    body = {"id": "1", "note": {"family": "techno", "note": "loud"}}
    assert run(capsys, monkeypatch, home, "vinyl-note", stdin=json.dumps(body))[:2] == (0, {"ok": True})
    assert read(home, "vinyl.json")["notes"] == {"2": {"note": "keep"}, "1": {"family": "techno", "note": "loud"}}


@pytest.mark.parametrize("cmd", ["wantlist-like", "vinyl-note"])
def test_like_and_note_reject_bad_bodies(capsys, monkeypatch, home, cmd):
    for bad in ("nope", "[]", '{"id": 1}', '{"id": "1", "liked": "yes", "note": 3}'):
        assert run(capsys, monkeypatch, home, cmd, stdin=bad)[0] == 1


def test_migrate_keeps_family_and_styles_while_the_cached_tracklist_is_empty():
    from crate.records import migrate

    notes = {"5": {"family": "techno", "styles": ["dub"]}}
    migrate(notes, {"5": {"tracks": []}})
    assert notes["5"] == {"family": "techno", "styles": ["dub"]}
