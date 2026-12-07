"""crate bandcamp-cookie, bandcamp-sync and bandcamp-download against a fake Bandcamp (no live calls)."""

import html
import io
import itertools
import json
import unicodedata
import urllib.error
import zipfile
from urllib.parse import urlsplit

import pytest

from crate import bandcamp, settings
from crate.cli import main

COOKIE = "7%09s3cretSig%09%7B%22id%22%3A42%7D"
FAN = "https://bandcamp.com/somefan"
API = "https://bandcamp.com/api/fancollection/1/collection_items"
REDOWNLOAD = "https://bandcamp.com/download"
AIFF = "https://p4.bcbits.com/download/album/abc/aiff-lossless/1"
STAT = "https://p4.bcbits.com/statdownload/album/abc/aiff-lossless/1"
FILE = "https://p4.bcbits.com/ready/the-ep.zip"


def blob_page(blob, attr='id="pagedata" data-blob'):
    return f'<html><div {attr}="{html.escape(json.dumps(blob))}"></div></html>'.encode()


def item(kind, tid, artist, title, sale, token, **extra):
    return {
        "item_type": "album" if kind == "a" else "track", "tralbum_type": kind, "tralbum_id": tid, "item_id": tid,
        "band_name": artist, "item_title": title, "item_url": f"https://x.bandcamp.com/{tid}", "item_art_id": 99,
        "sale_item_type": "p", "sale_item_id": sale, "purchased": "04 Dec 2026 23:46:16 GMT",
        "download_available": True, "token": token, **extra,
    }  # fmt: skip


PAGE1 = {
    "items": [
        item("a", 1, "Some Artist", "The EP", 11, "300:1:a::"),
        item("t", 2, "Other", "Lone Track", 12, "200:2:t::"),
        item("a", 5, "Shop", "Vinyl Only", 15, "150:5:a::", download_available=False),
    ],
    "more_available": True,
    "tracklists": {
        "a1": [{"title": "Intro", "artist": "Some Artist"}, {"title": "Deep Tune", "artist": "Some Artist"}],
        "t2": [{"title": "Lone Track", "artist": "Other"}],
    },
    "redownload_urls": {},
}
PAGE2 = {
    "items": [item("a", 3, "Various", "Comp", 13, "100:3:a::")],
    "more_available": False,
    "tracklists": {},
    "redownload_urls": {},
}
ALBUM3 = blob_page({"artist": "Various", "trackinfo": [{"title": "Cool Act - Banger", "artist": None}]}, "data-tralbum")


def with_links(page, links):
    return {**page, "redownload_urls": links}


@pytest.fixture
def cfg(tmp_path):
    s = {k: str(tmp_path / k) for k in ("library", "quarantine", "cache")}
    s.update(sources=[str(tmp_path / "src")], state=str(tmp_path / "state.json"), libraryIndex=str(tmp_path / "i.json"))
    s.update(bandcamp=str(tmp_path / "bc"), bandcampFan="somefan")
    (tmp_path / "settings.json").write_text(json.dumps(s))
    return {
        "file": tmp_path / "settings.json",
        "dir": tmp_path,
        "cookie": tmp_path / "bandcamp-cookie",
        "index": tmp_path / "bandcamp.json",
        "bc": tmp_path / "bc",
    }


@pytest.fixture
def web(monkeypatch):
    """Fake Bandcamp: routes[url without query] is bytes or a dict (JSON), or a list served in turn."""
    fake = {"routes": {}, "requests": [], "clock": [0.0], "sleeps": []}

    def urlopen(req, timeout=None):
        u = urlsplit(req.full_url)
        url = f"{u.scheme}://{u.netloc}{u.path}"
        body = json.loads(req.data) if req.data else None
        fake["requests"].append({"t": fake["clock"][0], "url": url, "body": body, "headers": dict(req.header_items())})
        r = fake["routes"][url]
        if isinstance(r, list):
            r = r.pop(0)
        if isinstance(r, Exception):
            raise r
        return io.BytesIO(r if isinstance(r, bytes) else json.dumps(r).encode())

    def sleep(s):
        fake["sleeps"].append(s)
        fake["clock"][0] += s

    monkeypatch.setattr("crate.bandcamp.urlopen", urlopen)
    monkeypatch.setattr("crate.bandcamp.sleep", sleep)
    monkeypatch.setattr("crate.bandcamp.monotonic", lambda: fake["clock"][0])
    return fake


