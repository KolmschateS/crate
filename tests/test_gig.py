import io
import json
from itertools import pairwise

import numpy as np
import pytest

from crate import gig, settings
from crate.audio import camelot, compatible
from crate.cli import main

VOCAB = {"family": ["house", "techno"], "style": ["deep", "dub", "hypnotic", "peak"], "sound": ["vocal"], "use": []}


def home(tmp_path, tracks, sets=None, playlists=None, vectors=None, styles=None, **extra):
    """A crate home: tracks [{id, bpm, key, dur, tags (default ["house"])}] in library.json and rekordbox.json,
    optional sets.json, Rekordbox playlists, sound vectors {id: [..]} and Discogs styles {id: [[style, p]]}; `extra`
    goes into settings.json. Returns the loaded settings."""
    crate = tmp_path / "crate"
    crate.mkdir()
    lib, rb = {}, {}
    for t in tracks:
        p = f"/m/{t['id']}.aiff"
        lib[t["id"]] = {"id": t["id"], "path": p, "artist": "A", "title": t["id"], "bpm": "", "key": "",
                        "duration": t.get("dur", 300)}  # fmt: skip
        rb[f"r{t['id']}"] = {"path": p, "myTags": t.get("tags", ["house"]), "bpm": t.get("bpm"), "key": t.get("key")}
    (crate / "library.json").write_text(json.dumps({"tracks": lib}))
    (crate / "rekordbox.json").write_text(json.dumps({"tracks": rb, "tags": VOCAB, "playlists": playlists or []}))
    if sets:
        (crate / "sets.json").write_text(json.dumps({"sets": sets}))
    if vectors:
        d = crate / "audio" / "effnet"
        d.mkdir(parents=True)
        ids = list(vectors)
        v = np.array([vectors[i] for i in ids], np.float32)
        np.save(d / "vectors.npy", v / np.linalg.norm(v, axis=1, keepdims=True))
        (d / "index.json").write_text(json.dumps({i: {"row": n} for n, i in enumerate(ids)}))
    if styles:
        d = crate / "audio" / "effnet"
        d.mkdir(parents=True, exist_ok=True)
        (d / "styles.json").write_text(json.dumps(styles))
    s = {"sources": [], "library": str(tmp_path / "lib"), "quarantine": str(tmp_path / "q"),
         "state": str(crate / "state.json"), "libraryIndex": str(crate / "library.json"),
         "cache": str(crate / "cache"), "rekordboxIndex": str(crate / "rekordbox.json"), **extra}  # fmt: skip
    (tmp_path / "settings.json").write_text(json.dumps(s))
    return settings.load(tmp_path / "settings.json")


def con(**over):
    return {
        "name": "Test",
        "durationMin": 30,
        "bpm": {"start": 124, "end": 124},
        "energy": {"curve": []},
        "families": {},
        "styles": {"include": [], "avoid": []},
        "sections": {"opener": 3, "start": 6, "middle": 12, "end": 6, "close": 3},
        **over,
    }


def built(cfg, c, **body):
    out = gig.build(cfg, {"constraints": c, **body})
    assert out.get("ok"), out
    saved = json.loads((cfg["state"].parent / "sets.json").read_text())["sets"][out["id"]]
    return out, saved


def bpm_of(cfg, tid):
    return json.loads(cfg["rekordboxIndex"].read_text())["tracks"][f"r{tid}"]["bpm"]


# --- constraints ---------------------------------------------------------------------------------------------------


def test_validate_clamps_and_drops_unknown_tags():
    c, err = gig.validate(
        {
            "name": " Opening ",
            "date": "2026-13-40",
            "durationMin": 360,
            "bpm": {"start": 122, "end": 128, "curve": [[1.5, 128], [0, 122], "x", [0.5, 300]]},
            "energy": {"curve": [[0, 0], [1, 9]]},
            "families": {"house": 2, "disco": 1},
            "styles": {"include": ["deep", "nope"], "avoid": ["peak"]},
            "mood": "sad",
            "avoidVocals": True,
            "sections": {"opener": 10, "start": 10, "middle": 20, "end": 10, "close": 0},
            "reference": "Spatkauf",
        },
        {"house", "techno", "deep", "peak", "dark"},
    )
    assert err is None
    assert c["name"] == "Opening" and "date" not in c and c["durationMin"] == 360
    assert c["bpm"] == {"start": 122, "end": 128, "curve": [[0, 122], [0.5, 200], [1, 128]]}
    assert c["energy"] == {"curve": [[0, 1], [1, 5]]}
    assert c["families"] == {"house": 1}
    assert c["styles"] == {"include": ["deep"], "avoid": ["peak"]}
    assert "mood" not in c and c["avoidVocals"] is True and c["reference"] == "Spatkauf"
    assert sum(c["sections"].values()) == 360 and c["sections"]["middle"] == 144


