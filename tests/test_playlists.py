import json

import pytest

from crate import playlists as pl
from crate import settings
from crate.cli import main


def node(id, name, parent, kind="list", tracks=()):
    return {"id": id, "name": name, "parentId": parent, "kind": kind, "seq": 0, "trackIds": list(tracks)}


BASE = [
    node("f1", "02 Gigs", "root", "folder"),
    node("f2", "Vrijdag", "f1", "folder"),
    node("l1", "opener", "f2", tracks=["1", "2", "3"]),
    node("l2", "peak", "f2", tracks=["2", "2", "4"]),
    node("s1", "Smart", "root", "smart"),
    node("o1", "00 Inbox", "root", tracks=["1"]),
    node("of", "01 Genre", "root", "folder"),
]
TRACKS = {str(i): {"title": f"t{i}"} for i in range(1, 6)}
OWNED = {"o1", "of"}


def add(entries, *ops, base=BASE, tracks=TRACKS):
    return pl.append(base, tracks, OWNED, entries, list(ops))


def view(entries, base=BASE, tracks=TRACKS):
    return pl.view(base, tracks, OWNED, entries)


def nodes(v):
    return {n["id"]: n for n in v["nodes"]}


def kids(v, parent):
    return [n["name"] for n in sorted(v["nodes"], key=lambda n: n["seq"]) if n["parentId"] == parent]


# --- the virtual tree ----------------------------------------------------------------------------------------------


def test_view_without_ops_is_the_synced_tree_with_positions_and_locks():
    v = view([])
    assert v["pending"] == 0 and v["conflicts"] == []
    n = nodes(v)
    assert kids(v, "root") == ["02 Gigs", "Smart", "00 Inbox", "01 Genre"]
    assert n["l2"]["seq"] == 2 and n["l2"]["trackIds"] == ["2", "2", "4"]
    assert n["o1"]["locked"] and n["of"]["locked"] and not n["l1"]["locked"]
    assert not any(x["pending"] for x in v["nodes"])


def test_create_list_then_add_tracks_to_its_temp_id():
    e = add(
        [],
        pl_create("createFolder", "tmp:a", "Zaterdag", "f1", 1),
        pl_create("createList", "tmp:b", "warmup", "tmp:a", 0),
    )
    e = add(e, {"type": "addTracks", "listId": "tmp:b", "trackIds": ["5", "1"], "index": 0})
    v = view(e)
    n = nodes(v)
    assert kids(v, "f1") == ["Vrijdag", "Zaterdag"]
    assert n["tmp:b"] == {**n["tmp:b"], "kind": "list", "parentId": "tmp:a", "trackIds": ["5", "1"], "pending": True}
    assert v["pending"] == 3


def pl_create(type, temp, name, parent, index):
    return {"type": type, "tempId": temp, "name": name, "parentId": parent, "index": index}


def test_each_op_gets_a_label():
    e = add(
        [],
        {"type": "addTracks", "listId": "l1", "trackIds": ["4", "5", "5"], "index": 3},
        {"type": "rename", "id": "l2", "name": "piek"},
        {"type": "moveNode", "id": "l1", "parentId": "root", "index": 0},
        {"type": "removeTracks", "listId": "l2", "entries": [{"trackId": "4", "occurrence": 0}]},
        {"type": "deleteNode", "id": "f2"},
    )
    assert [x["label"] for x in e] == [
        "Added 3 tracks to 02 Gigs › Vrijdag › opener",
        'Renamed 02 Gigs › Vrijdag › peak to "piek"',
        "Moved 02 Gigs › Vrijdag › opener to the top level",
        "Removed 1 track from 02 Gigs › Vrijdag › piek",
        "Deleted 02 Gigs › Vrijdag",
    ]
    assert all(x["id"] and x["at"] for x in e)


# --- rebase --------------------------------------------------------------------------------------------------------


def changed(id, **over):
    return [{**n, **over} if n["id"] == id else n for n in BASE]


