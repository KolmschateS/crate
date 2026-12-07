import hashlib
import io
import json
import os
import sys

import numpy as np
import pytest

from crate import audio, dupes, settings
from crate.cli import main

FAMILIES = settings.DEFAULTS["families"]
VOCAB = {"family": ["ambient", "house", "techno"], "style": ["acid", "deep", "dub"], "sound": ["vocal"], "use": []}


def run(capsys, monkeypatch, *argv, stdin=None):
    if stdin is not None:
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    code = main([str(a) for a in argv])
    return code, json.loads(capsys.readouterr().out)


def build(tmp_path, tracks, vinyl=None):
    """A crate home with library/inbox files, library.json, state.json and rekordbox.json; returns settings.json.
    A track with "tags" is in Rekordbox (with "rating", "rbBpm", "rbKey"); "scope": "inbox" puts it in state.json."""
    crate, lib, inbox = tmp_path / "crate", tmp_path / "lib", tmp_path / "inbox"
    for d in (crate, lib, inbox):
        d.mkdir(exist_ok=True)
    index, state, rb = {}, {}, {}
    for n, t in enumerate(tracks):
        folder = inbox if t.get("scope") == "inbox" else lib
        p = folder / f"{t['id']}.aiff"
        p.write_bytes(b"x" * (n + 1))
        row = {"id": t["id"], "path": str(p), "artist": "A", "title": t["id"], "bpm": t.get("bpm", ""),
               "key": t.get("key", ""), "format": "AIFF"}  # fmt: skip
        (state if folder == inbox else index)[t["id"]] = row
        if "tags" in t:
            rb[str(100 + n)] = {"path": str(p), "myTags": t["tags"], "rating": t.get("rating", 0),
                                "bpm": t.get("rbBpm"), "key": t.get("rbKey")}  # fmt: skip
    (crate / "library.json").write_text(json.dumps({"tracks": index}))
    (crate / "state.json").write_text(json.dumps({"tracks": state}))
    (crate / "rekordbox.json").write_text(json.dumps({"tracks": rb, "tags": VOCAB, "families": FAMILIES}))
    if vinyl:
        (crate / "vinyl.json").write_text(json.dumps(vinyl))
    s = {"sources": [str(inbox)], "library": str(lib), "quarantine": str(tmp_path / "q"),
         "state": str(crate / "state.json"), "libraryIndex": str(crate / "library.json"),
         "cache": str(crate / "cache"), "rekordboxIndex": str(crate / "rekordbox.json")}  # fmt: skip
    (tmp_path / "settings.json").write_text(json.dumps(s))
    return tmp_path / "settings.json"


@pytest.fixture
def embed(monkeypatch):
    """Fake effnet: vector and styles per file stem; records the stems it embedded."""
    fake = {"vec": {}, "styles": {}, "calls": [], "fail": set()}

    def run_embed(paths, models_dir):
        for i, p in enumerate(paths):
            fake["calls"].append(p.stem)
            if p.stem in fake["fail"]:
                yield i, None, "decode failed"
            else:
                yield i, np.array(fake["vec"][p.stem], float), fake["styles"].get(p.stem, [])

    monkeypatch.setitem(audio.EMBEDDERS, "effnet", run_embed)
    return fake


def analysed(capsys, monkeypatch, path, embed, vecs, styles=None):
    embed["vec"].update(vecs)
    embed["styles"].update(styles or {})
    code, out = run(capsys, monkeypatch, "analyze", "--settings", path)
    assert code == 0, out
    return out


# --- priority ------------------------------------------------------------------------------------------------------


def test_priority_five_stars_without_family_then_inbox_rule_then_rest(tmp_path):
    path = build(tmp_path, [
        {"id": "rest", "tags": ["house"], "rating": 4},
        {"id": "plain"},
        {"id": "unrated", "tags": ["house", "deep"], "rating": 0},
        {"id": "five", "tags": ["deep"], "rating": 5},
        {"id": "new", "scope": "inbox"},
    ])  # fmt: skip
    cfg = settings.load(path)
    assert audio.priority(audio.catalogue(cfg), cfg["families"]) == ["five", "unrated", "rest", "plain", "new"]


