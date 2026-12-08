import io
import json
from itertools import pairwise

import numpy as np
import pytest

from crate import gig, playlists, settings
from crate.cli import main
from crate.vocab import camelot, compatible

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
    """Plans into folder `id` (default a new tmp: one): the engine's answer and the gig's sidecar with its rows."""
    body.setdefault("id", "tmp:new")
    out = gig.build(cfg, {"constraints": c, **body})
    assert out.get("ok"), out
    return out, {**sidecar(cfg)["gigs"][body["id"]], "tracks": out["rows"]}


def sidecar(cfg):
    return json.loads((cfg["state"].parent / "gigs.json").read_text())


def gig_folder(fid, name, sections, parent="g"):
    """Rekordbox playlists for a gig folder: {section: [rekordbox ids]} as its lists, in that order."""
    out = [{"id": fid, "name": name, "parentId": parent, "kind": "folder", "trackIds": []}]
    return out + [
        {"id": f"{fid}-{s}", "name": s, "parentId": fid, "kind": "list", "trackIds": ids} for s, ids in sections.items()
    ]


GIGS = {"id": "g", "name": "02 Gigs", "parentId": "root", "kind": "folder", "trackIds": []}


def set_playlists(cfg, lists):
    rb = json.loads(cfg["rekordboxIndex"].read_text())
    cfg["rekordboxIndex"].write_text(json.dumps({**rb, "playlists": lists}))


def as_folder(cfg, rows, fid="F", name="2026-12-12 Test"):
    """The planned rows as Rekordbox gig folder `fid`, as if their ops were written and synced."""
    sections = {}
    for r in rows:
        sections.setdefault(r["section"], []).append(r["rbId"])
    set_playlists(cfg, [GIGS, *gig_folder(fid, name, sections)])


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
    lists = [
        GIGS,
        *gig_folder("s", "2026-10-03 Spatkauf", {"opener": ["ra"]}),
        {"id": "h", "name": "2026-09-29 htp", "parentId": "g", "kind": "folder", "trackIds": []},
        {"id": "h1", "name": "plaatjes", "parentId": "h", "kind": "list", "trackIds": ["rb"]},
        {"id": "x", "name": "Other", "parentId": "root", "kind": "list", "trackIds": ["ra"]},
    ]
    cfg = home(tmp_path, [{"id": "a", "bpm": 118}, {"id": "b", "bpm": 131.5}, {"id": "c"}], playlists=lists)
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
    assert out["rows"] == s["tracks"]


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


def test_open_key_tracks_mix_like_camelot(tmp_path):
    keys = ["1m", "2m", "8d", "3m", "10d", "4m", "6d", "5m", "12d", "6m", "11d", "7m"]  # the Camelot test's keys
    cfg = home(tmp_path, [{"id": f"k{i}", "bpm": 124 + (i % 3) * 0.5, "key": k} for i, k in enumerate(keys)])
    _, s = built(cfg, con(durationMin=25))
    ks = [camelot(keys[int(t["id"][1:])]) for t in s["tracks"]]
    assert None not in ks and all(compatible(a, b) for a, b in pairwise(ks)), ks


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
    _, first = built(cfg, con(durationMin=30), id="F")
    as_folder(cfg, first["tracks"])
    pinned = first["tracks"][2]
    assert gig.save(cfg, {"id": "F", "locked": [pinned["rbId"]]})["ok"]
    _, again = built(cfg, con(durationMin=30), id="F")
    assert again["tracks"][2]["id"] == pinned["id"] and again["tracks"][2]["locked"] is True
    assert [t["id"] for t in again["tracks"]].count(pinned["id"]) == 1
    assert again["locked"] == [pinned["rbId"]]


def test_avoids_tracks_from_the_last_three_gigs(tmp_path):
    lists = [
        GIGS,
        *gig_folder("a", "2026-01-01 a", {"middle": ["rold"]}),
        *gig_folder("b", "2026-05-01 b", {"middle": ["rr1"]}),
        *gig_folder("c", "2026-06-01 c", {"middle": ["rr2"]}),
        {"id": "h", "name": "2026-07-01 club", "parentId": "g", "kind": "list", "trackIds": ["rr3"]},
    ]
    good = [{"id": f"f{i}", "bpm": 124, "key": "8A"} for i in range(4)]
    worn = [{"id": i, "bpm": 124, "key": "8A", "tags": ["house", "deep"]} for i in ("old", "r1", "r2", "r3")]
    cfg = home(tmp_path, good + worn, playlists=lists)
    _, s = built(cfg, con(durationMin=25, styles={"include": ["deep"], "avoid": []}))
    ids = [t["id"] for t in s["tracks"]]
    assert "old" in ids and not {"r1", "r2", "r3"} & set(ids)


