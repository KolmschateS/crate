"""The review state file: read fresh every time, written atomically. Claude edits it while the server runs."""

import fcntl
import json
import os
import threading
from datetime import UTC, datetime
from pathlib import Path

from crate.sort import apply, family_genre, library_path
from crate.vocab import camelot

# Thread lock for the server's threads, flock on <state>.lock for other processes (scan, patch).
# Claude editing the JSON file by hand still bypasses both: use `crate patch`.
LOCK = threading.Lock()
DONE = ("applied", "quarantined")
DJ_KEYS = {"tracks": ("answer", "edit", "note"), "questions": ("answer", "note")}
TRACK_ANSWERS = ("approve", "edit", "quarantine", "skip")
EDIT_KEYS = ("genre", "label", "year")
BULK_ANSWERS = ("approve", "quarantine", "skip")
GENRE_MAX = 60
TAG_MAX = 100


def load(path):
    path = Path(path)
    data = json.loads(path.read_text()) if path.exists() else {}
    return {
        "meta": data.get("meta") or {},
        "tracks": data.get("tracks") or {},
        "questions": data.get("questions") or {},
    }


def save(path, data):
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False))
    os.replace(tmp, path)


def update(path, fn):
    """Read, change with fn(data) and write under the lock; returns fn's result."""
    with LOCK, open(f"{path}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = load(path)
        result = fn(data)
        save(path, data)
        return result


def deep_merge(dst, src):
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            deep_merge(dst[k], v)
        else:
            dst[k] = v


def patch(path, change):
    """Deep-merge Claude's change; never touches the DJ's answer/edit/note. null deletes a question."""

    def fn(data):
        summary = {"meta": False, "tracks": [], "skipped": [], "questions": [], "deleted": []}
        if isinstance(change.get("meta"), dict):
            deep_merge(data["meta"], change["meta"])
            summary["meta"] = True
        for kind in ("tracks", "questions"):
            for tid, v in (change.get(kind) or {}).items():
                if v is None and kind == "questions":
                    summary["deleted" if data[kind].pop(tid, None) else "skipped"].append(tid)
                elif not isinstance(v, dict) or (kind == "tracks" and tid not in data[kind]):
                    summary["skipped"].append(tid)
                else:
                    item = data[kind].setdefault(tid, {"id": tid})
                    before = (item.get("artist"), item.get("title"))
                    deep_merge(item, {k: x for k, x in v.items() if k not in DJ_KEYS[kind]})
                    if kind == "tracks" and (item.get("artist"), item.get("title")) != before:
                        item["corrected"] = True  # rescans keep this artist/title
                    summary[kind].append(tid)
        return summary

    return update(path, fn)


def fmt(t):
    ext = Path(t["path"]).suffix[1:].upper()
    if t["verdict"] == "broken":
        return ext
    if t["codec"] in ("flac", "alac") or t["codec"].startswith("pcm_"):
        return (
            f"{ext} {t['bits']}/{t['sample_rate'] / 1000:g}" if t.get("bits") else f"{ext} {t['sample_rate'] / 1000:g}"
        )
    return f"{ext} {t['bitrate'] // 1000}"


def scan_fields(t):
    return {
        "id": t["id"],
        "path": t["path"],
        "file": Path(t["path"]).name,
        "artist": t["tags"]["artist"],
        "title": t["tags"]["title"],
        "bpm": t["tags"].get("bpm") or None,
        "key": t["tags"].get("key") or None,
        "camelot": camelot(t["tags"].get("key")),
        "format": fmt(t),
        "cutoffKhz": t["cutoff_khz"],
        "verdict": t["verdict"],
        "reason": t["reason"],
        "spectrum": t["spectrum"],
        "spectrogram_png": t["spectrogram_png"],
        "duplicate_of": t["duplicate_of"],
        "size": t.get("size"),
        "source": t.get("source"),
        "sourceName": source_name(t.get("source")),
    }


def source_name(source):
    """The source folder's name; for Soulseek's ".../complete" its parent's name."""
    if not source:
        return None
    p = Path(source)
    return p.parent.name if p.name == "complete" else p.name


def mark(t, library):
    """inLibrary/status from duplicate_of; old proposal.genre becomes a suggestion (genre is the DJ's choice)."""
    t["inLibrary"] = bool(t.get("duplicate_of")) and Path(t["duplicate_of"]).is_relative_to(library)
    if t["inLibrary"] and t.get("status") == "proposed":
        t["status"] = "in_library"
    elif not t["inLibrary"] and t.get("status") == "in_library":
        t["status"] = "proposed"
    genre = (t.get("proposal") or {}).get("genre")
    if genre and not t.get("genreSuggestions"):
        t["genreSuggestions"] = [genre]


def merge(path, scanned, library):
    now = datetime.now(UTC).isoformat(timespec="seconds")

    def fn(data):
        tracks = data["tracks"]
        ids = {t["id"] for t in scanned}
        gone = [i for i, t in tracks.items() if i not in ids and t.get("status") not in DONE]
        for tid in gone:
            del tracks[tid]
        order = max((t.get("order", 0) for t in tracks.values()), default=0)
        added = 0
        for t in scanned:
            fields = scan_fields(t)
            if t["id"] in tracks:
                old = tracks[t["id"]]
                if old.get("corrected"):
                    del fields["artist"], fields["title"]
                old.update(fields)
                # Seen before Crate kept this: the file's time is the best guess.
                if "downloadedAt" not in old and Path(t["path"]).exists():
                    mtime = Path(t["path"]).stat().st_mtime
                    old["downloadedAt"] = datetime.fromtimestamp(mtime, UTC).isoformat(timespec="seconds")
                if old.get("status") in DONE:  # the file is back in the inbox: review it again
                    old["status"] = "proposed"
                    for k in ("answer", "edit", "error"):
                        old.pop(k, None)
                mark(old, library)
                continue
            order += 1
            added += 1
            tags = t["tags"]
            proposal = {k: tags[k] for k in ("genre", "label", "year")}
            proposal["dest"] = str(library_path(library, tags, Path(t["path"])))
            tracks[t["id"]] = {
                **fields,
                "order": order,
                "status": "proposed",
                "proposal": proposal,
                "downloadedAt": now,
            }
            mark(tracks[t["id"]], library)
        data["meta"]["updatedAt"] = now
        return {"added": added, "updated": len(scanned) - added, "removed": len(gone), "total": len(tracks)}

    return update(path, fn)


def answer(path, body):
    """Store the DJ's answer on a track or question; returns an error message, or None when written."""

    def fn(data):
        kind, tid, ans, note = body.get("kind"), body.get("id"), body.get("answer"), body.get("note")
        if kind == "bulk":
            return bulk(data["tracks"], body.get("ids"), ans)
        if kind == "genre":
            return genre(data["tracks"].get(tid) if isinstance(tid, str) else None, body.get("genre"))
        if kind == "intake":
            return intake(data["tracks"].get(tid) if isinstance(tid, str) else None, body)
        items = data["tracks"] if kind == "track" else data["questions"] if kind == "question" else {}
        item = items.get(tid) if isinstance(tid, str) else None
        if item is None:
            return "unknown kind or id"
        allowed = TRACK_ANSWERS if kind == "track" else item.get("options") or []
        if ans not in allowed:
            return "answer not allowed"
        if note is not None and not isinstance(note, str):
            return "note must be a string"
        edit = body.get("edit")
        if edit is not None and (kind != "track" or not isinstance(edit, dict)):
            return "edit must be an object on a track"
        item["answer"] = ans
        if edit is not None:
            item["edit"] = {k: edit[k] for k in EDIT_KEYS if k in edit}
        if note is not None:
            item["note"] = note
        return None

    # shortcut: a rejected answer still rewrites the (unchanged) file; harmless at this size.
    return update(path, fn)


def bulk(tracks, ids, ans):
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
        return "ids must be a non-empty list of track ids"
    if ans not in BULK_ANSWERS:
        return "answer not allowed"
    bad = [i for i in ids if i not in tracks or tracks[i].get("status") in DONE]
    if bad:
        return f"unknown or already done: {', '.join(bad)}"
    for i in ids:
        tracks[i]["answer"] = ans
    return None


def genre(track, value):
    if track is None:
        return "unknown kind or id"
    if not isinstance(value, str) or len(value) > GENRE_MAX:
        return f"genre must be a string of at most {GENRE_MAX} characters"
    if value.strip():
        track["chosenGenre"] = value.strip()
    else:
        track.pop("chosenGenre", None)
    return None


def intake(track, body):
    """The DJ's My Tags and rating for an inbox track, carried into Rekordbox once it imported the applied file."""
    if track is None:
        return "unknown kind or id"
    tags, rating = body.get("myTags"), body.get("rating")
    if not isinstance(tags, list) or len(tags) > TAG_MAX or not all(isinstance(t, str) and t for t in tags):
        return "myTags must be a list of tag names"
    if type(rating) is not int or not 0 <= rating <= 5:
        return "rating must be a whole number from 0 to 5"
    if (track.get("intake") or {}).get("carried"):
        return "these tags were already carried to Rekordbox; edit them there"
    track["intake"] = {"myTags": list(dict.fromkeys(tags)), "rating": rating}
    return None


def apply_approved(path, sources, library, quarantine, families=(), delete=True):
    """Apply approved/edited tracks to the library and quarantined ones to quarantine; write the outcome back.
    Returns [{id, action, status, dest?, freed?, error?}]; freed is the bytes of a deleted original."""
    tracks = load(path)["tracks"]
    ids, plan = [], []
    for tid, t in tracks.items():
        ans = t.get("answer") if t.get("status") not in DONE else None
        if ans in ("approve", "edit"):
            edit = (t.get("edit") or {}) if ans == "edit" else {}
            # Genre only from the DJ's choice (intake families, else the chosen genre): never from proposal.genre or
            # the source file's tag.
            chosen = family_genre((t.get("intake") or {}).get("myTags") or [], families) or t.get("chosenGenre")
            fields = {**(t.get("proposal") or {}), "genre": chosen or "", **edit}
            item = {"action": "library", "artist": t.get("artist"), "title": t.get("title")}
            plan.append({**item, **{k: fields.get(k) for k in EDIT_KEYS}, "path": t.get("path")})
        elif ans == "quarantine":
            plan.append({"action": "quarantine", "path": t.get("path")})
        else:
            continue
        ids.append(tid)
    # shortcut: no apply lock; a second concurrent apply fails per track ("source is not a file").
    done = apply(plan, sources, library, quarantine, delete)
    results = [{"id": tid, "action": item["action"], **r} for tid, item, r in zip(ids, plan, done)]

    def fn(data):
        for r in results:
            t = data["tracks"].get(r["id"])
            if t is None:
                continue
            if r["status"] == "error":
                t["error"] = r["error"]
                continue
            t.pop("error", None)
            t.pop("answer", None)
            t["status"] = "applied" if r["action"] == "library" else "quarantined"
            t["path"] = r["dest"]
            t.setdefault("proposal", {})["dest"] = r["dest"]

    update(path, fn)
    for r in results:  # no absolute source paths to the page
        r.pop("path", None)
    return results
