"""Crate's JSON files, the one way in and out: read fresh, changed under a lock, replaced atomically.
Locks: a thread lock for this process's threads (the server), flock on <file>.lock for other processes. Claude editing
a JSON file by hand still bypasses both: use `crate patch`."""

import fcntl
import json
import os
import threading
from pathlib import Path

# shortcut: one lock for every file in this process; per-file locks if threads ever wait on each other's files.
LOCK = threading.RLock()


def read(path, default):
    """The file's JSON, or default when it is missing. A corrupt file raises ValueError: never silently replaced."""
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def update(path, fn, indent=2):
    """Read the file ({} when missing), change it in place with fn(data) and write it back, all under the lock;
    returns fn's result. A crash mid-write leaves <file>.tmp and the original intact."""

    def change():
        data = read(path, {})
        return data, fn(data)

    return _replace(path, change, indent)


def write(path, data, indent=2):
    """Replace the file's content with data without reading it, so a corrupt file is overwritten too; indent=None
    writes compact JSON (big caches)."""
    _replace(path, lambda: (data, None), indent)


def _replace(path, make, indent):
    """Under the lock: data, result = make(), then data replaces the file atomically; returns result."""
    path = Path(path)
    with LOCK, open(f"{path}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data, result = make()
        tmp = path.with_name(path.name + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=indent, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
        return result