def test_reference_set_pulls_its_sound(tmp_path):
    tracks = [{"id": f"{x}{i}", "bpm": 124, "key": "8A"} for x in "rab" for i in range(6)]
    vecs = {f"r{i}": [1, 0.1 * i, 0] for i in range(6)}
    vecs |= {f"a{i}": [1, 0.1 * i, 0.2] for i in range(6)} | {f"b{i}": [0, 0.1 * i, 1] for i in range(6)}
    lists = [GIGS, *gig_folder("ref", "2026-01-01 Spatkauf", {"middle": [f"rr{i}" for i in range(6)]})]
    lists += [p for n in range(1, 4) for p in gig_folder(f"x{n}", f"2026-02-0{n} x", {})]
    cfg = home(tmp_path, tracks, playlists=lists, vectors=vecs)
    out, s = built(cfg, con(durationMin=25, reference="spatkauf"))
    assert out["audio"] is True
    assert all(t["id"][0] == "a" for t in s["tracks"])


def test_without_vectors_skips_sound_and_says_so(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)])
    out, s = built(cfg, con(durationMin=20, reference="nothing"))
    assert out["audio"] is False and "Sound similarity skipped" in out["note"]
    assert s["tracks"] and "%" not in s["tracks"][0]["why"]


def test_build_keeps_description_constraints_and_picks_in_the_sidecar(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)])
    out, s = built(cfg, con(durationMin=20, name="Opening", date="2026-12-20"), description="1h opening")
    assert out["name"] == "Opening" and out["date"] == "2026-12-20" and s["description"] == "1h opening"
    assert s["constraints"]["durationMin"] == 20 and s["locked"] == [] and s["excluded"] == []
    first = out["rows"][0]
    assert (
        first["title"] == first["id"]
        and first["rbId"] == f"r{first['id']}"
        and all(a["rbId"] == f"r{a['id']}" for a in first["alts"])
    )
    assert s["picks"][first["rbId"]] == {"why": first["why"], "alts": first["alts"]}


def test_build_rejects_bad_constraints(tmp_path):
    cfg = home(tmp_path, [{"id": "t", "bpm": 124}])
    assert gig.build(cfg, {"constraints": {}, "id": "tmp:x"}) == {"error": "durationMin must be a number"}
    assert gig.build(cfg, {"constraints": con()})["error"] == "id must be the playlist folder to plan into"


@pytest.mark.parametrize("pool", [[], [{"id": "t", "dur": 300}]])
def test_build_without_usable_tracks_errors(tmp_path, pool):
    cfg = home(tmp_path, pool)
    assert "BPM" in gig.build(cfg, {"constraints": con(), "id": "tmp:x"})["error"]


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
    assert sorted(t["id"] for t in s["tracks"]) == ["t0", "t1", "t2"] and len(out["rows"]) == 3


def test_a_plan_without_tracks_errors_and_keeps_the_set(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)])
    _, first = built(cfg, con(durationMin=20), id="F")
    as_folder(cfg, first["tracks"])
    gig.save(cfg, {"id": "F", "locked": [first["tracks"][0]["rbId"]]})
    before = (cfg["state"].parent / "gigs.json").read_text()
    err = gig.build(cfg, {"constraints": con(durationMin=20, families={"techno": 1}), "id": "F"})
    assert err["error"].startswith("No library tracks fit"), err
    assert (cfg["state"].parent / "gigs.json").read_text() == before


def test_regenerate_skips_the_tracks_swapped_out_of_the_set(tmp_path):
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(20)])
    _, first = built(cfg, con(durationMin=20), id="F")
    as_folder(cfg, first["tracks"])
    gone = [t["id"] for t in first["tracks"]]
    gig.save(cfg, {"id": "F", "excluded": gone})
    _, again = built(cfg, con(durationMin=20), id="F")
    assert not {t["id"] for t in again["tracks"]} & set(gone) and again["excluded"] == gone


def test_gigs_include_queued_gig_folders(tmp_path):
    cfg = home(tmp_path, [{"id": "a", "bpm": 124}], playlists=[GIGS, *gig_folder("h", "2026-10-03 Paradiso", {})])
    new = {"type": "createFolder", "tempId": "tmp:q", "name": "2026-11-01 Queued", "parentId": "g", "index": 1}
    assert playlists.add(cfg, {"ops": [new]})["ok"]
    assert [(g["id"], g["name"]) for g in gig.gigs(cfg)] == [("tmp:q", "Queued"), ("h", "Paradiso")]


# --- the sidecar and the migration of sets.json ----------------------------------------------------------------------


def test_save_merges_into_the_sidecar_and_checks_the_body(tmp_path):
    cfg = home(tmp_path, [{"id": "a", "bpm": 124}])
    assert gig.save(cfg, {"id": "F", "locked": ["ra"], "picks": {"ra": {"why": "w", "alts": []}}})["ok"]
    assert gig.save(cfg, {"id": "F", "excluded": ["b"], "picks": {"rb": {"why": "v", "alts": []}}})["ok"]
    assert sidecar(cfg)["gigs"]["F"] == {
        "locked": ["ra"],
        "excluded": ["b"],
        "picks": {"ra": {"why": "w", "alts": []}, "rb": {"why": "v", "alts": []}},
    }
    assert gig.save(cfg, {"id": "F", "locked": "ra"}) == {"error": "locked must be a list of at most 500 ids"}
    assert gig.save(cfg, {"locked": []}) == {"error": "id must be a playlist folder id"}