def test_add_tracks_follows_its_anchor_when_the_list_changed_in_rekordbox():
    e = add([], {"type": "addTracks", "listId": "l1", "trackIds": ["5"], "index": 2})  # after "2"
    base = changed("l1", trackIds=["4", "1", "2", "3"])
    assert nodes(view(e, base))["l1"]["trackIds"] == ["4", "1", "2", "5", "3"]


def test_add_tracks_falls_back_to_the_index_when_the_anchor_is_gone():
    e = add([], {"type": "addTracks", "listId": "l1", "trackIds": ["5"], "index": 2})
    base = changed("l1", trackIds=["3", "1"])
    assert nodes(view(e, base))["l1"]["trackIds"] == ["3", "1", "5"]


def test_node_moves_follow_the_sibling_anchor():
    e = add([], {"type": "moveNode", "id": "l1", "parentId": "root", "index": 1})  # after 02 Gigs
    base = [node("x", "new", "root"), *BASE]
    assert kids(view(e, base), "root") == ["new", "02 Gigs", "opener", "Smart", "00 Inbox", "01 Genre"]


def test_an_op_on_a_list_deleted_in_rekordbox_is_a_conflict_and_the_rest_still_applies():
    e = add(
        [],
        {"type": "addTracks", "listId": "l1", "trackIds": ["5"], "index": 0},
        {"type": "rename", "id": "l2", "name": "piek"},
    )
    base = [n for n in BASE if n["id"] != "l1"]
    v = view(e, base)
    assert v["pending"] == 2 and nodes(v)["l2"]["name"] == "piek"
    assert v["conflicts"] == [{"id": e[0]["id"], "label": e[0]["label"], "reason": "opener no longer exists"}]


def test_a_track_gone_from_rekordbox_is_a_conflict():
    e = add([], {"type": "addTracks", "listId": "l1", "trackIds": ["5"], "index": 0})
    v = view(e, tracks={k: t for k, t in TRACKS.items() if k != "5"})
    assert v["conflicts"][0]["reason"] == "a track is no longer in Rekordbox"
    assert nodes(v)["l1"]["conflict"] and nodes(v)["l1"]["trackIds"] == ["1", "2", "3"]


def test_remove_of_an_entry_no_longer_in_the_list_is_a_conflict():
    e = add([], {"type": "removeTracks", "listId": "l1", "entries": [{"trackId": "3", "occurrence": 0}]})
    v = view(e, changed("l1", trackIds=["1", "2"]))
    assert v["conflicts"][0]["reason"] == "a track is no longer in opener"


# --- duplicates in a list ------------------------------------------------------------------------------------------


def test_move_and_remove_pick_the_occurrence():
    e = add(
        [],
        {"type": "moveTracks", "listId": "l2", "entries": [{"trackId": "2", "occurrence": 1}], "toIndex": 3},
        {"type": "addTracks", "listId": "l2", "trackIds": ["5"], "index": 0},
        {"type": "removeTracks", "listId": "l2", "entries": [{"trackId": "2", "occurrence": 1}]},
    )
    # [2,2,4] -> [2,4,2] -> [5,2,4,2] -> [5,2,4]
    assert nodes(view(e))["l2"]["trackIds"] == ["5", "2", "4"]


def test_move_tracks_keeps_list_order_and_lands_after_the_anchor():
    e = add(
        [],
        {
            "type": "moveTracks",
            "listId": "l1",
            "entries": [{"trackId": "3", "occurrence": 0}, {"trackId": "1", "occurrence": 0}],
            "toIndex": 2,  # after "2"
        },
    )
    assert nodes(view(e))["l1"]["trackIds"] == ["2", "1", "3"]
    base = changed("l1", trackIds=["4", "1", "2", "3", "5"])
    assert nodes(view(e, base))["l1"]["trackIds"] == ["4", "2", "1", "3", "5"]