# --- analyze -------------------------------------------------------------------------------------------------------


def test_analyze_stores_normalised_vectors_index_and_top_styles(tmp_path, capsys, monkeypatch, embed):
    path = build(tmp_path, [{"id": "a"}, {"id": "b", "scope": "inbox"}])
    styles = [[f"S{i}", round(1 - i / 20, 2)] for i in range(12)]
    out = analysed(capsys, monkeypatch, path, embed, {"a": [3, 4], "b": [0, 2]}, {"a": styles})
    assert out == {"model": "effnet", "analysed": 2, "cached": 0, "failed": [], "total": 2}
    d = tmp_path / "crate" / "audio" / "effnet"
    v = np.load(d / "vectors.npy")
    index = json.loads((d / "index.json").read_text())
    assert v.dtype == np.float32
    assert np.allclose(v[index["a"]["row"]], [0.6, 0.8]) and np.allclose(v[index["b"]["row"]], [0, 1])
    assert index["a"]["path"] == str(tmp_path / "lib" / "a.aiff") and index["a"]["size"] == 1
    assert json.loads((d / "styles.json").read_text())["a"] == styles[:10]


def test_analyze_caches_by_path_size_mtime_and_limits(tmp_path, capsys, monkeypatch, embed):
    path = build(tmp_path, [{"id": "a"}, {"id": "b"}, {"id": "c"}])
    embed["vec"].update({"a": [1, 0], "b": [0, 1], "c": [1, 1]})
    _, out = run(capsys, monkeypatch, "analyze", "--settings", path, "--limit", "2")
    assert (out["analysed"], out["total"], embed["calls"]) == (2, 3, ["a", "b"])
    _, out = run(capsys, monkeypatch, "analyze", "--settings", path)
    assert (out["analysed"], out["cached"], embed["calls"]) == (1, 2, ["a", "b", "c"])
    f = tmp_path / "lib" / "a.aiff"
    f.write_bytes(b"changed")
    embed["vec"]["a"] = [0, 3]
    run(capsys, monkeypatch, "analyze", "--settings", path)
    d = tmp_path / "crate" / "audio" / "effnet"
    index = json.loads((d / "index.json").read_text())
    assert embed["calls"][-1] == "a" and len(np.load(d / "vectors.npy")) == 3
    assert np.allclose(np.load(d / "vectors.npy")[index["a"]["row"]], [0, 1])


def test_analyze_reports_failures_and_progress(tmp_path, capsys, monkeypatch, embed):
    path = build(tmp_path, [{"id": "a"}, {"id": "bad"}])
    embed["fail"].add("bad")
    embed["vec"]["a"] = [1, 0]
    code = main(["analyze", "--settings", str(path)])
    cap = capsys.readouterr()
    out = json.loads(cap.out)
    assert code == 0 and out["analysed"] == 1
    assert out["failed"] == [{"id": "bad", "error": "decode failed"}]
    lines = [json.loads(line) for line in cap.err.splitlines()]
    assert [(e["done"], e["total"]) for e in lines] == [(1, 2), (2, 2)]


def double_or_crash(job):
    if job == "bad":
        os._exit(1)  # like a decoder's native crash: the worker dies without an exception
    return job * 2


def test_pool_survives_a_worker_crash_and_fails_only_that_job():
    out = sorted(audio.pooled(double_or_crash, ["a", "bad", "b", "c"], 2), key=lambda r: r[0])
    assert out == [("a", "aa"), ("b", "bb"), ("bad", None), ("c", "cc")]


def double_or_hang(job):
    if job == "hang":
        import time

        time.sleep(600)  # like a decoder stuck on a file
    return double_or_crash(job)


def test_pool_fails_a_hanging_job_after_its_timeout_and_a_crash_only_that_job():
    jobs = ["a", "hang", "b", "bad", "c", "d", "e"]
    out = sorted(audio.pooled(double_or_hang, jobs, 2, timeout=5), key=lambda r: r[0])
    assert out == [("a", "aa"), ("b", "bb"), ("bad", None), ("c", "cc"), ("d", "dd"), ("e", "ee"), ("hang", None)]