def test_written_ops_give_the_sidecar_the_real_folder_id(tmp_path):
    cfg = home(tmp_path, [{"id": "a", "bpm": 124}])
    gig.save(cfg, {"id": "tmp:new", "locked": ["ra"]})
    playlists.written(cfg, {"applied": [], "ids": {"tmp:new": "123"}})
    assert sidecar(cfg)["gigs"] == {"123": {"locked": ["ra"]}}


SET = {
    "name": "Paradiso",
    "date": "2026-12-12",
    "description": "late",
    "constraints": {"name": "Paradiso", "durationMin": 60},
    "excluded": ["c"],
    "tracks": [
        {"id": "b", "section": "middle", "note": "", "locked": True, "why": "w", "alts": [{"id": "c", "why": "x"}]},
        {"id": "a", "section": "opener", "note": ""},
        {"id": "x", "section": "middle", "note": ""},
        {"id": "d", "section": "close", "note": ""},
    ],
}


def kids_of(cfg):
    nodes = playlists.show(cfg)["nodes"]
    return lambda p: [n for n in nodes if n["parentId"] == p]


def test_migrate_queues_each_set_as_a_gig_folder_once(tmp_path):
    cfg = home(tmp_path, [{"id": i, "bpm": 124} for i in "abcd"], sets={"s1": SET})
    lib = json.loads(cfg["libraryIndex"].read_text())
    lib["tracks"]["x"] = {"id": "x", "path": "/m/not-in-rekordbox.aiff", "artist": "A", "title": "x"}
    cfg["libraryIndex"].write_text(json.dumps(lib))
    assert gig.migrate(cfg) == {"ok": True, "migrated": 1, "skipped": 1}
    kids = kids_of(cfg)
    [gigs] = [n for n in kids("root") if n["name"] == "02 Gigs"]
    [folder] = kids(gigs["id"])
    assert folder["name"] == "2026-12-12 Paradiso" and folder["id"].startswith("tmp:")
    assert [(n["name"], n["trackIds"]) for n in kids(folder["id"])] == [
        ("opener", ["ra"]),
        ("middle", ["rb"]),
        ("close", ["rd"]),
    ]
    assert sidecar(cfg) == {
        "migrated": True,
        "gigs": {
            folder["id"]: {
                "constraints": SET["constraints"],
                "description": "late",
                "locked": ["rb"],
                "excluded": ["c"],
                "picks": {"rb": {"why": "w", "alts": [{"id": "c", "rbId": "rc", "why": "x"}]}},
            }
        },
    }
    pending = playlists.show(cfg)["pending"]
    assert gig.migrate(cfg) == {"ok": True, "migrated": 0, "skipped": 0}
    assert playlists.show(cfg)["pending"] == pending


def test_migrate_keeps_an_exported_set_where_it_is_and_hands_it_to_the_user(tmp_path):
    lists = [GIGS, *gig_folder("F", "2026-12-12 Paradiso", {"opener": ["ra"]})]
    cfg = home(tmp_path, [{"id": i, "bpm": 124} for i in "abcd"], sets={"s1": SET}, playlists=lists)
    owned = cfg["rekordboxIndex"].parent / "rekordbox-owned.json"
    owned.write_text(json.dumps({"ids": ["F", "F-opener", "g", "other"], "sets": ["s1"], "migrated": True}))
    assert gig.migrate(cfg) == {"ok": True, "migrated": 1, "skipped": 0}
    assert playlists.show(cfg)["pending"] == 0
    assert set(sidecar(cfg)["gigs"]) == {"F"} and sidecar(cfg)["gigs"]["F"]["locked"] == ["rb"]
    assert json.loads(owned.read_text()) == {"ids": ["other"], "migrated": True}
    assert not any(n["locked"] for n in playlists.show(cfg)["nodes"])


def test_migrate_waits_for_a_rekordbox_sync(tmp_path):
    cfg = home(tmp_path, [{"id": "a", "bpm": 124}], sets={"s1": SET})
    cfg["rekordboxIndex"].unlink()
    assert gig.migrate(cfg) == {"ok": True, "migrated": 0, "skipped": 0}
    assert not (cfg["state"].parent / "gigs.json").exists()


def test_plans_without_an_energy_tag_set(tmp_path):
    mood = {"category": "sound", "tags": ["dark"], "oneOf": True}
    cfg = home(tmp_path, [{"id": f"t{i}", "bpm": 124, "key": "8A"} for i in range(12)], tagSets={"mood": mood})
    assert built(cfg, con(durationMin=20))[1]["tracks"]
