import json

import mutagen
from conftest import ff
from mutagen.aiff import AIFF
from mutagen.flac import FLAC, Picture

from crate.cli import main


def run(capsys, *argv):
    main([str(a) for a in argv])
    return json.loads(capsys.readouterr().out)


def scan(capsys, dirs):
    tracks = run(capsys, "scan", "--inbox", dirs["inbox"], "--library", dirs["library"], "--cache", dirs["cache"])
    return {t["path"].rsplit("/", 1)[-1]: t for t in tracks}


def test_full_band_flac_is_ok(capsys, dirs, noise_wav):
    ff("-i", noise_wav, dirs["inbox"] / "a.flac")
    t = scan(capsys, dirs)["a.flac"]
    assert t["verdict"] == "ok", t
    assert t["cutoff_khz"] > 20
    assert t["codec"] == "flac"
    assert t["spectrogram_png"].endswith(".png")


def test_transcoded_128_to_320_is_suspect(capsys, dirs, noise_wav, tmp_path):
    low = tmp_path / "low.mp3"
    ff("-i", noise_wav, "-c:a", "libmp3lame", "-b:a", "128k", low)
    ff("-i", low, "-c:a", "libmp3lame", "-b:a", "320k", dirs["inbox"] / "fake.mp3")
    t = scan(capsys, dirs)["fake.mp3"]
    assert t["verdict"] == "suspect", t
    assert t["cutoff_khz"] < 17.5
    assert t["bitrate"] >= 300_000


def test_spectrum_for_suspect_and_null_for_broken(capsys, dirs, noise_wav, tmp_path):
    low = tmp_path / "low.mp3"
    ff("-i", noise_wav, "-c:a", "libmp3lame", "-b:a", "128k", low)
    ff("-i", low, "-c:a", "libmp3lame", "-b:a", "320k", dirs["inbox"] / "fake.mp3")
    (dirs["inbox"] / "junk.mp3").write_bytes(bytes(range(256)) * 40)
    tracks = scan(capsys, dirs)
    s = tracks["fake.mp3"]["spectrum"]
    assert len(s["khz"]) == len(s["db"]) <= 110
    assert s["khz"] == sorted(s["khz"])
    mid = [d for k, d in zip(s["khz"], s["db"]) if 2 <= k <= 4]
    high = [d for k, d in zip(s["khz"], s["db"]) if k > 17.5]
    assert mid and all(abs(d) < 3 for d in mid), mid
    assert high and all(d < -30 for d in high), high
    assert tracks["junk.mp3"]["spectrum"] is None


def test_genuine_320_mp3_is_ok(capsys, dirs, noise_wav):
    ff("-i", noise_wav, "-c:a", "libmp3lame", "-b:a", "320k", dirs["inbox"] / "real.mp3")
    t = scan(capsys, dirs)["real.mp3"]
    assert t["verdict"] == "ok", t
    assert t["cutoff_khz"] >= 19


def test_garbage_mp3_is_broken(capsys, dirs):
    (dirs["inbox"] / "junk.mp3").write_bytes(bytes(range(256)) * 40)
    t = scan(capsys, dirs)["junk.mp3"]
    assert t["verdict"] == "broken", t
    assert t["reason"]


def test_filename_fallback_and_duplicate(capsys, dirs, noise_wav):
    ff("-i", noise_wav, "-t", "5", dirs["inbox"] / "Some Artist - Some Track.flac")
    ff("-i", noise_wav, "-t", "5", dirs["library"] / "some artist - SOME TRACK.wav")
    t = scan(capsys, dirs)["Some Artist - Some Track.flac"]
    assert t["tags"]["artist"] == "Some Artist"
    assert t["tags"]["title"] == "Some Track"
    assert t["duplicate_of"].endswith("some artist - SOME TRACK.wav")


def test_apply_moves_ok_to_library_and_suspect_to_quarantine(capsys, dirs, noise_wav, tmp_path):
    good = dirs["inbox"] / "good.flac"
    ff("-i", noise_wav, "-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", "24", good)
    flac = FLAC(good)
    pic = Picture()
    pic.type, pic.mime, pic.data = 3, "image/png", b"\x89PNG fake"
    flac.add_picture(pic)
    flac.save()
    bad = dirs["inbox"] / "bad.mp3"
    bad.write_bytes(b"pretend suspect")

    plan = tmp_path / "plan.json"
    plan.write_text(
        json.dumps(
            [
                {
                    "path": str(good),
                    "action": "library",
                    "artist": "DJ A/B",
                    "title": "Tune",
                    "genre": "Techno",
                    "label": "Lbl",
                    "year": "2024",
                },
                {"path": str(bad), "action": "quarantine"},
            ]
        )
    )
    results = run(
        capsys,
        "apply",
        "--plan",
        plan,
        "--inbox",
        dirs["inbox"],
        "--library",
        dirs["library"],
        "--quarantine",
        dirs["quarantine"],
    )

    dest = dirs["library"] / "DJ A_B - Tune.aiff"
    assert [r["status"] for r in results] == ["ok", "ok"], results
    assert results[0]["dest"] == str(dest)
    assert dest.exists() and not good.exists()
    tags = AIFF(dest).tags
    assert str(tags["TPE1"]) == "DJ A/B"
    assert str(tags["TIT2"]) == "Tune"
    assert str(tags["TCON"]) == "Techno"
    assert str(tags["TPUB"]) == "Lbl"
    assert str(tags["TDRC"]) == "2024"
    assert tags.getall("APIC")[0].data == b"\x89PNG fake"
    assert mutagen.File(dest).info.bits_per_sample == 24
    assert (dirs["quarantine"] / "bad.mp3").read_bytes() == b"pretend suspect"
    assert not bad.exists()