def test_analyze_without_models_says_make_audio(tmp_path, capsys, monkeypatch):
    path = build(tmp_path, [{"id": "a"}])
    code, out = run(capsys, monkeypatch, "analyze", "--settings", path)
    assert code == 1 and "make audio" in out["error"]


def test_models_download_checks_size_and_checksum(tmp_path, monkeypatch):
    good, bad = b"model-bytes", b"tampered!!!"
    monkeypatch.setattr(audio, "MODEL_FILES", {"m.pb": ("x/m.pb", len(good), hashlib.sha256(good).hexdigest())})
    monkeypatch.setattr(audio, "urlopen", lambda url, timeout=None: io.BytesIO(bad))
    assert "checksum" in audio.download_models(tmp_path)["error"]
    assert list(tmp_path.iterdir()) == []
    monkeypatch.setattr(audio, "urlopen", lambda url, timeout=None: io.BytesIO(good))
    assert audio.download_models(tmp_path) == {"ok": True, "downloaded": ["m.pb"]}
    assert audio.download_models(tmp_path) == {"ok": True, "downloaded": []}


# --- similar -------------------------------------------------------------------------------------------------------


def test_camelot_from_rekordbox_and_musical_key_names():
    names = {"8A": "8A", "Am": "8A", "F#m": "11A", "Gbm": "11A", "Dbm": "12A", "Abm": "1A", "C": "8B", "E": "12B",
             "Bb": "6B", "12b": "12B", "": None, "x": None, None: None}  # fmt: skip
    assert {k: audio.camelot(k) for k in names} == names
    assert audio.compatible("8A", "8A") and audio.compatible("8A", "9A") and audio.compatible("12A", "1A")
    assert audio.compatible("8A", "8B") and not audio.compatible("8A", "10A") and not audio.compatible("8A", "9B")


def similar_home(tmp_path, capsys, monkeypatch, embed):
    path = build(tmp_path, [
        {"id": "q", "tags": ["house", "deep"], "rbBpm": 128, "rbKey": "8A"},
        {"id": "a", "tags": ["house", "deep", "vocal"], "bpm": "128", "rbBpm": 120, "rbKey": "8A"},
        {"id": "b", "tags": ["techno"], "rbBpm": 130, "rbKey": "Em"},
        {"id": "c", "bpm": "126", "key": "3A"},
        {"id": "d", "bpm": "127", "key": "Am", "scope": "inbox"},
        {"id": "e"},
    ], vinyl={"items": {"7": {"artist": "V", "title": "Rec"}},
              "notes": {"7": {"tracks": {"A1": {"tags": ["deep", "house"]}, "B1": {"bpm": "120"}}}}})  # fmt: skip
    vecs = {
        "q": [1, 0, 0],
        "a": [0.9, 0.1, 0],
        "b": [0.8, 0.3, 0],
        "c": [0.7, 0.5, 0],
        "d": [0.5, 0.5, 0],
        "e": [0, 0, 1],
    }
    analysed(capsys, monkeypatch, path, embed, vecs)
    return path


def test_similar_sound_ranks_by_cosine_without_self(tmp_path, capsys, monkeypatch, embed):
    path = similar_home(tmp_path, capsys, monkeypatch, embed)
    code, out = run(capsys, monkeypatch, "similar", "--settings", path, "--id", "q", "--k", "3")
    assert code == 0 and [r["id"] for r in out["results"]] == ["a", "b", "c"]
    assert out["results"][0]["score"] == pytest.approx(0.9 / np.hypot(0.9, 0.1), abs=1e-3)
    assert out["results"][2]["scope"] == "library" and out["results"][0]["title"] == "a"


def test_similar_sound_reason_shows_bpm_and_key_when_known(tmp_path, capsys, monkeypatch, embed):
    path = similar_home(tmp_path, capsys, monkeypatch, embed)
    _, out = run(capsys, monkeypatch, "similar", "--settings", path, "--id", "q", "--k", "6")
    reasons = {r["id"]: r["reason"] for r in out["results"]}
    assert reasons["a"] == "99% similar · 120 BPM · 8A"
    assert reasons["e"] == "0% similar"


