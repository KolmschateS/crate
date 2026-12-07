"""Gig sets in .crate/sets.json: {sets: {<id>: {name, date, description, constraints?, createdAt, updatedAt, tracks:
[{id, section, note, locked?, why?, alts?}], excluded?}}}; constraints, locked, why and alts come from the gig planner (crate/gig.py). Tracks are digital library tracks (library.json ids). Written under a flock, like the other stores."""

import re
import secrets
from datetime import UTC, date, datetime

from crate import rekordbox
from crate.records import update

SECTIONS = ("opener", "start", "middle", "end", "close")
SET_ID = re.compile(r"[a-z0-9]{1,32}")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def path(cfg):
    return cfg["state"].parent / "sets.json"


def valid_day(s):
    try:
        return bool(DAY.fullmatch(s)) and bool(date.fromisoformat(s))
    except ValueError:
        return False


def check(body, library):
    """An error message for a set from stdin, or None."""
    if not isinstance(body, dict):
        return "body must be an object"
    if "id" in body and not (isinstance(body["id"], str) and SET_ID.fullmatch(body["id"])):
        return "id must be 1–32 lowercase letters or digits"
    if not (isinstance(body.get("name"), str) and 0 < len(body["name"].strip()) <= 100):
        return "name must be 1–100 characters"
    if not (isinstance(body.get("date"), str) and valid_day(body["date"])):
        return "date must be YYYY-MM-DD"
    if not isinstance(body.get("description", ""), str) or len(body.get("description", "")) > 1000:
        return "description must be at most 1000 characters"
    if not isinstance(body.get("constraints", {}), dict):
        return "constraints must be an object"
    ex = body.get("excluded", [])
    if not (isinstance(ex, list) and len(ex) <= 500 and all(isinstance(i, str) for i in ex)):
        return "excluded must be a list of at most 500 track ids"
    tracks = body.get("tracks")
    if not isinstance(tracks, list) or len(tracks) > 500:
        return "tracks must be a list of at most 500 tracks"
    for t in tracks:
        if not isinstance(t, dict) or t.get("section") not in SECTIONS:
            return f"each track needs a section: {', '.join(SECTIONS)}"
        if t.get("id") not in library:
            return f"not a library track: {t.get('id')}"
        if not isinstance(t.get("note", ""), str) or len(t.get("note", "")) > 300:
            return "a track note must be at most 300 characters"
        if not isinstance(t.get("locked", False), bool) or not isinstance(t.get("why", ""), str):
            return "locked must be true or false and why a string"
        alts = t.get("alts", [])
        if not (isinstance(alts, list) and len(alts) <= 10):
            return "alts must be a list of at most 10 tracks"
        if not all(
            isinstance(a, dict) and isinstance(a.get("id"), str) and isinstance(a.get("why", ""), str) for a in alts
        ):
            return "each alt needs an id and a why"
    return None


def save_set(cfg, body):
    if err := check(body, rekordbox.library_tracks(cfg)):
        return {"error": err}
    sid = body.get("id") or secrets.token_hex(4)
    now = datetime.now(UTC).isoformat(timespec="seconds")
    tracks = [
        {"id": t["id"], "section": t["section"], "note": t.get("note", "")}
        | ({"locked": True} if t.get("locked") else {})
        | {k: t[k] for k in ("why", "alts") if k in t}
        for t in body["tracks"]
    ]

    def fn(data):
        old = data.setdefault("sets", {}).get(sid, {})
        data["sets"][sid] = {
            "name": body["name"].strip(),
            "date": body["date"],
            "description": body.get("description", ""),
            **({"constraints": c} if (c := body.get("constraints", old.get("constraints"))) else {}),
            **({"excluded": e} if (e := body.get("excluded", old.get("excluded"))) else {}),
            "createdAt": old.get("createdAt", now),
            "updatedAt": now,
            "tracks": tracks,
        }

    update(path(cfg), fn)
    return {"ok": True, "id": sid}


def delete_set(cfg, sid):
    update(path(cfg), lambda data: data.setdefault("sets", {}).pop(sid, None))
    return {"ok": True}