def test_validate_fills_default_sections_and_rejects_missing_essentials():
    c, err = gig.validate({"durationMin": 60, "bpm": {"start": 122, "end": 128}}, set())
    assert err is None and sum(c["sections"].values()) == 60 and list(c["sections"]) == list(gig.SECTIONS)
    assert c["name"] == "Gig" and c["energy"] == {"curve": []} and c["styles"] == {"include": [], "avoid": []}
    assert gig.validate([], set())[1]
    assert gig.validate({"bpm": {"start": 1, "end": 2}}, set())[1] == "durationMin must be a number"
    assert gig.validate({"durationMin": 60}, set())[1] == "bpm must have a start and end"


def test_gig_check_cli_prints_constraints_or_error(tmp_path, capsys, monkeypatch):
    home(tmp_path, [{"id": "a", "bpm": 124, "tags": ["deep"]}])
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps({"durationMin": 60, "bpm": {"start": 122, "end": 128},
                                                                "styles": {"include": ["deep", "e3", "zz"]}})))  # fmt: skip
    assert main(["gig-check", "--settings", str(tmp_path / "settings.json")]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["constraints"]["styles"]["include"] == ["deep", "e3"]
    assert out["given"] == ["durationMin", "bpm", "styles"]
    monkeypatch.setattr("sys.stdin", io.StringIO("{}"))
    assert main(["gig-check", "--settings", str(tmp_path / "settings.json")]) == 1
    assert json.loads(capsys.readouterr().out) == {"error": "durationMin must be a number"}


def test_context_sends_only_tag_names_bpm_range_and_gig_names(tmp_path):
    sets = {"s1": {"name": "Spatkauf", "date": "2026-10-03", "tracks": [{"id": "a", "section": "opener"}]}}
    playlists = [
        {"id": "g", "name": "02 Gigs", "parentId": "root", "kind": "folder", "trackIds": []},
        {"id": "h", "name": "2026-09-29 htp", "parentId": "g", "kind": "folder", "trackIds": []},
        {"id": "h1", "name": "plaatjes", "parentId": "h", "kind": "list", "trackIds": ["rb"]},
        {"id": "x", "name": "Other", "parentId": "root", "kind": "list", "trackIds": ["ra"]},
    ]
    cfg = home(tmp_path, [{"id": "a", "bpm": 118}, {"id": "b", "bpm": 131.5}, {"id": "c"}], sets, playlists)
    ctx = gig.context(cfg)
    assert ctx["tags"]["style"] == VOCAB["style"] and ctx["tags"]["energy"] == ["e1", "e2", "e3", "e4", "e5"]
    assert ctx["bpm"] == [118, 132]
    assert ctx["gigs"] == [{"name": "Spatkauf", "date": "2026-10-03"}, {"name": "htp", "date": "2026-09-29"}]


# --- the planner ---------------------------------------------------------------------------------------------------


def test_fills_the_duration_and_keeps_sections_in_order(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A", "dur": 240 + 10 * i} for i in range(20)])
    out, s = built(cfg, con(durationMin=30))
    total = sum(240 + 10 * int(t["id"][1:]) for t in s["tracks"])
    assert 30 * 60 - 60 <= total <= 30 * 60 + 430
    order = [gig.SECTIONS.index(t["section"]) for t in s["tracks"]]
    assert order == sorted(order) and order[0] == 0 and order[-1] == 4
    assert len({t["id"] for t in s["tracks"]}) == len(s["tracks"])
    assert out["tracks"] == len(s["tracks"])


def test_follows_the_bpm_curve(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{b}", "bpm": b, "key": "8A"} for b in range(116, 136)])
    _, s = built(cfg, con(durationMin=40, bpm={"start": 120, "end": 132, "curve": [[0, 120], [0.5, 122], [1, 132]]}))
    bpms = [bpm_of(cfg, t["id"]) for t in s["tracks"]]
    assert bpms[0] <= 121 and bpms[-1] >= 130 and bpms == sorted(bpms)
    assert bpms[len(bpms) // 2] <= 124


def test_follows_the_energy_curve_and_ignores_unknown_energy(tmp_path):
    tracks = [
        {"id": f"e{e}{n}", "bpm": 124, "key": "8A", "tags": ["house", f"e{e}"]} for e in range(1, 6) for n in range(3)
    ]
    cfg = home(tmp_path, tracks + [{"id": "plain", "bpm": 124, "key": "8A"}])
    _, s = built(cfg, con(durationMin=45, energy={"curve": [[0, 1], [1, 5]]}))
    es = [int(t["id"][1]) for t in s["tracks"] if t["id"] != "plain"]
    assert es[0] <= 2 and es[-1] >= 4 and es == sorted(es)


def test_transitions_mix_by_camelot_and_bpm(tmp_path):
    keys = ["8A", "9A", "3B", "10A", "5B", "11A", "1B", "12A", "7B", "1A", "6B", "2A"]
    cfg = home(tmp_path, [{"id": f"k{i}", "bpm": 124 + (i % 3) * 0.5, "key": k} for i, k in enumerate(keys)])
    _, s = built(cfg, con(durationMin=25))
    ks = [camelot(keys[int(t["id"][1:])]) for t in s["tracks"]]
    assert all(compatible(a, b) for a, b in pairwise(ks)), ks


def test_alternatives_and_why_per_slot(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A", "tags": ["house", "deep"]} for i in range(20)])
    _, s = built(cfg, con(durationMin=20, styles={"include": ["deep"], "avoid": []}))
    ids = {t["id"] for t in s["tracks"]}
    for t in s["tracks"]:
        assert "124 BPM" in t["why"] and "deep" in t["why"]
        assert len(t["alts"]) == 5 and not ids & {a["id"] for a in t["alts"]} and all(a["why"] for a in t["alts"])


def test_tag_fit_prefers_families_and_styles_and_skips_avoided(tmp_path):
    tracks = [{"id": f"d{i}", "bpm": 124, "key": "8A", "tags": ["house", "deep", "dub"]} for i in range(8)]
    tracks += [{"id": f"p{i}", "bpm": 124, "key": "8A", "tags": ["techno", "peak"]} for i in range(8)]
    tracks += [{"id": f"v{i}", "bpm": 124, "key": "8A", "tags": ["house", "deep", "vocal"]} for i in range(8)]
    cfg = home(tmp_path, tracks)
    c = con(
        durationMin=30, families={"house": 1}, styles={"include": ["deep", "dub"], "avoid": ["peak"]}, avoidVocals=True
    )
    _, s = built(cfg, c)
    assert all(t["id"][0] == "d" for t in s["tracks"])


def test_regenerate_keeps_locked_tracks_in_place(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(20)])
    _, first = built(cfg, con(durationMin=30))
    sid = next(iter(json.loads((cfg["state"].parent / "sets.json").read_text())["sets"]))
    tracks = first["tracks"]
    tracks[2]["locked"] = True
    pinned = tracks[2]["id"]
    from crate import sets

    assert sets.save_set(cfg, {"id": sid, "name": "Test", "date": "2026-12-12", "tracks": tracks})["ok"]
    _, again = built(cfg, con(durationMin=30), id=sid)
    assert again["tracks"][2]["id"] == pinned and again["tracks"][2]["locked"] is True
    assert [t["id"] for t in again["tracks"]].count(pinned) == 1


def test_avoids_tracks_from_the_last_three_gigs(tmp_path):
    def gig_set(date, ids):
        return {"name": date, "date": date, "tracks": [{"id": i, "section": "middle"} for i in ids]}

    sets = {"a": gig_set("2026-01-01", ["old"]), "b": gig_set("2026-05-01", ["r1"]),
            "c": gig_set("2026-06-01", ["r2"])}  # fmt: skip
    playlists = [
        {"id": "g", "name": "02 Gigs", "parentId": "root", "kind": "folder", "trackIds": []},
        {"id": "h", "name": "2026-07-01 club", "parentId": "g", "kind": "list", "trackIds": ["rr3"]},
    ]
    good = [{"id": f"f{i}", "bpm": 124, "key": "8A"} for i in range(4)]
    worn = [{"id": i, "bpm": 124, "key": "8A", "tags": ["house", "deep"]} for i in ("old", "r1", "r2", "r3")]
    cfg = home(tmp_path, good + worn, sets, playlists)
    _, s = built(cfg, con(durationMin=25, styles={"include": ["deep"], "avoid": []}))
    ids = [t["id"] for t in s["tracks"]]
    assert "old" in ids and not {"r1", "r2", "r3"} & set(ids)


def test_reference_set_pulls_its_sound(tmp_path):
    tracks = [{"id": f"{x}{i}", "bpm": 124, "key": "8A"} for x in "rab" for i in range(6)]
    vecs = {f"r{i}": [1, 0.1 * i, 0] for i in range(6)}
    vecs |= {f"a{i}": [1, 0.1 * i, 0.2] for i in range(6)} | {f"b{i}": [0, 0.1 * i, 1] for i in range(6)}
    sets = {
        "ref": {
            "name": "Spatkauf",
            "date": "2026-01-01",
            "tracks": [{"id": f"r{i}", "section": "middle"} for i in range(6)],
        }
    }
    cfg = home(
        tmp_path,
        tracks,
        {**sets, **{f"x{n}": {"name": "x", "date": "2026-02-0" + str(n), "tracks": []} for n in range(1, 4)}},
        vectors=vecs,
    )
    out, s = built(cfg, con(durationMin=25, reference="spatkauf"))
    assert out["audio"] is True
    assert all(t["id"][0] == "a" for t in s["tracks"])


def test_without_vectors_skips_sound_and_says_so(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)])
    out, s = built(cfg, con(durationMin=20, reference="nothing"))
    assert out["audio"] is False and "Sound similarity skipped" in out["note"]
    assert s["tracks"] and "%" not in s["tracks"][0]["why"]


def test_build_saves_description_and_constraints_on_the_set(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)])
    _, s = built(cfg, con(durationMin=20, name="Opening", date="2026-12-20"), description="1h opening")
    assert s["name"] == "Opening" and s["date"] == "2026-12-20" and s["description"] == "1h opening"
    assert s["constraints"]["durationMin"] == 20