def run(capsys, monkeypatch, cfg, *argv, stdin=None):
    if stdin is not None:
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    rc = main([argv[0], "--settings", str(cfg["file"]), *argv[1:]])
    out, err = capsys.readouterr()
    return rc, json.loads(out), err


def library(cfg, *pairs):
    tracks = {f"l{i}": {"artist": a, "title": t} for i, (a, t) in enumerate(pairs)}
    (cfg["dir"] / "i.json").write_text(json.dumps({"tracks": tracks}))


def public_routes(web):
    web["routes"] = {FAN: blob_page({"fan_data": {"fan_id": 42}, "collection_data": {"item_count": 3}}),
                     API: [PAGE1, PAGE2], "https://x.bandcamp.com/3": ALBUM3}  # fmt: skip


def test_cookie_set_status_clear_with_600_perms_and_never_printed(capsys, monkeypatch, cfg):
    assert run(capsys, monkeypatch, cfg, "bandcamp-cookie", "--status")[1] == {"set": False}

    rc, out, err = run(capsys, monkeypatch, cfg, "bandcamp-cookie", "--set", stdin=COOKIE + "\n")

    assert rc == 0 and COOKIE not in json.dumps(out) + err
    assert cfg["cookie"].read_text() == COOKIE
    assert cfg["cookie"].stat().st_mode & 0o777 == 0o600
    assert run(capsys, monkeypatch, cfg, "bandcamp-cookie", "--status")[1] == {"set": True}
    run(capsys, monkeypatch, cfg, "bandcamp-cookie", "--clear")
    assert not cfg["cookie"].exists()


def test_sync_pages_the_public_collection_politely(capsys, monkeypatch, cfg, web):
    public_routes(web)
    busy = urllib.error.HTTPError("u", 429, "Too Many Requests", {"Retry-After": "5"}, None)
    web["routes"][API].insert(1, busy)

    rc, out, err = run(capsys, monkeypatch, cfg, "bandcamp-sync")

    assert rc == 0, out
    api = [r for r in web["requests"] if r["url"] == API]
    assert api[0]["body"]["fan_id"] == 42 and api[0]["body"]["older_than_token"].endswith("::a::")
    assert api[-1]["body"]["older_than_token"] == "150:5:a::"
    assert 5 in web["sleeps"]
    times = [r["t"] for r in web["requests"]]
    assert all(b - a >= 1.0 for a, b in itertools.pairwise(times)), times
    assert all("Mozilla/5.0" in r["headers"]["User-agent"] and "Cookie" not in r["headers"] for r in web["requests"])
    data = json.loads(cfg["index"].read_text())
    assert data["fan"] == "somefan" and set(data["items"]) == {"a1", "t2", "a3"}  # vinyl-only a5 has no download
    assert data["items"]["a1"] == {
        "artist": "Some Artist", "title": "The EP", "type": "album", "url": "https://x.bandcamp.com/1",
        "purchased": "2026-12-04T23:46:16+00:00", "art": "https://f4.bcbits.com/img/a99_3.jpg", "status": "missing",
        "tracks": [["Some Artist", "Intro"], ["Some Artist", "Deep Tune"]],
    }  # fmt: skip
    assert '"event": "progress"' in err
    assert out["total"] == 3 and out["missing"] == 3


def test_sync_status_matches_library_and_downloads(capsys, monkeypatch, cfg, web):
    public_routes(web)
    library(cfg, (unicodedata.normalize("NFD", "SOME ARTIST"), "deep tune!"), ("Cool Act", "Banger"))
    cfg["index"].write_text(json.dumps({"downloads": {"t2": {"at": "x", "folder": "/f"}}, "items": {}}))

    out = run(capsys, monkeypatch, cfg, "bandcamp-sync")[1]

    items = json.loads(cfg["index"].read_text())["items"]
    assert {k: v["status"] for k, v in items.items()} == {"a1": "in_library", "t2": "downloaded", "a3": "in_library"}
    assert out == {**out, "total": 3, "inLibrary": 2, "downloaded": 1, "missing": 0}


