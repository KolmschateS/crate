import subprocess

from crate import scan, sort


def test_every_ffmpeg_and_ffprobe_call_reads_only_local_files(monkeypatch, noise_wav, tmp_path):
    calls = []
    real = subprocess.run

    def spy(args, *a, **kw):
        calls.append(list(args))
        return real(args, *a, **kw)

    monkeypatch.setattr(subprocess, "run", spy)
    info = scan.probe(noise_wav)
    scan.decode_errors(noise_wav)
    scan.cutoff_khz(noise_wav, info["duration"], info["sample_rate"])
    scan.spectrogram(noise_wav, tmp_path)
    sort.convert(noise_wav, tmp_path / "out.aiff")
    tools = [c for c in calls if c[0] in ("ffmpeg", "ffprobe")]
    assert len(tools) == 8  # probe, decode, 3 cutoff segments, spectrogram, convert and its probe
    for c in tools:
        w = c.index("-protocol_whitelist")
        assert c[w + 1] == "file"
        assert w < c.index(str(noise_wav))
