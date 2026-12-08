import io
import json
import subprocess
from urllib.parse import parse_qs, urlparse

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


@pytest.fixture(autouse=True)
def home(tmp_path_factory, monkeypatch):
    """Tests never touch the real home: ~ (Downloads, Music) and the Trash point to a scratch folder."""
    h = tmp_path_factory.mktemp("home")
    (h / ".Trash").mkdir()
    monkeypatch.setenv("HOME", str(h))
    monkeypatch.setattr("crate.bandcamp.TRASH", h / ".Trash")
    return h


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