def test_similar_mix_keeps_bpm_within_six_percent_and_camelot_neighbours(tmp_path, capsys, monkeypatch, embed):
    path = similar_home(tmp_path, capsys, monkeypatch, embed)
    _, out = run(capsys, monkeypatch, "similar", "--settings", path, "--id", "q", "--mode", "mix")
    # a: Rekordbox BPM 120 beats its tag (-6.25%); b: 130 BPM, 9A; c: 3A clashes; d: tag BPM 127 and Am (inbox)
    assert [(r["id"], r["scope"]) for r in out["results"]] == [("b", "library"), ("d", "inbox")]
    assert out["results"][0]["reason"] == "130 BPM · 9A"


def test_similar_mix_without_bpm_or_key_errors(tmp_path, capsys, monkeypatch, embed):
    path = similar_home(tmp_path, capsys, monkeypatch, embed)
    code, out = run(capsys, monkeypatch, "similar", "--settings", path, "--id", "e", "--mode", "mix")
    assert code == 1 and "BPM" in out["error"]
    code, out = run(capsys, monkeypatch, "similar", "--settings", path, "--id", "zz")
    assert code == 1 and "error" in out


def test_similar_tags_uses_tag_vectors_and_vinyl_tracks(tmp_path, capsys, monkeypatch, embed):
    path = similar_home(tmp_path, capsys, monkeypatch, embed)
    _, out = run(capsys, monkeypatch, "similar", "--settings", path, "--id", "q", "--mode", "tags")
    assert [r["id"] for r in out["results"]] == ["vinyl:7:A1", "a"]
    assert out["results"][0]["scope"] == "vinyl" and out["results"][0]["score"] == pytest.approx(1)
    assert out["results"][1]["reason"] == "same tags: house, deep"


def test_similar_unanalysed_track_errors(tmp_path, capsys, monkeypatch, embed):
    path = build(tmp_path, [{"id": "a"}, {"id": "b"}])
    embed["vec"].update({"a": [1, 0], "b": [0, 1]})
    run(capsys, monkeypatch, "analyze", "--settings", path, "--limit", "1")
    code, out = run(capsys, monkeypatch, "similar", "--settings", path, "--id", "b")
    assert code == 1 and "analys" in out["error"].lower()


# --- suggest -------------------------------------------------------------------------------------------------------


def suggest_home(tmp_path, capsys, monkeypatch, embed, style_map=None):
    tags = (
        [["house", "deep"]] * 3 + [["house", "deep", "acid"]] * 2 + [["house", "acid"]] * 2 + [["house", "vocal"]] * 3
    )
    tracks = [{"id": "q", "tags": ["house"], "rating": 3}, {"id": "u"}, {"id": "far", "tags": ["dub"]}]
    tracks += [{"id": f"n{i}", "tags": t} for i, t in enumerate(tags)]
    path = build(tmp_path, tracks)
    if style_map is not None:
        s = json.loads(path.read_text())
        path.write_text(json.dumps({**s, "styleMap": style_map}))
    vecs = {"q": [1, 0], "u": [1, 0.001], "far": [0, 1], **{f"n{i}": [1, 0.01 * (i + 1)] for i in range(10)}}
    styles = {"q": [["Deep House", 0.41], ["Hardstyle", 0.3], ["Dub Techno", 0.12], ["Acid House", 0.05]]}
    analysed(capsys, monkeypatch, path, embed, vecs, styles)
    return path


def test_suggest_votes_tags_of_ten_nearest_tagged_neighbours(tmp_path, capsys, monkeypatch, embed):
    path = suggest_home(tmp_path, capsys, monkeypatch, embed)
    _, out = run(capsys, monkeypatch, "suggest", "--settings", path, "--id", "q")
    nb = [s for s in out["suggestions"] if s["source"] == "neighbours"]
    assert nb == [
        {"tag": "deep", "source": "neighbours", "score": 0.5, "why": "5/10 neighbours: deep"},
        {"tag": "acid", "source": "neighbours", "score": 0.4, "why": "4/10 neighbours: acid"},
    ]


