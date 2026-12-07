"""Bandcamp purchases: the public collection, its status against the library, and AIFF downloads into the inbox.
Bandcamp has no fan API; this uses the endpoints its own fan page uses. The identity cookie is sent only to
bandcamp.com and never printed."""

import html
import json
import os
import re
import shutil
import sys
import unicodedata
import urllib.error
import zipfile
import zlib
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path
from time import monotonic, sleep, time
from urllib.parse import urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from crate.discogs import norm
from crate.sort import safe, unique
from crate.state import save

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
API = "https://bandcamp.com/api/fancollection/1/collection_items"
PAGEDATA = r'id="pagedata"\s+data-blob="([^"]*)"'
TRALBUM = r'data-tralbum="([^"]*)"'
MIN_INTERVAL = 1.0  # <= 1 request per second
MAX_TRIES = 4
PAGE = 100
POLLS, POLL_WAIT = 40, 3  # ~2 minutes for Bandcamp to prepare a download
FORMAT = "aiff-lossless"
NO_COOKIE = "Add your Bandcamp cookie in Settings"
EXPIRED = "Your Bandcamp cookie has expired: paste a fresh one in Settings"
FAILED = (OSError, ValueError, KeyError, TypeError)  # OSError covers URLError and timeouts
KEEP = {".aiff", ".aif", ".flac", ".wav", ".mp3", ".m4a", ".ogg", ".opus", ".jpg", ".png"}  # what a zip gives up
MAX_UNZIP = 4 << 30  # bytes unpacked per zip
TRASH = Path.home() / ".Trash"


class BandcampError(Exception):
    pass


class Expired(BandcampError):
    pass


# corrupt, truncated, encrypted (RuntimeError), unsupported compression, too big or unreadable
UNZIP_FAILED = (BandcampError, zipfile.BadZipFile, OSError, EOFError, RuntimeError, NotImplementedError, zlib.error)


def cookie_path(settings_path):
    return Path(settings_path).expanduser().parent / "bandcamp-cookie"


def index_path(cfg):
    return cfg["state"].parent / "bandcamp.json"


def is_bandcamp(url):
    host = urlsplit(url).hostname or ""
    return host == "bandcamp.com" or host.endswith(".bandcamp.com")