def test_sync_reuses_cached_album_tracklists(capsys, monkeypatch, cfg, web):
    public_routes(web)
    run(capsys, monkeypatch, cfg, "bandcamp-sync")
    web["routes"][API] = [PAGE1, PAGE2]
    web["requests"].clear()

    run(capsys, monkeypatch, cfg, "bandcamp-sync")

    assert "https://x.bandcamp.com/3" not in [r["url"] for r in web["requests"]]
    assert json.loads(cfg["index"].read_text())["items"]["a3"]["tracks"] == [["Various", "Cool Act - Banger"]]


def test_sync_with_cookie_stores_redownload_links_and_sends_cookie_only_to_bandcamp(capsys, monkeypatch, cfg, web):
    public_routes(web)
    web["routes"][API] = [with_links(PAGE1, {"p11": REDOWNLOAD + "?id=11"}), PAGE2]
    cfg["cookie"].write_text(COOKIE)

    run(capsys, monkeypatch, cfg, "bandcamp-sync")

    assert json.loads(cfg["index"].read_text())["items"]["a1"]["redownload"] == REDOWNLOAD + "?id=11"
    sent = [r for r in web["requests"] if "Cookie" in r["headers"]]
    assert sent and all(r["headers"]["Cookie"] == f"identity={COOKIE}" for r in sent)
    assert all(urlsplit(r["url"]).hostname.endswith("bandcamp.com") for r in sent)


def test_sync_without_fan_errors(capsys, monkeypatch, cfg, web):
    s = json.loads(cfg["file"].read_text())
    cfg["file"].write_text(json.dumps({**s, "bandcampFan": ""}))
    assert run(capsys, monkeypatch, cfg, "bandcamp-sync")[:2] == (
        1,
        {"error": "Add your Bandcamp username in Settings"},
    )


def test_sync_says_when_bandcamp_returns_no_fan_data(capsys, monkeypatch, cfg, web):
    web["routes"] = {FAN: b"<html>bot check</html>"}
    rc, out, _ = run(capsys, monkeypatch, cfg, "bandcamp-sync")
    assert rc == 1 and "blocking automated requests" in out["error"]


def test_download_without_cookie_errors(capsys, monkeypatch, cfg, web):
    rc, out, _ = run(capsys, monkeypatch, cfg, "bandcamp-download", "--missing")
    assert (rc, out) == (1, {"error": "Add your Bandcamp cookie in Settings"})
    assert web["requests"] == []


def download_routes(web, file_body):
    public_routes(web)
    web["routes"][API] = [with_links(PAGE1, {"p11": REDOWNLOAD + "?id=11", "p12": REDOWNLOAD + "?id=12"}), PAGE2]
    downloads = {
        "mp3-320": {"url": "https://p4.bcbits.com/download/album/abc/mp3-320/1"},
        "aiff-lossless": {"url": AIFF},
    }
    web["routes"][REDOWNLOAD] = blob_page({"digital_items": [{"item_id": 1, "downloads": downloads}]})
    web["routes"][STAT] = [
        b'{"result":"err","retry_url":null}',
        b'{"result":"ok","download_url":"' + FILE.encode() + b'"}',
    ]
    web["routes"][FILE] = file_body


def fixture_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Some Artist - The EP - 01 Intro.aiff", b"FORM-intro")
        z.writestr("cover.jpg", b"jpg")
        z.writestr("../escape.aiff", b"evil")
    return buf.getvalue()


def test_download_album_picks_aiff_polls_and_extracts_zip(capsys, monkeypatch, cfg, web):
    download_routes(web, fixture_zip())
    cfg["cookie"].write_text(COOKIE)

    rc, out, err = run(capsys, monkeypatch, cfg, "bandcamp-download", "--key", "a1")

    assert rc == 0, out
    folder = cfg["bc"] / "Some Artist - The EP"
    assert sorted(p.name for p in folder.iterdir()) == [
        "Some Artist - The EP - 01 Intro.aiff",
        "cover.jpg",
        "escape.aiff",
    ]
    assert not (cfg["bc"] / "escape.aiff").exists()
    urls = [r["url"] for r in web["requests"]]
    assert urls.count(STAT) == 2 and FILE in urls and "mp3-320" not in " ".join(urls)
    assert all("Cookie" not in r["headers"] for r in web["requests"] if "bcbits.com" in r["url"])
    data = json.loads(cfg["index"].read_text())
    assert data["downloads"]["a1"]["folder"] == str(folder) and data["items"]["a1"]["status"] == "downloaded"
    assert out == {"downloaded": 1, "failed": []}
    assert COOKIE not in json.dumps(out) + err and '"event": "progress"' in err