def test_suggest_maps_discogs_styles_to_vocabulary_tags(tmp_path, capsys, monkeypatch, embed):
    path = suggest_home(tmp_path, capsys, monkeypatch, embed)
    _, out = run(capsys, monkeypatch, "suggest", "--settings", path, "--id", "q")
    ds = [(s["tag"], s["score"], s["why"]) for s in out["suggestions"] if s["source"] == "discogs"]
    # house is on the track; Hardstyle is unmapped; Acid House is below the floor
    assert ds == [("deep", 0.41, "Discogs: Deep House 0.41"), ("techno", 0.12, "Discogs: Dub Techno 0.12"),
                  ("dub", 0.12, "Discogs: Dub Techno 0.12")]  # fmt: skip


def test_suggest_style_map_from_settings_only_keeps_vocabulary_tags(tmp_path, capsys, monkeypatch, embed):
    path = suggest_home(tmp_path, capsys, monkeypatch, embed, {"Hardstyle": ["hard", "techno"]})
    _, out = run(capsys, monkeypatch, "suggest", "--settings", path, "--id", "q")
    assert [(s["tag"], s["why"]) for s in out["suggestions"] if s["source"] == "discogs"] == [
        ("techno", "Discogs: Hardstyle 0.30")
    ]


# --- tagcheck ------------------------------------------------------------------------------------------------------


def tagcheck_home(tmp_path, capsys, monkeypatch, embed):
    tracks = [{"id": "odd", "tags": ["house"]}, {"id": "ok", "tags": ["techno", "dub"]}]
    tracks += [{"id": f"t{i}", "tags": ["techno", "dub"] if i < 7 else ["techno"]} for i in range(10)]
    path = build(tmp_path, tracks)
    vecs = {"odd": [1, 0], "ok": [1, 0.005], **{f"t{i}": [1, 0.01 * (i + 1)] for i in range(10)}}
    analysed(capsys, monkeypatch, path, embed, vecs)
    return path


def test_tagcheck_finds_family_outliers_and_missing_styles(tmp_path, capsys, monkeypatch, embed):
    path = tagcheck_home(tmp_path, capsys, monkeypatch, embed)
    code, out = run(capsys, monkeypatch, "tagcheck", "--settings", path)
    assert code == 0
    outliers = [(o["id"], o["tag"], o["majority"], o["majorityCount"], o["share"]) for o in out["outliers"]]
    assert outliers == [("odd", "house", "techno", 10, 0)]
    missing = {(m["id"], m["tag"], m["count"]) for m in out["missing"]}
    assert ("odd", "dub", 8) in missing and ("t7", "dub", 8) in missing
    assert not any(m["tag"] == "techno" for m in out["missing"])  # families are not "missing styles"


def test_tagcheck_ignore_hides_an_item(tmp_path, capsys, monkeypatch, embed):
    path = tagcheck_home(tmp_path, capsys, monkeypatch, embed)
    body = json.dumps({"id": "odd", "kind": "outlier", "tag": "house"})
    assert run(capsys, monkeypatch, "tagcheck-ignore", "--settings", path, stdin=body) == (0, {"ok": True})
    assert run(capsys, monkeypatch, "tagcheck-ignore", "--settings", path, stdin=body) == (0, {"ok": True})
    assert run(capsys, monkeypatch, "tagcheck-ignore", "--settings", path, stdin='{"id": 1}')[0] == 1
    saved = json.loads((tmp_path / "crate" / "tagcheck.json").read_text())
    assert saved == {"ignored": [{"id": "odd", "kind": "outlier", "tag": "house"}]}
    _, out = run(capsys, monkeypatch, "tagcheck", "--settings", path)
    assert out["outliers"] == [] and out["missing"]