class BandcampRedirects(HTTPRedirectHandler):
    """Follows redirects, but the identity cookie never leaves bandcamp.com."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and not is_bandcamp(newurl):
            new.remove_header("Cookie")
        return new


urlopen = build_opener(BandcampRedirects).open


class Client:
    def __init__(self, cookie=None):
        self.cookie, self.last = cookie, None

    def open(self, url, body=None):
        headers = {"User-Agent": UA}
        if self.cookie and is_bandcamp(url):
            headers["Cookie"] = f"identity={self.cookie}"
        if body is not None:
            headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode() if body is not None else None
        for attempt in range(MAX_TRIES):
            if self.last is not None and (wait := MIN_INTERVAL - (monotonic() - self.last)) > 0:
                sleep(wait)
            self.last = monotonic()
            try:
                return urlopen(Request(url, data=data, headers=headers), timeout=60)
            except urllib.error.HTTPError as e:
                if e.code != 429 or attempt == MAX_TRIES - 1:
                    raise
                after = str(e.headers.get("Retry-After") or "60")
                sleep(float(after) if after.isdigit() else 60)

    def text(self, url):
        with self.open(url) as r:
            return r.read().decode("utf-8", "replace")

    def json(self, url, body):
        with self.open(url, body) as r:
            return json.load(r)


def progress(done, total, file=""):
    line = {"event": "progress", "done": done, "total": total, "file": file}
    print(json.dumps(line, ensure_ascii=False), file=sys.stderr, flush=True)


def blob(page, pattern):
    m = re.search(pattern, page)
    return json.loads(html.unescape(m.group(1))) if m else None


def nk(s):
    return norm(unicodedata.normalize("NFC", s or ""))


def keys(artist, title):
    """Match keys for one track; also "Artist - Title" titles, as on many compilations."""
    out = {(nk(artist), nk(title))}
    if " - " in (title or ""):
        left, right = title.split(" - ", 1)
        out.add((nk(left), nk(right)))
    return out


def library_keys(cfg):
    path = cfg["libraryIndex"]
    tracks = json.loads(path.read_text())["tracks"] if path.exists() else {}
    return {(nk(t.get("artist")), nk(t.get("title"))) for t in tracks.values()}


def status(key, tracks, lib, downloads):
    if any(keys(a, t) & lib for a, t in tracks):
        return "in_library"
    return "downloaded" if key in downloads else "missing"


def album_tracks(client, it):
    try:
        t = blob(client.text(it["item_url"]), TRALBUM) or {}
    except urllib.error.HTTPError:
        return []
    return [[x.get("artist") or t.get("artist") or it["band_name"], x["title"]] for x in t.get("trackinfo") or []]


def load(path):
    data = json.loads(path.read_text()) if path.exists() else {}
    return {"items": data.get("items") or {}, "downloads": data.get("downloads") or {}}


def sync(cfg, cookie=None):
    fan = cfg["bandcampFan"]
    if not fan:
        return {"error": "Add your Bandcamp username in Settings"}
    path, client = index_path(cfg), Client(cookie)
    old = load(path)
    lib = library_keys(cfg)
    items, token, seen, links = {}, f"{int(time())}::a::", 0, 0
    try:
        page = blob(client.text(f"https://bandcamp.com/{fan}"), PAGEDATA)
        if not page:
            return {
                "error": f"Bandcamp sent no collection for {fan}: check the username, "
                "or Bandcamp is blocking automated requests right now"
            }
        fan_id, total = page["fan_data"]["fan_id"], page["collection_data"]["item_count"]
        while True:
            d = client.json(API, {"fan_id": fan_id, "older_than_token": token, "count": PAGE})
            for it in d["items"]:
                seen += 1
                token = it.get("token") or token
                if not it.get("download_available"):  # physical-only purchase
                    continue
                k = f"{it['tralbum_type']}{it['tralbum_id']}"
                tl = (d.get("tracklists") or {}).get(k)
                if tl:
                    tracks = [[t.get("artist") or it["band_name"], t["title"]] for t in tl]
                elif it["tralbum_type"] == "t":
                    tracks = [[it["band_name"], it["item_title"]]]
                else:
                    tracks = old["items"].get(k, {}).get("tracks") or album_tracks(client, it)
                art = it.get("item_art_id")
                items[k] = {
                    "artist": it["band_name"],
                    "title": it["item_title"],
                    "type": "album" if it["tralbum_type"] == "a" else "track",
                    "url": it.get("item_url"),
                    "purchased": parsedate_to_datetime(it["purchased"]).isoformat() if it.get("purchased") else None,
                    "art": f"https://f4.bcbits.com/img/a{art}_3.jpg" if art else None,
                    "status": status(k, tracks, lib, old["downloads"]),
                    "tracks": tracks,
                }
                if link := (d.get("redownload_urls") or {}).get(f"{it['sale_item_type']}{it['sale_item_id']}"):
                    items[k]["redownload"] = link
                    links += 1
            progress(seen, total)
            if not d.get("more_available") or not d["items"]:
                break
    except urllib.error.HTTPError as e:
        return {"error": f"Bandcamp HTTP {e.code}"}
    except FAILED:
        return {"error": "Bandcamp request failed"}
    updated = datetime.now(UTC).isoformat(timespec="seconds")
    save(path, {"updatedAt": updated, "fan": fan, "items": items, "downloads": old["downloads"]})
    if cookie and items and not links:
        return {"error": EXPIRED}
    counts = [v["status"] for v in items.values()]
    return {
        "ok": True,
        "total": len(items),
        "inLibrary": counts.count("in_library"),
        "downloaded": counts.count("downloaded"),
        "missing": counts.count("missing"),
        "updatedAt": updated,
    }


def ready_url(client, url):
    """Poll Bandcamp's statdownload URL until the file is prepared; returns the URL to download."""
    u = urlsplit(url)
    stat = urlunsplit(u._replace(path=u.path.replace("/download/", "/statdownload/", 1)))
    for _ in range(POLLS):
        body = client.text(stat)
        if m := re.search(r'"download_url"\s*:\s*"([^"]+)"', body):
            ready = m.group(1).replace("\\/", "/")
            return "https:" + ready if ready.startswith("//") else ready
        if re.search(r"""result['"]?\s*:\s*['"]ok['"]""", body):
            return url
        sleep(POLL_WAIT)
    raise BandcampError("Bandcamp is still preparing this download; try again later")