def test_set_order_freezes_a_sort_and_keeps_tracks_added_since_at_the_end():
    e = add([], {"type": "setOrder", "listId": "l2", "trackIds": ["4", "2", "2"]})
    assert nodes(view(e))["l2"]["trackIds"] == ["4", "2", "2"]
    base = changed("l2", trackIds=["2", "5", "4"])
    assert nodes(view(e, base))["l2"]["trackIds"] == ["4", "2", "5"]


def test_set_order_must_hold_the_lists_tracks():
    with pytest.raises(pl.Invalid, match="same tracks"):
        add([], {"type": "setOrder", "listId": "l2", "trackIds": ["4", "2"]})


# --- locked, smart and validation ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "op",
    [
        {"type": "addTracks", "listId": "o1", "trackIds": ["2"], "index": 0},
        {"type": "rename", "id": "o1", "name": "x"},
        {"type": "deleteNode", "id": "o1"},
        {"type": "moveNode", "id": "of", "parentId": "f1", "index": 0},
        {"type": "createList", "tempId": "tmp:x", "name": "x", "parentId": "of", "index": 0},
    ],
)
def test_ops_on_crates_own_playlists_are_refused_with_a_duplicate_hint(op):
    with pytest.raises(pl.Invalid, match="managed by Crate.*duplicate"):
        add([], op)


def test_duplicating_a_locked_list_gives_an_editable_copy():
    e = add([], {"type": "duplicate", "id": "o1", "tempId": "tmp:c", "parentId": "f1", "index": 0})
    e = add(e, {"type": "addTracks", "listId": "tmp:c", "trackIds": ["3"], "index": 1})
    c = nodes(view(e))["tmp:c"]
    assert c["name"] == "00 Inbox copy" and c["trackIds"] == ["1", "3"] and not c["locked"]
    assert e[0]["label"] == "Duplicated 00 Inbox into 02 Gigs"


def test_duplicating_a_folder_copies_its_subtree_with_derived_temp_ids():
    e = add([], {"type": "duplicate", "id": "f2", "tempId": "tmp:c", "parentId": "root", "index": 4})
    e = add(e, {"type": "rename", "id": "tmp:c/l2", "name": "peak 2"})
    v = view(e)
    n = nodes(v)
    assert kids(v, "root")[-1] == "Vrijdag copy" and kids(v, "tmp:c") == ["opener", "peak 2"]
    assert n["tmp:c/l1"]["trackIds"] == ["1", "2", "3"] and n["tmp:c/l1"]["parentId"] == "tmp:c"


def test_deleting_a_folder_that_holds_crates_playlists_is_refused():
    base = [*BASE, node("gx", "2026-12-12 Gig", "f1", "folder")]
    with pytest.raises(pl.Invalid, match="holds playlists managed by Crate"):
        pl.append(base, TRACKS, OWNED | {"gx"}, [], [{"type": "deleteNode", "id": "f1"}])


@pytest.mark.parametrize(
    "op",
    [
        {"type": "addTracks", "listId": "s1", "trackIds": ["2"], "index": 0},
        {"type": "duplicate", "id": "s1", "tempId": "tmp:x", "parentId": "root", "index": 0},
    ],
)
def test_smart_lists_are_read_only(op):
    with pytest.raises(pl.Invalid, match="smart list"):
        add([], op)


