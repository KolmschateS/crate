"""Discogs lookup: exact release data per inbox track. Genre stays a suggestion; the DJ picks it."""

import json
import os
import re
import sys
import urllib.error
from difflib import SequenceMatcher
from pathlib import Path
from time import monotonic, sleep
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import mutagen

from crate import state

API = "https://api.discogs.com"
MIN_INTERVAL = 1.0  # <= 60 requests per minute
MAX_TRIES = 4
CANDIDATES = 3  # releases fetched per search to confirm the track
MATCH = 0.85
BRACKETS = re.compile(r"\s*[\(\[][^\)\]]*[\)\]]")
ORIGINAL = re.compile(r"\s*[\(\[]original( mix)?[\)\]]", re.IGNORECASE)
DISAMBIGUATION = re.compile(r"\s\(\d+\)$")  # "Label (2)"


def token_path(settings_path):
    return Path(settings_path).expanduser().parent / "discogs-token"


def set_token(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(fd, 0o600)  # also when the file already existed
    with os.fdopen(fd, "w") as f:
        f.write(value)


def read_token(path):
    return path.read_text().strip() if path.exists() else ""


class Client:
    def __init__(self, token):
        self.headers = {"Authorization": f"Discogs token={token}", "User-Agent": "Crate/1.0 +local"}
        self.last = None

    def get(self, path, params=None):
        url = API + path + (f"?{urlencode(params)}" if params else "")
        for attempt in range(MAX_TRIES):
            if self.last is not None and (wait := MIN_INTERVAL - (monotonic() - self.last)) > 0:
                sleep(wait)
            self.last = monotonic()
            try:
                with urlopen(Request(url, headers=self.headers), timeout=30) as r:
                    return json.load(r)
            except urllib.error.HTTPError as e:
                if e.code != 429 or attempt == MAX_TRIES - 1:
                    raise
                after = str(e.headers.get("Retry-After") or "60")
                sleep(float(after) if after.isdigit() else 60)


def norm(s):
    return re.sub(r"[^\w]+", " ", (s or "").casefold()).strip()


def similar(a, b):
    return SequenceMatcher(None, norm(a), norm(b)).ratio()


def clean(name):
    return DISAMBIGUATION.sub("", name or "").strip()


def credited(artists):
    out = ""
    for a in artists or []:
        join = (a.get("join") or "").strip()
        out += clean(a.get("anv") or a.get("name")) + (", " if join == "," else f" {join} " if join else "")
    return out.strip()


def find_track(release, title):
    """The tracklist entry best matching title (incl. mix name; "(Original Mix)" may be missing on Discogs)."""
    best, score = None, MATCH
    for entry in release.get("tracklist") or []:
        if entry.get("type_", "track") != "track":
            continue
        s = max(similar(title, entry.get("title")), similar(ORIGINAL.sub("", title or ""), entry.get("title")))
        if s >= score:
            best, score = entry, s
    return best


def album(path):
    try:
        tags = getattr(mutagen.File(path, easy=True), "tags", None) or {}
        return norm((tags.get("album") or [""])[0])
    except Exception:  # noqa: BLE001 - unreadable or missing file: no album grouping
        return ""


def release_key(t):
    """Same album tag or same parent folder = same release; a file directly in a source folder stands alone."""
    parent = str(Path(t.get("path") or "").parent)
    if a := album(t.get("path")):
        return f"album:{a}"
    return f"dir:{parent}" if parent != t.get("source") else f"track:{t['id']}"


def change_for(t, release, entry):
    labels = release.get("labels") or [{}]
    url = f"https://www.discogs.com/release/{release['id']}"
    discogs = {
        "match": True if entry else "possible",
        "releaseId": release["id"],
        "url": url,
        "title": release.get("title"),
        "label": clean(labels[0].get("name")) or None,
        "catno": labels[0].get("catno"),
        "year": release.get("year") or None,
        "styles": release.get("styles") or [],
        "genres": release.get("genres") or [],
        "matchedTrack": entry.get("title") if entry else None,
        "thumb": release.get("thumb") or None,
    }
    if not entry:  # release found, track not in its tracklist: a hint only, the proposal stays as it is
        return {"discogs": discogs}
    change = {
        "discogs": discogs,
        "sources": [{"label": "Discogs", "url": url}],
        "proposal": {k: discogs[k] for k in ("label", "year") if discogs[k]},
        "confidence": "high",
        "title": entry["title"],
    }
    if discogs["styles"]:
        change["genreSuggestions"] = discogs["styles"][:3]  # Discogs lists the most specific style first
    artist = credited(entry.get("artists") or release.get("artists"))
    # Only a spelling fix: never swap in a different artist (or "Various") from a loose match.
    if artist and norm(artist) != "various" and similar(artist, t.get("artist")) >= 0.6:
        change["artist"] = artist
    return change


def results(client, params):
    r = client.get("/database/search", params)
    if not isinstance(r, dict) or not isinstance(r.get("results"), list):
        raise ValueError("unexpected Discogs search response")  # noqa: TRY004 - bad data, reported as a failed request
    return r["results"]


def search(client, t):
    """Up to CANDIDATES search hits ({id, year?, ...})."""
    title = BRACKETS.sub("", t.get("title") or "").strip()
    found = results(client, {"type": "release", "artist": t.get("artist") or "", "track": title, "per_page": 5})
    if not found:
        q = f"{t.get('artist') or ''} {title}".strip()
        found = results(client, {"type": "release", "q": q, "per_page": 5})
    return found[:CANDIDATES]


def rank(release):
    """Original before compilation: non-Various first, then the earliest year."""
    return norm(credited(release.get("artists"))) == "various", release.get("year") or 9999


def maybe_earlier(hit, best):
    year = str(hit.get("year") or "")
    return not year.isdigit() or int(year) < rank(best)[1]


def match(client, t, releases):
    """(release, tracklist entry) from this release group's fetched releases or a new search; (first release, None)
    when no candidate has the track; (None, None) when nothing was found."""
    title = t.get("title")
    if confirmed := [r for r in releases.values() if find_track(r, title)]:
        best = min(confirmed, key=rank)
        return best, find_track(best, title)
    hits, first, best = search(client, t), None, None
    for i, hit in enumerate(hits):
        rid = hit["id"]
        if rid not in releases:
            try:
                releases[rid] = client.get(f"/releases/{rid}")
            except urllib.error.HTTPError as e:
                if e.code == 404:  # release removed from Discogs
                    continue
                raise
        first = first or releases[rid]
        if find_track(releases[rid], title) and (best is None or rank(releases[rid]) < rank(best)):
            best = releases[rid]
        if best and not rank(best)[0] and not any(maybe_earlier(h, best) for h in hits[i + 1 :]):
            break  # an original release no later hit can beat
    return (best, find_track(best, title)) if best else (first, None)


def lookup(state_path, token, limit=None):
    tracks = sorted(
        (
            t
            for t in state.load(state_path)["tracks"].values()
            if t.get("status") == "proposed" and t.get("verdict") in ("ok", "suspect") and "discogs" not in t
        ),
        key=lambda t: t.get("order", 0),
    )[:limit]
    groups = {}
    for t in tracks:
        groups.setdefault(release_key(t), []).append(t)
    client, summary, done = Client(token), {"looked": 0, "matched": 0, "possible": 0, "unmatched": 0}, 0
    try:
        for group in groups.values():
            releases = {}
            for t in group:
                release, entry = match(client, t, releases)
                change = change_for(t, release, entry) if release else {"discogs": {"match": False}}
                state.patch(state_path, {"tracks": {t["id"]: change}})
                summary["looked"] += 1
                summary["matched" if entry else "possible" if release else "unmatched"] += 1
                done += 1
                line = {"event": "progress", "done": done, "total": len(tracks), "file": Path(t["path"]).name}
                print(json.dumps(line, ensure_ascii=False), file=sys.stderr, flush=True)
    except urllib.error.HTTPError as e:
        return {**summary, "error": f"Discogs HTTP {e.code}"}
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError):  # unreachable, timeout, bad response
        return {**summary, "error": "Discogs request failed"}
    return summary