def fetch(client, key, it, root):
    if not it.get("redownload"):
        raise BandcampError("No download link for this purchase")
    digital = (blob(client.text(it["redownload"]), PAGEDATA) or {}).get("digital_items")
    if not digital:
        raise Expired(EXPIRED)
    chosen = next((d for d in digital if str(d.get("item_id")) == key[1:]), digital[0])
    formats = chosen.get("downloads") or {}
    if FORMAT not in formats:
        raise BandcampError("Bandcamp offers no AIFF download for this purchase")
    url = ready_url(client, formats[FORMAT]["url"])
    folder = root / safe(f"{it['artist']} - {it['title']}")
    folder.mkdir(parents=True, exist_ok=True)
    part = folder / ".download.part"
    with client.open(url) as r, open(part, "wb") as f:
        shutil.copyfileobj(r, f)
    if not zipfile.is_zipfile(part):  # a single track
        part.replace(folder / f"{folder.name}.aiff")
        return folder
    with zipfile.ZipFile(part) as z:
        extract(z, folder)
    part.unlink()
    return folder


def extract(z, folder):
    """Audio and artwork from zip `z`, flat into `folder` (never outside it); hidden files, __MACOSX and anything else
    stay behind. Returns the files written."""
    keep = []
    for m in z.infolist():
        p = Path(m.filename)
        name = safe(p.name)
        hidden = p.name.startswith(".") or "__MACOSX" in p.parts
        if name and not m.is_dir() and not hidden and Path(name).suffix.lower() in KEEP:
            keep.append((m, name))
    if not keep:
        raise BandcampError("No audio in zip")
    if sum(m.file_size for m, _ in keep) > MAX_UNZIP:
        raise BandcampError(f"Zip unpacks to more than {MAX_UNZIP >> 30} GiB")
    folder.mkdir(parents=True, exist_ok=True)
    written = []
    for m, name in keep:
        with z.open(m) as src, open(dest := unique(folder / name), "wb") as dst:
            shutil.copyfileobj(src, dst)
        written.append(dest)
    return written


def unzip(roots):
    """Unpacks every zip under `roots` (hidden folders skipped) into a folder beside it, then moves the zip to the
    Trash. A zip that fails stays where it is, without a half-filled folder."""
    zips = [
        p for r in roots for p in sorted(r.rglob("*.zip")) if not any(s.startswith(".") for s in p.relative_to(r).parts)
    ]
    done, errors = 0, []
    for i, path in enumerate(zips, 1):
        folder = unique(path.with_suffix(""))
        try:
            with zipfile.ZipFile(path) as z:
                files = extract(z, folder)
            mtime = path.stat().st_mtime  # scan skips files younger than 30 s; these are as old as the download
            for f in files:
                os.utime(f, (mtime, mtime))
            shutil.move(path, unique(TRASH / path.name))
            done += 1
        except UNZIP_FAILED as e:  # a bad zip must not stop the scan
            shutil.rmtree(folder, ignore_errors=True)
            errors.append({"file": str(path), "error": str(e) or type(e).__name__})
        progress(i, len(zips), path.name)
    return {"unzipped": done, "zipErrors": errors}


def download(cfg, cookie, key=None):
    out = sync(cfg, cookie)
    if "error" in out:
        return out
    path = index_path(cfg)
    data = json.loads(path.read_text())
    if key is not None and key not in data["items"]:
        return {"error": f"Unknown Bandcamp purchase: {key}"}
    todo = [key] if key else [k for k, v in data["items"].items() if v["status"] == "missing"]
    client, done, failed = Client(cookie), 0, []
    for i, k in enumerate(todo, 1):
        it = data["items"][k]
        try:
            folder = fetch(client, k, it, cfg["bandcamp"])
        except Expired as e:
            return {"error": str(e), "downloaded": done, "failed": failed}
        except urllib.error.HTTPError as e:
            failed.append({"key": k, "error": f"Bandcamp HTTP {e.code}"})
        except (BandcampError, zipfile.BadZipFile, *FAILED) as e:
            failed.append({"key": k, "error": str(e) or "Bandcamp request failed"})
        else:
            data["downloads"][k] = {"at": datetime.now(UTC).isoformat(timespec="seconds"), "folder": str(folder)}
            if it["status"] == "missing":
                it["status"] = "downloaded"
            save(path, data)
            done += 1
        progress(i, len(todo), f"{it['artist']} - {it['title']}")
    return {"downloaded": done, "failed": failed}
