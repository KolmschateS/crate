"""The settings file: created with defaults when missing, ~ expanded on read."""

import json
from pathlib import Path

DEFAULT_PATH = "~/Music/Crate/.crate/settings.json"
DEFAULTS = {
    "sources": ["~/Soulseek Downloads/complete", "~/Downloads"],
    "library": "~/Music/DJ",
    "quarantine": "~/Music/Crate/Quarantine",
    "state": "~/Music/Crate/.crate/state.json",
    "libraryIndex": "~/Music/Crate/.crate/library.json",
    "cache": "~/Music/Crate/.crate/cache",
    "rekordbox": "~/Library/Pioneer/rekordbox",
    "rekordboxIndex": "~/Music/Crate/.crate/rekordbox.json",
    "rekordboxExport": "~/Music/Crate/Rekordbox",
}


def expand(p):
    return Path(p).expanduser().resolve()


def load(path=DEFAULT_PATH):
    path = Path(path).expanduser()
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(DEFAULTS, indent=2))
    data = {**DEFAULTS, **json.loads(path.read_text())}
    s = {k: expand(data[k]) for k in DEFAULTS if k != "sources"}
    s["sources"] = [expand(p) for p in data["sources"]]
    for d in (s["cache"], s["state"].parent, s["libraryIndex"].parent):  # Crate's own folders, never the library
        d.mkdir(parents=True, exist_ok=True)
    return s