def test_build_rejects_bad_constraints(tmp_path):
    cfg = home(tmp_path, [{"id": "t", "bpm": 124}])
    assert gig.build(cfg, {"constraints": {}}) == {"error": "durationMin must be a number"}
    assert gig.build(cfg, {"constraints": con(), "id": "nope"})["error"] == "unknown set: nope"


@pytest.mark.parametrize("pool", [[], [{"id": "t", "dur": 300}]])
def test_build_without_usable_tracks_errors(tmp_path, pool):
    cfg = home(tmp_path, pool)
    assert "BPM" in gig.build(cfg, {"constraints": con()})["error"]


# --- sanity, style and partial plans -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("over", "message"),
    [
        ({"bpm": {"start": 122, "end": 12128}}, "BPM end 12128 looks wrong"),
        ({"bpm": {"start": 20, "end": 124}}, "BPM start 20 looks wrong"),
        ({"bpm": {"start": 100, "end": 160}}, "BPM 100 → 160 changes more than 40"),
        ({"durationMin": 9999}, "Duration 9999 min looks wrong"),
        ({"durationMin": 5}, "Duration 5 min looks wrong"),
    ],
)
def test_validate_rejects_numbers_that_look_wrong(over, message):
    c, err = gig.validate({"durationMin": 60, "bpm": {"start": 122, "end": 128}, **over}, set())
    assert c is None and err.startswith(message), err


