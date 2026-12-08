"""The library index: tags and quality per library file. Read-only on the library; writes only the index and cache."""

import json
from datetime import UTC, datetime
from pathlib import Path

from crate.scan import analyze, audio_files, parallel
from crate.state import fmt, save
from crate.vocab import camelot


def entry(path, cache):
    st = path.stat()
    t = analyze(path, cache, fast=True)
    return {
        "id": t["id"],
        "path": t["path"],
        "file": path.name,
        **t["tags"],
        "camelot": camelot(t["tags"].get("key")),
        "format": fmt(t),
        "duration": t["duration"],
        "cutoffKhz": t["cutoff_khz"],
        "verdict": t["verdict"],
        "reason": t["reason"],
        "spectrum": t["spectrum"],
        "spectrogram_png": t["spectrogram_png"],
        "mtime": st.st_mtime,
        "size": st.st_size,
    }


def build(library, index_path, cache, paths=None):
    """Refresh the index for every audio file in library, or only for paths (keeping all other entries).
    Entries whose mtime and size are unchanged are reused; with a full refresh, entries of gone files are dropped."""
    # shortcut: no lock on the index file; two concurrent runs can lose one run's entries. Lock it if the UI overlaps runs.
    old = json.loads(index_path.read_text())["tracks"] if index_path.exists() else {}
    files = audio_files(library) if paths is None else [Path(p) for p in paths]
    by_path = {t["path"]: t for t in old.values()}
    tracks = {} if paths is None else dict(old)
    todo = []
    for p in files:
        st, prev = p.stat(), by_path.get(str(p))
        if prev and (prev["mtime"], prev["size"]) == (st.st_mtime, st.st_size):
            tracks[prev["id"]] = prev
        else:
            todo.append(p)
    cache.mkdir(parents=True, exist_ok=True)
    for t in parallel(lambda p: entry(p, cache), todo):
        tracks[t["id"]] = t
    save(index_path, {"updatedAt": datetime.now(UTC).isoformat(timespec="seconds"), "tracks": tracks})
    added = sum(t["id"] not in old for t in tracks.values())
    return {
        "total": len(tracks),
        "added": added,
        "updated": len(todo) - added,
        "removed": sum(i not in tracks for i in old),
    }