@pytest.mark.parametrize(
    ("op", "error"),
    [
        ({"type": "nope"}, "unknown op"),
        ("x", "unknown op"),
        ({"type": "rename", "id": "l1", "name": "  "}, "name"),
        ({"type": "rename", "id": "l1", "name": "x" * 129}, "name"),
        ({"type": "rename", "id": "zz", "name": "x"}, "unknown playlist: zz"),
        ({"type": "addTracks", "listId": "l1", "trackIds": ["99"], "index": 0}, "unknown track: 99"),
        ({"type": "addTracks", "listId": "l1", "trackIds": [], "index": 0}, "trackIds"),
        ({"type": "addTracks", "listId": "l1", "trackIds": ["1"], "index": 4}, "index"),
        ({"type": "addTracks", "listId": "f1", "trackIds": ["1"], "index": 0}, "not a list"),
        ({"type": "moveNode", "id": "f1", "parentId": "f2", "index": 0}, "into itself"),
        ({"type": "moveNode", "id": "l2", "parentId": "l1", "index": 0}, "not a folder"),
        ({"type": "moveNode", "id": "l2", "parentId": "f2", "index": 2}, "index"),
        ({"type": "createList", "tempId": "x", "name": "a", "parentId": "root", "index": 0}, "tempId"),
        ({"type": "createList", "tempId": "tmp:a", "name": "a", "parentId": "root", "index": True}, "index"),
        (
            {"type": "moveTracks", "listId": "l1", "entries": [{"trackId": "1", "occurrence": 1}], "toIndex": 0},
            "not in",
        ),
        ({"type": "removeTracks", "listId": "l1", "entries": [{"trackId": "1"}]}, "entries"),
    ],
)
def test_invalid_ops_are_refused(op, error):
    with pytest.raises(pl.Invalid, match=error):
        add([], op)


def test_a_temp_id_cannot_be_used_twice():
    op = pl_create("createList", "tmp:a", "a", "root", 0)
    with pytest.raises(pl.Invalid, match="tmp:a is already used"):
        add([], op, op)


def test_one_bad_op_rejects_the_whole_batch():
    with pytest.raises(pl.Invalid):
        add([], {"type": "rename", "id": "l1", "name": "a"}, {"type": "rename", "id": "zz", "name": "b"})


# --- deletions -----------------------------------------------------------------------------------------------------


def test_deleted_nodes_are_listed_until_written_and_dismissing_restores_them():
    e = add([], {"type": "deleteNode", "id": "f2"})
    v = view(e)
    assert "f2" not in nodes(v) and "l1" not in nodes(v)
    assert v["recentlyDeleted"] == [
        {"opId": e[0]["id"], "id": "f2", "name": "Vrijdag", "kind": "folder", "path": "02 Gigs › Vrijdag", "lists": 2}
    ]
    assert nodes(view(pl.dismiss(e, e[0]["id"])))["l1"]["trackIds"] == ["1", "2", "3"]


# --- the ops file through the CLI ----------------------------------------------------------------------------------


@pytest.fixture
def cfg(tmp_path):
    crate = tmp_path / "crate"
    crate.mkdir()
    (tmp_path / "pioneer").mkdir()
    data = {
        "state": str(crate / "state.json"),
        "libraryIndex": str(crate / "library.json"),
        "rekordbox": str(tmp_path / "pioneer"),
        "rekordboxIndex": str(crate / "rekordbox.json"),
        "rekordboxBackups": str(tmp_path / "backups"),
    }
    path = tmp_path / "settings.json"
    path.write_text(json.dumps(data))
    (crate / "rekordbox.json").write_text(json.dumps({"tracks": TRACKS, "playlists": BASE}))
    (crate / "rekordbox-owned.json").write_text(json.dumps({"ids": sorted(OWNED)}))
    return path


def run(capsys, monkeypatch, *argv, stdin=""):
    import io

    monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    code = main([*argv])
    return code, json.loads(capsys.readouterr().out)


def ops_file(cfg):
    return pl.path(settings.load(cfg))