def test_split_never_goes_negative_and_rounds_into_the_largest_section():
    out = gig.split({"opener": 1, "start": 1, "end": 1}, 11)
    assert sum(out.values()) == 11 and min(out.values()) >= 0 and out["middle"] == 0
    assert gig.split(None, 60)["middle"] == 24


def test_untagged_tracks_use_their_discogs_styles_and_unknown_genres_are_never_planned(tmp_path):
    tracks = [{"id": f"{x}{i}", "bpm": 124, "key": "8A", "tags": []} for x in ("u", "pop", "none", "min", "weak")
              for i in range(6)]  # fmt: skip
    styles = {f"u{i}": [["Dub Techno", 0.6]] for i in range(6)} | {f"pop{i}": [["Pop Rock", 0.8]] for i in range(6)}
    styles |= {f"min{i}": [["Techno", 0.5], ["Minimal", 0.4]] for i in range(6)}
    styles |= {f"weak{i}": [["Techno", 0.2]] for i in range(6)}
    cfg = home(tmp_path, tracks, styles=styles)
    _, s = built(cfg, con(durationMin=30, styles={"include": ["dub"], "avoid": ["minimal"]}))
    assert s["tracks"] and all(t["id"][0] == "u" for t in s["tracks"]), [t["id"] for t in s["tracks"]]
    assert "dub" in s["tracks"][0]["why"]


