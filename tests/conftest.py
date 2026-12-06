import subprocess

import pytest


def ff(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True)


@pytest.fixture(scope="session")
def noise_wav(tmp_path_factory):
    path = tmp_path_factory.mktemp("src") / "noise.wav"
    ff("-f", "lavfi", "-i", "anoisesrc=color=white:amplitude=0.3:duration=20:sample_rate=44100", "-ac", "2", path)
    return path


@pytest.fixture
def dirs(tmp_path):
    d = {k: tmp_path / k for k in ("inbox", "library", "quarantine", "cache")}
    for p in d.values():
        p.mkdir()
    return d
