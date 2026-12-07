import json

from crate import compass
from crate.cli import main

FAMILIES = {
    "house": {"color": "Yellow", "symbol": "▲"},
    "techno": {"color": "Blue", "symbol": "●"},
    "electro": {"color": "Purple", "symbol": "■"},
    "trance": {"color": "Pink", "symbol": "◆"},
    "ambient": {"color": "Aqua", "symbol": "○"},
}
VOCAB = {
    "family": ["house", "techno", "electro", "trance", "ambient"],
    "style": ["deep", "dub", "minimal", "acid", "psy", "jungle"],
    "sound": ["vocal", "dark"],  # "dark" is the mood tag set's, energy lives in "use" (settings `tagSets`)
    "use": ["opener", "e1", "e4"],
}


def tracks(*groups):
    """(tags, count) pairs as Rekordbox tracks."""
    out, n = {}, 0
    for tags, count in groups:
        for _ in range(count):
            n += 1
            out[str(n)] = {"path": f"/m/{n}.aiff", "myTags": list(tags)}
    return out


DATA = tracks(
    (["house", "deep"], 20),
    (["house", "deep", "vocal"], 5),
    (["techno", "minimal"], 20),
    (["techno", "dub", "minimal"], 8),
    (["house", "dub"], 2),
    (["electro", "acid"], 10),
    (["trance", "psy"], 10),
    (["trance", "acid"], 3),
    (["techno", "acid"], 4),
    (["house", "techno"], 3),
    (["opener", "e4", "house"], 2),
)


def setup(tmp_path, data=DATA, vinyl=None):
    rb = tmp_path / "rekordbox.json"
    rb.write_text(json.dumps({"tracks": data, "tags": VOCAB}))
    if vinyl:
        (tmp_path / "vinyl.json").write_text(json.dumps({"items": {}, "notes": vinyl}))
    settings = tmp_path / "settings.json"
    settings.write_text(
        json.dumps(
            {
                "state": str(tmp_path / "state.json"),
                "rekordboxIndex": str(rb),
                "libraryIndex": str(tmp_path / "library.json"),
                "cache": str(tmp_path / "cache"),
                "families": FAMILIES,
            }
        )
    )
    return settings


def gap(a, b):
    d = abs(a - b) % 360
    return min(d, 360 - d)


def run(capsys, *argv):
    main([str(a) for a in argv])
    return json.loads(capsys.readouterr().out)


def test_every_tag_gets_an_angle_and_a_kind_but_not_the_glyph_layers(tmp_path, capsys):
    out = run(capsys, "compass", "--settings", setup(tmp_path))
    saved = json.loads((tmp_path / "compass.json").read_text())
    assert saved["version"] == 1 and saved["createdAt"]
    assert set(saved["angles"]) == {*VOCAB["family"], *VOCAB["style"], "vocal"}
    assert all(0 <= a < 360 for a in saved["angles"].values())
    assert saved["kind"] == {
        **{f: "family" for f in VOCAB["family"]},
        **{s: "style" for s in VOCAB["style"]},
        "vocal": "other",
    }
    assert out["angles"] == saved["angles"]


def test_tags_that_share_tracks_sit_next_to_each_other(tmp_path, capsys):
    a = run(capsys, "compass", "--settings", setup(tmp_path))["angles"]
    assert gap(a["deep"], a["house"]) < gap(a["deep"], a["techno"])
    assert gap(a["minimal"], a["techno"]) < gap(a["minimal"], a["house"])
    assert gap(a["psy"], a["trance"]) < gap(a["psy"], a["house"])


def test_vinyl_track_tags_count_too(tmp_path, capsys):
    data = tracks((["house", "techno"], 1), (["techno", "minimal"], 1))
    vinyl = {"9": {"tracks": {f"A{i}": {"tags": ["ambient", "dub"]} for i in range(10)}}}
    a = run(capsys, "compass", "--settings", setup(tmp_path, data, vinyl))["angles"]
    assert gap(a["dub"], a["ambient"]) < gap(a["dub"], a["house"])


def test_families_are_at_least_20_degrees_apart(tmp_path, capsys):
    # house and techno always together: the spectral angles put them on top of each other.
    data = tracks((["house", "techno", "minimal"], 30), (["trance", "psy"], 10), (["electro", "acid"], 10))
    a = run(capsys, "compass", "--settings", setup(tmp_path, data))["angles"]
    fams = sorted(a[f] for f in VOCAB["family"])
    gaps = [(fams[(i + 1) % len(fams)] - fams[i]) % 360 for i in range(len(fams))]
    assert min(gaps) >= 20 - 0.1, fams


def test_tags_without_data_are_interpolated_between_families(tmp_path, capsys):
    data = tracks((["house", "deep"], 10), (["techno", "minimal"], 10), (["house", "techno"], 2))
    a = run(capsys, "compass", "--settings", setup(tmp_path, data))["angles"]
    fams = sorted(a[f] for f in VOCAB["family"])
    gaps = [(fams[(i + 1) % len(fams)] - fams[i]) % 360 for i in range(len(fams))]
    assert min(gaps) >= 20 - 0.1
    for tag in ("jungle", "vocal", "acid"):  # no data: strictly between two neighbouring families
        assert all(gap(a[tag], f) > 1 for f in fams), (tag, a[tag], fams)
    assert len({a[t] for t in ("jungle", "vocal", "acid", "psy", "dub")}) == 5


def test_no_data_at_all_spreads_the_families_evenly(tmp_path, capsys):
    a = run(capsys, "compass", "--settings", setup(tmp_path, {}))["angles"]
    assert [a[f] for f in VOCAB["family"]] == [0, 72, 144, 216, 288]


def test_frozen_until_rebuild(tmp_path, capsys):
    settings = setup(tmp_path)
    first = run(capsys, "compass", "--settings", settings)
    setup(tmp_path, tracks((["house", "trance"], 40), (["techno", "electro", "deep"], 40)))
    again = run(capsys, "compass", "--settings", settings)
    assert again["angles"] == first["angles"] and again["createdAt"] == first["createdAt"]
    assert again["frozen"] is True
    rebuilt = run(capsys, "compass", "--settings", settings, "--rebuild")
    assert rebuilt["angles"] != first["angles"] and "frozen" not in rebuilt
    assert json.loads((tmp_path / "compass.json").read_text())["angles"] == rebuilt["angles"]


def test_same_data_gives_the_same_angles(tmp_path):
    vocab = [*VOCAB["family"], *VOCAB["style"]]
    lists = [t["myTags"] for t in DATA.values()]
    assert compass.place(vocab, VOCAB["family"], lists) == compass.place(vocab, VOCAB["family"], lists)
