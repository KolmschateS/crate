"""Discogs wantlist, record collection and release tracklists, cached as JSON next to the state.
Read-only on Discogs: likes and vinyl notes are stored locally only and survive every re-sync."""

import fcntl
import json
import sys
import urllib.error
from datetime import UTC, datetime

from crate.discogs import Client, clean, credited
from crate.state import save


def update(path, fn):
    """Read, change with fn(data) and write under a flock, so a sync never drops a like or note saved meanwhile."""
    with open(f"{path}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = json.loads(path.read_text()) if path.exists() else {}
        fn(data)
        save(path, data)


def item(info):
    labels = info.get("labels") or [{}]
    rid = info["id"]
    return {
        "artist": credited(info.get("artists")),
        "title": info.get("title"),
        "label": clean(labels[0].get("name")) or None,
        "catno": labels[0].get("catno"),
        "year": info.get("year") or None,
        "formats": [
            ", ".join([f.get("name") or "", *(f.get("descriptions") or [])]) for f in info.get("formats") or []
        ],
        "styles": info.get("styles") or [],
        "thumb": info.get("thumb") or None,
        "uri": f"https://www.discogs.com/release/{rid}",
    }


def pages(client, path, key):
    """Every entry of a paged Discogs list, 100 per request; one progress line per page on stderr."""
    out, n, total = [], 1, 1
    while n <= total:
        r = client.get(path, {"page": n, "per_page": 100})
        out += r[key]
        total = r["pagination"]["pages"]
        print(json.dumps({"event": "progress", "done": n, "total": total, "file": path}), file=sys.stderr, flush=True)
        n += 1
    return out


def graded(row, fields):
    """{condition: {media, sleeve}, discogsNotes} from a collection instance's notes ({field_id, value}), as far as
    they are filled in."""
    v = {fields.get(n.get("field_id")): n.get("value") or None for n in row.get("notes") or []}
    out = {}
    if v.get("Media Condition") or v.get("Sleeve Condition"):
        out["condition"] = {"media": v.get("Media Condition"), "sleeve": v.get("Sleeve Condition")}
    if v.get("Notes"):
        out["discogsNotes"] = v["Notes"]
    return out


def migrate(notes, releases):
    """One time per note: an old record-wide `family`/`styles` becomes tags on every track of the record, once its
    tracklist is cached with tracks; then the old fields are dropped."""
    for rid, n in notes.items():
        if ("family" in n or "styles" in n) and (releases.get(rid) or {}).get("tracks"):
            old = [x for x in [n.pop("family", None), *n.pop("styles", [])] if x]
            for t in releases[rid]["tracks"] if old else []:
                tags = n.setdefault("tracks", {}).setdefault(t["position"], {}).setdefault("tags", [])
                tags += [x for x in old if x not in tags]


def sync(path, token, collection):
    client = Client(token)
    user = client.get("/oauth/identity")["username"]
    if collection:
        fields = {f["id"]: f["name"] for f in client.get(f"/users/{user}/collection/fields")["fields"]}
        names = {f["id"]: f["name"] for f in client.get(f"/users/{user}/collection/folders")["folders"]}
        rows = pages(client, f"/users/{user}/collection/folders/0/releases", "releases")
        items = {
            str(r["id"]): {**item(r["basic_information"]), "folder": names.get(r.get("folder_id")), **graded(r, fields)}
            for r in rows
        }
        releases = path.parent / "releases.json"
        releases = json.loads(releases.read_text()) if releases.exists() else {}
    else:
        items = {str(r["id"]): item(r["basic_information"]) for r in pages(client, f"/users/{user}/wants", "wants")}

    def fn(data):
        data.update(updatedAt=datetime.now(UTC).isoformat(timespec="seconds"), items=items)
        if collection:
            migrate(data.get("notes", {}), releases)
        else:
            data["username"] = user

    update(path, fn)
    out = {"ok": True, "username": user, "items": len(items)}
    if collection:
        out["conditions"] = sum("condition" in i for i in items.values())
    return out


def release(path, token, rid):
    r = Client(token).get(f"/releases/{rid}")
    artist = credited(r.get("artists"))
    tracks = [
        {
            "position": t.get("position") or "",
            "title": t.get("title"),
            "artist": credited(t.get("artists")) or artist,
            "remix": ", ".join(
                clean(x.get("name")) for x in t.get("extraartists") or [] if "Remix" in (x.get("role") or "")
            )
            or None,
        }
        for t in r.get("tracklist") or []
        if t.get("type_", "track") == "track"
    ]
    out = {
        "id": r["id"],
        "title": r.get("title"),
        "artist": artist,
        "styles": r.get("styles") or [],
        "thumb": r.get("thumb") or None,
        "tracks": tracks,
    }
    update(path, lambda data: data.update({str(r["id"]): out}))
    if (vinyl := path.parent / "vinyl.json").exists():
        update(vinyl, lambda data: migrate(data.get("notes", {}), json.loads(path.read_text())))
    return out


def run(fn, *args):
    """fn's result, or {error} for an HTTP error, an unreachable Discogs or an unexpected response."""
    try:
        return fn(*args)
    except urllib.error.HTTPError as e:
        return {"error": f"Discogs HTTP {e.code}"}
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, TypeError):
        return {"error": "Discogs request failed"}


def like(path, body):
    if not (isinstance(body, dict) and isinstance(body.get("id"), str) and isinstance(body.get("liked"), bool)):
        return "body must be {id: string, liked: boolean}"

    def fn(data):
        likes = data.setdefault("likes", {})
        if body["liked"]:
            likes[body["id"]] = True
        else:
            likes.pop(body["id"], None)

    update(path, fn)
    return None


def note(path, body):
    if not (isinstance(body, dict) and isinstance(body.get("id"), str) and isinstance(body.get("note"), dict)):
        return "body must be {id: string, note: object}"
    update(path, lambda data: data.setdefault("notes", {}).update({body["id"]: body["note"]}))
    return None