def test_cli_appends_views_undoes_and_redoes(cfg, capsys, monkeypatch):
    s = ["--settings", str(cfg)]
    body = {"ops": [{"type": "rename", "id": "l1", "name": "a"}, {"type": "rename", "id": "l2", "name": "b"}]}
    code, out = run(capsys, monkeypatch, "playlist-ops", *s, stdin=json.dumps(body))
    assert code == 0 and out["ok"] and out["pending"] == 2 and len(out["ids"]) == 2
    code, out = run(capsys, monkeypatch, "playlist-undo", *s)
    assert (out["ok"], out["undone"], out["pending"]) == (True, ['Renamed 02 Gigs › Vrijdag › peak to "b"'], 1)
    code, v = run(capsys, monkeypatch, "playlists-view", *s)
    assert nodes(v)["l2"]["name"] == "peak" and v["pending"] == 1 and v["tracks"]["1"] == {"title": "t1"}
    code, out = run(capsys, monkeypatch, "playlist-redo", *s)
    assert out["ok"] and out["pending"] == 2
    code, out = run(capsys, monkeypatch, "playlist-changes", *s)
    assert [c["label"] for c in out["changes"]] == [
        'Renamed 02 Gigs › Vrijdag › opener to "a"',
        'Renamed 02 Gigs › Vrijdag › peak to "b"',
    ]
    code, out = run(capsys, monkeypatch, "playlist-redo", *s)
    assert code == 1 and out == {"error": "Nothing to redo"}


def test_a_new_op_clears_the_redo_stack(cfg, capsys, monkeypatch):
    s = ["--settings", str(cfg)]
    run(
        capsys,
        monkeypatch,
        "playlist-ops",
        *s,
        stdin=json.dumps({"ops": [{"type": "rename", "id": "l1", "name": "a"}]}),
    )
    run(capsys, monkeypatch, "playlist-undo", *s)
    run(
        capsys,
        monkeypatch,
        "playlist-ops",
        *s,
        stdin=json.dumps({"ops": [{"type": "rename", "id": "l2", "name": "b"}]}),
    )
    assert json.loads(ops_file(cfg).read_text())["undone"] == []


def test_cli_dismiss_and_errors(cfg, capsys, monkeypatch):
    s = ["--settings", str(cfg)]
    _, out = run(
        capsys, monkeypatch, "playlist-ops", *s, stdin=json.dumps({"ops": [{"type": "deleteNode", "id": "l1"}]})
    )
    code, out = run(capsys, monkeypatch, "playlist-ops", *s, stdin=json.dumps({"dismiss": out["ids"][0]}))
    assert code == 0 and out["ok"] and out["pending"] == 0
    code, out = run(capsys, monkeypatch, "playlist-ops", *s, stdin=json.dumps({"dismiss": "nope"}))
    assert code == 1 and out == {"error": "Unknown change: nope"}
    code, out = run(capsys, monkeypatch, "playlist-ops", *s, stdin="[]")
    assert code == 1 and "ops" in out["error"]
    code, out = run(capsys, monkeypatch, "playlist-undo", *s)
    assert code == 1 and out == {"error": "Nothing to undo"}


def test_view_needs_a_sync_first(cfg, capsys, monkeypatch):
    settings.load(cfg)["rekordboxIndex"].unlink()
    code, out = run(capsys, monkeypatch, "playlists-view", "--settings", str(cfg))
    assert code == 1 and out == {"error": "Sync Rekordbox first"}


def test_edits_answer_with_the_new_view_and_changes_and_undo_takes_a_count(cfg, capsys, monkeypatch):
    s = ["--settings", str(cfg)]
    body = {"ops": [{"type": "rename", "id": "l1", "name": "a"}, {"type": "rename", "id": "l2", "name": "b"}]}
    code, out = run(capsys, monkeypatch, "playlist-ops", *s, stdin=json.dumps(body))
    assert nodes(out["view"])["l2"]["name"] == "b" and len(out["changes"]) == 2
    code, out = run(capsys, monkeypatch, "playlist-undo", *s, "--count", "2")
    assert code == 0 and out["pending"] == 0 and len(out["undone"]) == 2 and out["changes"] == []
    assert nodes(out["view"])["l1"]["name"] == "opener"
    code, out = run(capsys, monkeypatch, "playlist-redo", *s, "--count", "2")
    assert out["pending"] == 2 and nodes(out["view"])["l2"]["name"] == "b"
    code, out = run(capsys, monkeypatch, "playlist-redo", *s, "--count", "1")
    assert code == 1 and out == {"error": "Nothing to redo"}