def test_apply_refuses_source_outside_inbox(capsys, dirs, tmp_path):
    outside = tmp_path / "outside.mp3"
    outside.write_bytes(b"x")
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps([{"path": str(outside), "action": "quarantine"}]))
    results = run(
        capsys,
        "apply",
        "--plan",
        plan,
        "--inbox",
        dirs["inbox"],
        "--library",
        dirs["library"],
        "--quarantine",
        dirs["quarantine"],
    )
    assert results[0]["status"] == "error"
    assert outside.exists()


def test_apply_does_not_overwrite(capsys, dirs, noise_wav, tmp_path):
    (dirs["library"] / "A - T.aiff").write_bytes(b"existing")
    src = dirs["inbox"] / "x.aiff"
    ff("-i", noise_wav, "-t", "2", src)
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps([{"path": str(src), "action": "library", "artist": "A", "title": "T", "genre": ""}]))
    results = run(
        capsys,
        "apply",
        "--plan",
        plan,
        "--inbox",
        dirs["inbox"],
        "--library",
        dirs["library"],
        "--quarantine",
        dirs["quarantine"],
    )
    assert results[0]["dest"] == str(dirs["library"] / "A - T (2).aiff"), results
    assert (dirs["library"] / "A - T.aiff").read_bytes() == b"existing"


def test_mp3_with_a_few_corrupt_bytes_is_not_broken(capsys, dirs, noise_wav, tmp_path):
    clean = tmp_path / "clean.mp3"
    ff("-i", noise_wav, "-c:a", "libmp3lame", "-b:a", "320k", clean)
    data = clean.read_bytes()
    mid = len(data) // 2
    # 100 spliced bytes make ffmpeg log "Header missing" for one frame, exit code 0
    (dirs["inbox"] / "glitch.mp3").write_bytes(data[:mid] + bytes(range(100)) + data[mid:])
    t = scan(capsys, dirs)["glitch.mp3"]
    assert t["verdict"] in ("ok", "suspect"), t


def test_silent_flac_is_broken(capsys, dirs):
    ff("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "30", dirs["inbox"] / "silent.flac")
    t = scan(capsys, dirs)["silent.flac"]
    assert t["verdict"] == "broken", t
    assert t["reason"] == "no audio decoded or silent"


def test_apply_null_artist_keeps_source_artist(capsys, dirs, noise_wav, tmp_path):
    src = dirs["inbox"] / "src.flac"
    ff("-i", noise_wav, "-t", "2", "-metadata", "artist=Source Artist", src)
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps([{"path": str(src), "action": "library", "artist": None, "title": "T", "genre": "G"}]))
    results = run(
        capsys,
        "apply",
        "--plan",
        plan,
        "--inbox",
        dirs["inbox"],
        "--library",
        dirs["library"],
        "--quarantine",
        dirs["quarantine"],
    )
    dest = dirs["library"] / "Source Artist - T.aiff"
    assert results[0]["dest"] == str(dest), results
    assert str(AIFF(dest).tags["TPE1"]) == "Source Artist"


def test_scan_state_merge_keeps_answers_on_rescan(capsys, dirs, noise_wav, tmp_path):
    state = tmp_path / "state.json"
    ff("-i", noise_wav, "-t", "3", "-metadata", "genre=Techno", dirs["inbox"] / "A - One.flac")
    ff("-i", noise_wav, "-t", "3", dirs["inbox"] / "B - Two.flac")
    argv = ("scan", "--inbox", dirs["inbox"], "--library", dirs["library"], "--cache", dirs["cache"], "--state", state)
    run(capsys, *argv)
    tracks = json.loads(state.read_text())["tracks"]
    one = next(t for t in tracks.values() if t["file"] == "A - One.flac")
    assert one["status"] == "proposed"
    assert (one["artist"], one["title"], one["verdict"]) == ("A", "One", "ok")
    assert one["format"] == "FLAC 16/44.1"
    assert one["cutoffKhz"] > 20 and one["spectrum"]["khz"]
    assert one["spectrogram_png"].endswith(".png")
    assert one["proposal"]["genre"] == "Techno"
    assert one["proposal"]["dest"] == str(dirs["library"] / "A - One.aiff")

    s = json.loads(state.read_text())
    s["tracks"][one["id"]].update(answer="edit", edit={"genre": "House"}, note="n", proposal={"genre": "X"})
    gone = next(t for t in s["tracks"].values() if t["file"] == "B - Two.flac")
    s["tracks"]["applied1"] = {"id": "applied1", "status": "applied", "file": "old.flac"}
    state.write_text(json.dumps(s))
    (dirs["inbox"] / "B - Two.flac").unlink()
    run(capsys, *argv)

    tracks = json.loads(state.read_text())["tracks"]
    kept = tracks[one["id"]]
    assert (kept["answer"], kept["edit"], kept["note"], kept["proposal"]) == (
        "edit",
        {"genre": "House"},
        "n",
        {"genre": "X"},
    )
    assert kept["cutoffKhz"] > 20
    assert gone["id"] not in tracks
    assert "applied1" in tracks