def test_only_the_asked_families_are_planned(tmp_path):
    tracks = [{"id": f"h{i}", "bpm": 124, "key": "8A", "tags": ["house"]} for i in range(10)]
    tracks += [{"id": f"t{i}", "bpm": 124, "key": "8A", "tags": []} for i in range(10)]
    cfg = home(tmp_path, tracks, styles={f"t{i}": [["Deep Techno", 0.5]] for i in range(10)})
    _, s = built(cfg, con(durationMin=30, families={"techno": 1}))
    assert all(t["id"][0] == "t" for t in s["tracks"])


def test_no_vocals_skips_own_inferred_and_vocal_style_tracks(tmp_path):
    tracks = [{"id": f"c{i}", "bpm": 124, "key": "8A", "tags": ["techno"]} for i in range(6)]
    tracks += [{"id": f"v{i}", "bpm": 124, "key": "8A", "tags": ["techno", "vocal"]} for i in range(6)]
    tracks += [{"id": f"s{i}", "bpm": 124, "key": "8A", "tags": []} for i in range(6)]
    tracks += [{"id": f"x{i}", "bpm": 124, "key": "8A", "tags": ["techno"]} for i in range(6)]
    styles = {f"s{i}": [["Techno", 0.5], ["Vocal", 0.4]] for i in range(6)}
    styles |= {f"x{i}": [["Techno", 0.6], ["Soul", 0.35]] for i in range(6)}
    cfg = home(tmp_path, tracks, styles=styles)
    _, s = built(cfg, con(durationMin=30, avoidVocals=True))
    assert s["tracks"] and all(t["id"][0] == "c" for t in s["tracks"]), [t["id"] for t in s["tracks"]]


def test_include_styles_win_over_a_closer_bpm(tmp_path):
    tracks = [{"id": f"d{i}", "bpm": 127, "key": "8A", "tags": ["house", "deep"]} for i in range(8)]
    tracks += [{"id": f"p{i}", "bpm": 124, "key": "8A", "tags": ["house"]} for i in range(8)]
    cfg = home(tmp_path, tracks)
    _, s = built(cfg, con(durationMin=20, styles={"include": ["deep"], "avoid": []}))
    assert all(t["id"][0] == "d" for t in s["tracks"])


def test_too_few_tracks_keep_the_best_partial_plan(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(3)])
    out, s = built(cfg, con(durationMin=60))
    assert sorted(t["id"] for t in s["tracks"]) == ["t0", "t1", "t2"] and out["tracks"] == 3


def test_a_plan_without_tracks_errors_and_keeps_the_set(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)])
    out, first = built(cfg, con(durationMin=20))
    first["tracks"][0]["locked"] = True
    from crate import sets

    sets.save_set(cfg, {"id": out["id"], **{k: first[k] for k in ("name", "date", "tracks")}})
    before = (cfg["state"].parent / "sets.json").read_text()
    err = gig.build(cfg, {"constraints": con(durationMin=20, families={"techno": 1}), "id": out["id"]})
    assert err["error"].startswith("No library tracks fit"), err
    assert (cfg["state"].parent / "sets.json").read_text() == before


def test_regenerate_skips_the_tracks_swapped_out_of_the_set(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(20)])
    out, first = built(cfg, con(durationMin=20))
    gone = [t["id"] for t in first["tracks"]]
    from crate import sets

    sets.save_set(cfg, {"id": out["id"], **{k: first[k] for k in ("name", "date", "tracks")}, "excluded": gone})
    _, again = built(cfg, con(durationMin=20), id=out["id"])
    assert not {t["id"] for t in again["tracks"]} & set(gone) and again["excluded"] == gone


def test_gigs_lists_an_exported_set_once(tmp_path):
    sets = {"s1": {"name": "Paradiso", "date": "2026-10-03", "tracks": []}}
    playlists = [
        {"id": "g", "name": "02 Gigs", "parentId": "root", "kind": "folder", "trackIds": []},
        {"id": "h", "name": "2026-10-03 Paradiso", "parentId": "g", "kind": "folder", "trackIds": []},
    ]
    cfg = home(tmp_path, [{"id": "a", "bpm": 124}], sets, playlists)
    assert [(g["name"], g.get("set")) for g in gig.gigs(cfg)] == [("Paradiso", "s1")]


def test_plans_without_an_energy_tag_set(tmp_path):
    mood = {"category": "sound", "tags": ["dark"], "oneOf": True}
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)], tagSets={"mood": mood})
    assert built(cfg, con(durationMin=20))[1]["tracks"]