def test_tagcheck_never_counts_a_track_as_its_own_neighbour(tmp_path, capsys, monkeypatch, embed):
    path = build(
        tmp_path, [{"id": "odd", "tags": ["house"]}, {"id": "x", "tags": ["techno"]}, {"id": "y", "tags": ["techno"]}]
    )
    analysed(capsys, monkeypatch, path, embed, {"odd": [1, 0], "x": [1, 0.1], "y": [1, 0.2]})
    _, out = run(capsys, monkeypatch, "tagcheck", "--settings", path)
    assert [(o["id"], o["share"]) for o in out["outliers"]] == [("odd", 0)]


# --- dupes ---------------------------------------------------------------------------------------------------------


def noisy(fp, rng, p=0.03):
    flips = (rng.random((len(fp), 32)) < p) * (1 << np.arange(32, dtype=np.uint64))
    return (fp.astype(np.uint64) ^ flips.sum(1).astype(np.uint64)).astype(np.uint32)


def test_bit_error_rate_at_the_best_offset():
    rng = np.random.default_rng(1)
    a = rng.integers(0, 2**32, 600, dtype=np.uint32)
    b = np.concatenate([rng.integers(0, 2**32, 25, dtype=np.uint32), noisy(a, rng)])
    assert dupes.ber(a, b, -25) == pytest.approx(0.03, abs=0.01)
    assert dupes.ber(a, b, 0) == pytest.approx(0.5, abs=0.02)


def test_dupes_groups_same_recordings_and_caches_fingerprints(tmp_path, capsys, monkeypatch):
    path = build(tmp_path, [{"id": "a"}, {"id": "b"}, {"id": "c", "scope": "inbox"}, {"id": "x"}, {"id": "short"}])
    rng = np.random.default_rng(7)
    base = rng.integers(0, 2**32, 900, dtype=np.uint32)
    fps = {
        "a": base,
        "b": np.concatenate([rng.integers(0, 2**32, 40, dtype=np.uint32), noisy(base, rng)]),
        "c": noisy(base[30:], rng),
        "x": rng.integers(0, 2**32, 900, dtype=np.uint32),
        "short": base[:50],
    }
    seen = []

    def fake(p):
        seen.append(p.stem)
        return fps[p.stem].tolist()

    monkeypatch.setattr(dupes, "fingerprint", fake)
    monkeypatch.setattr(dupes.shutil, "which", lambda name: "/bin/fpcalc")
    code, out = run(capsys, monkeypatch, "dupes", "--settings", path)
    assert code == 0
    assert [sorted((t["id"], t["scope"]) for t in g) for g in out["groups"]] == [
        [("a", "library"), ("b", "library"), ("c", "inbox")]
    ]
    assert json.loads((tmp_path / "crate" / "dupes.json").read_text())["groups"] == out["groups"]
    run(capsys, monkeypatch, "dupes", "--settings", path)
    assert sorted(seen) == ["a", "b", "c", "short", "x"]  # second run used fingerprints.json
    assert all(os.path.exists(tmp_path / "lib" / f"{n}.aiff") for n in "abx")  # never deletes


def test_dupes_without_fpcalc_says_make_audio(tmp_path, capsys, monkeypatch):
    path = build(tmp_path, [{"id": "a"}])
    monkeypatch.setattr(dupes.shutil, "which", lambda name: None)
    code, out = run(capsys, monkeypatch, "dupes", "--settings", path)
    assert code == 1 and "make audio" in out["error"]


# --- status --------------------------------------------------------------------------------------------------------


def test_audio_status_counts_analysed_tracks(tmp_path, capsys, monkeypatch, embed):
    path = build(tmp_path, [{"id": "a"}, {"id": "b"}])
    embed["vec"].update({"a": [1, 0], "b": [0, 1]})
    run(capsys, monkeypatch, "analyze", "--settings", path, "--limit", "1")
    code, out = run(capsys, monkeypatch, "audio-status", "--settings", path)
    assert code == 0
    assert {k: out[k] for k in ("model", "analysed", "total", "models")} == {
        "model": "effnet", "analysed": 1, "total": 2, "models": False
    }  # fmt: skip
    assert isinstance(out["installed"], bool) and isinstance(out["fpcalc"], bool)


# --- map -----------------------------------------------------------------------------------------------------------


