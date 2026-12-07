"""The settings file: created with defaults when missing, ~ expanded on read."""

import json
from pathlib import Path

from crate.state import save

DEFAULT_PATH = "~/Music/Crate/.crate/settings.json"
DEFAULTS = {
    "sources": ["~/Soulseek Downloads/complete", "~/Downloads", "~/Music/Crate/Bandcamp"],
    "library": "~/Music/DJ",
    "quarantine": "~/Music/Crate/Quarantine",
    "state": "~/Music/Crate/.crate/state.json",
    "libraryIndex": "~/Music/Crate/.crate/library.json",
    "cache": "~/Music/Crate/.crate/cache",
    "rekordbox": "~/Library/Pioneer/rekordbox",
    "rekordboxIndex": "~/Music/Crate/.crate/rekordbox.json",
    "rekordboxExport": "~/Music/Crate/Rekordbox",
    "bandcamp": "~/Music/Crate/Bandcamp",
    "bandcampFan": "",
    "rekordboxBackups": "~/Music/Crate/Backups",
    # Family My Tag -> Rekordbox track colour and sticker symbol; the first family in this order wins.
    "families": {
        "house": {"color": "Yellow", "symbol": "▲"},
        "techno": {"color": "Blue", "symbol": "●"},
        "electro": {"color": "Purple", "symbol": "■"},
        "trance": {"color": "Pink", "symbol": "◆"},
        "break": {"color": "Orange", "symbol": "✚"},
        "ambient": {"color": "Aqua", "symbol": "○"},
        "function": {"color": "Green", "symbol": "★"},
    },
}
NOT_PATHS = ("sources", "bandcampFan", "families")


def expand(p):
    return Path(p).expanduser().resolve()


def load(path=DEFAULT_PATH):
    path = Path(path).expanduser()
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(DEFAULTS, indent=2, ensure_ascii=False))
    saved = json.loads(path.read_text())
    if "bandcamp" not in saved:  # settings from before Bandcamp: add its folder once, also as a source
        saved["bandcamp"] = DEFAULTS["bandcamp"]
        sources = saved.setdefault("sources", list(DEFAULTS["sources"]))
        if saved["bandcamp"] not in sources:
            sources.append(saved["bandcamp"])
        save(path, saved)
    data = {**DEFAULTS, **saved}
    s = {k: expand(data[k]) for k in DEFAULTS if k not in NOT_PATHS}
    s["sources"] = [expand(p) for p in data["sources"]]
    s["bandcampFan"] = data["bandcampFan"]
    s["families"] = data["families"]
    for d in (s["cache"], s["state"].parent, s["libraryIndex"].parent):  # Crate's own folders, never the library
        d.mkdir(parents=True, exist_ok=True)
    return s