def test_download_track_saves_single_file(capsys, monkeypatch, cfg, web):
    download_routes(web, b"FORM-aiff-bytes")
    cfg["cookie"].write_text(COOKIE)

    run(capsys, monkeypatch, cfg, "bandcamp-download", "--key", "t2")

    assert (cfg["bc"] / "Other - Lone Track" / "Other - Lone Track.aiff").read_bytes() == b"FORM-aiff-bytes"


def test_download_missing_skips_items_in_library(capsys, monkeypatch, cfg, web):
    download_routes(web, b"FORM")
    library(cfg, ("Some Artist", "Deep Tune"), ("Cool Act", "Banger"))
    cfg["cookie"].write_text(COOKIE)

    out = run(capsys, monkeypatch, cfg, "bandcamp-download", "--missing")[1]

    assert out == {"downloaded": 1, "failed": []}
    assert [p.name for p in cfg["bc"].iterdir()] == ["Other - Lone Track"]


def test_download_with_expired_cookie_says_so(capsys, monkeypatch, cfg, web):
    public_routes(web)  # a logged-out collection has no redownload links
    cfg["cookie"].write_text(COOKIE)

    rc, out, _ = run(capsys, monkeypatch, cfg, "bandcamp-download", "--missing")

    assert rc == 1 and "expired" in out["error"]


def test_settings_add_bandcamp_folder_and_source_once(tmp_path):
    f = tmp_path / "settings.json"
    f.write_text(json.dumps({"sources": ["~/Mine"]}))

    s = settings.load(f)

    saved = json.loads(f.read_text())
    assert (
        saved["sources"] == ["~/Mine", "~/Music/Crate/Bandcamp", "~/Music/Crate/Imports"]
        and saved["bandcamp"] == "~/Music/Crate/Bandcamp"
    )
    assert s["bandcamp"] == settings.expand("~/Music/Crate/Bandcamp") and s["bandcamp"] in s["sources"]
    f.write_text(json.dumps({**saved, "sources": ["~/Mine"]}))  # the user removed it again: keep it removed
    assert settings.load(f)["sources"] == [settings.expand("~/Mine")]


def test_download_keeps_zip_entries_with_the_same_name(capsys, monkeypatch, cfg, web):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("cd1/01 Intro.aiff", b"one")
        z.writestr("cd2/01 Intro.aiff", b"two")
    download_routes(web, buf.getvalue())
    cfg["cookie"].write_text(COOKIE)

    run(capsys, monkeypatch, cfg, "bandcamp-download", "--key", "a1")

    folder = cfg["bc"] / "Some Artist - The EP"
    assert sorted((p.name, p.read_bytes()) for p in folder.iterdir()) == [
        ("01 Intro (2).aiff", b"two"),
        ("01 Intro.aiff", b"one"),
    ]


@pytest.mark.parametrize(
    ("to", "kept"),
    [("https://p4.bcbits.com/x", False), ("https://evilbandcamp.com/x", False), ("https://x.bandcamp.com/y", True)],
)
def test_redirects_carry_the_cookie_only_to_bandcamp(to, kept):
    from urllib.request import Request

    req = Request("https://bandcamp.com/download", headers={"Cookie": "identity=x"})
    new = bandcamp.BandcampRedirects().redirect_request(req, io.BytesIO(), 302, "Found", {}, to)
    assert new.has_header("Cookie") is kept
    assert any(isinstance(h, bandcamp.BandcampRedirects) for h in bandcamp.urlopen.__self__.handlers)


@pytest.mark.parametrize("families", [{"house": {"color": "Mauve", "symbol": "▲"}}, [{"name": "house"}]])
def test_settings_refuse_family_colours_rekordbox_does_not_have(tmp_path, capsys, families):
    f = tmp_path / "settings.json"
    f.write_text(json.dumps({"bandcamp": "~/bc", "families": families}))
    with pytest.raises(SystemExit) as e:
        settings.load(f)
    assert e.value.code == 1
    err = json.loads(capsys.readouterr().out)["error"]
    assert "families" in err and "Pink, Red, Orange, Yellow, Green, Aqua, Blue, Purple" in err