def mapped(capsys, monkeypatch, path, mode):
    code, out = run(capsys, monkeypatch, "map", "--settings", path, "--mode", mode)
    assert code == 0, out
    cache = json.loads((path.parent / "crate" / f"map-{mode}.json").read_text())
    return out, {p["id"]: (p["x"], p["y"]) for p in cache["points"]}


def test_project_puts_rows_in_the_unit_square_with_pca_below_umaps_neighbours():
    xy, method = audio.project(np.random.default_rng(0).normal(size=(12, 5)))
    assert method == "pca" and xy.shape == (12, 2)
    assert xy.min(0).tolist() == [0, 0] and xy.max(0).tolist() == [1, 1]
    assert audio.project(np.ones((1, 3)))[0].tolist() == [[0.5, 0.5]]
    assert audio.project(np.zeros((0, 3)))[0].shape == (0, 2)


def test_project_falls_back_to_pca_without_umap(monkeypatch):
    monkeypatch.setitem(sys.modules, "umap", None)
    X = np.random.default_rng(1).normal(size=(40, 6))
    xy, method = audio.project(X)
    assert method == "pca" and xy.shape == (40, 2) and 0 <= xy.min() and xy.max() <= 1
    assert np.array_equal(xy, audio.project(X)[0])  # stable


def test_project_uses_umap_with_a_fixed_seed():
    pytest.importorskip("umap")
    X = np.random.default_rng(2).normal(size=(40, 6))
    xy, method = audio.project(X)
    assert method == "umap" and xy.shape == (40, 2) and xy.min() == 0 and xy.max() == 1
    assert np.allclose(xy, audio.project(X)[0])


def test_map_sound_projects_every_analysed_digital_track(tmp_path, capsys, monkeypatch, embed):
    path = build(tmp_path, [{"id": f"t{n}", **({"scope": "inbox"} if n == 3 else {})} for n in range(6)])
    rng = np.random.default_rng(3)
    embed["vec"].update({f"t{n}": rng.normal(size=4).tolist() for n in range(6)})
    run(capsys, monkeypatch, "analyze", "--settings", path, "--limit", "5")
    out, points = mapped(capsys, monkeypatch, path, "sound")
    assert out == {"mode": "sound", "count": 5, "method": "pca", "cached": False}
    assert len(points) == 5 and set(points) < {f"t{n}" for n in range(6)}
    assert all(0 <= v <= 1 for xy in points.values() for v in xy)


def test_map_sound_without_analysed_tracks_is_empty(tmp_path, capsys, monkeypatch):
    out, points = mapped(capsys, monkeypatch, build(tmp_path, [{"id": "a"}]), "sound")
    assert out["count"] == 0 and points == {}


def test_map_recomputes_only_when_its_inputs_change(tmp_path, capsys, monkeypatch, embed):
    path = similar_home(tmp_path, capsys, monkeypatch, embed)
    for mode in ("sound", "tags"):
        assert mapped(capsys, monkeypatch, path, mode)[0]["cached"] is False
        assert mapped(capsys, monkeypatch, path, mode)[0]["cached"] is True
    (tmp_path / "lib" / "e.aiff").write_bytes(b"changed")
    analysed(capsys, monkeypatch, path, embed, {"e": [0, 1, 1]})
    assert mapped(capsys, monkeypatch, path, "sound")[0]["cached"] is False
    assert mapped(capsys, monkeypatch, path, "tags")[0]["cached"] is True
    rb = tmp_path / "crate" / "rekordbox.json"
    d = json.loads(rb.read_text())
    d["tracks"]["100"]["myTags"] = ["house"]  # q loses deep
    rb.write_text(json.dumps(d))
    assert mapped(capsys, monkeypatch, path, "tags")[0]["cached"] is False


def test_map_tags_includes_tagged_digital_and_vinyl_tracks(tmp_path, capsys, monkeypatch, embed):
    path = similar_home(tmp_path, capsys, monkeypatch, embed)
    out, points = mapped(capsys, monkeypatch, path, "tags")
    assert set(points) == {"q", "a", "b", "vinyl:7:A1"} and out["count"] == 4
    assert points["q"] == points["vinyl:7:A1"]  # same tags, same place
