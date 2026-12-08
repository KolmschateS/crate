"""The settings file: created with defaults when missing, ~ expanded on read."""

import copy
import json
from pathlib import Path

from crate import store
from crate.rekordbox import COLORS

DEFAULT_PATH = "~/Music/Crate/.crate/settings.json"
DEFAULTS = {
    "sources": ["~/Soulseek Downloads/complete", "~/Downloads", "~/Music/Crate/Bandcamp", "~/Music/Crate/Imports"],
    "library": "~/Music/DJ",
    "quarantine": "~/Music/Crate/Quarantine",
    "state": "~/Music/Crate/.crate/state.json",
    "libraryIndex": "~/Music/Crate/.crate/library.json",
    "cache": "~/Music/Crate/.crate/cache",
    "rekordbox": "~/Library/Pioneer/rekordbox",
    "rekordboxIndex": "~/Music/Crate/.crate/rekordbox.json",
    "rekordboxExport": "~/Music/Crate/Rekordbox",
    "bandcamp": "~/Music/Crate/Bandcamp",
    "imports": "~/Music/Crate/Imports",
    # Folders the Inbox's Import lists audio and zips from, to move into `imports`.
    "importFrom": ["~/Downloads"],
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
    # Crate's tag sets: tags rekordbox-write adds inside an existing My Tag category (Rekordbox allows at most 4
    # categories and 128 tags); `oneOf` sets keep one tag per track.
    "tagSets": {
        "energy": {"category": "use", "tags": ["e1", "e2", "e3", "e4", "e5"], "oneOf": True},
        "mood": {"category": "sound", "tags": ["dark", "neutral", "bright"], "oneOf": True},
        "mix": {"category": "use", "tags": ["tool", "track", "long intro", "long outro"], "oneOf": False},
    },
    # Apply permanently deletes each original once its AIFF in the library is verified.
    "deleteOriginals": True,
    # rekordbox-write sets each family-tagged track's Genre to its families, e.g. "House / Techno".
    "writeGenre": True,
    # The audio model behind "sounds like", mix and tag suggestions (crate analyze).
    "audioModel": "effnet",
    # Discogs style (effnet's genre_discogs400 head) -> My Tags it suggests; tags missing from the vocabulary are skipped.
    "styleMap": {
        "Techno": ["techno"],
        "Dub Techno": ["techno", "dub"],
        "Minimal Techno": ["techno", "minimal"],
        "Deep Techno": ["techno", "deep"],
        "Hard Techno": ["techno", "hard"],
        "Industrial": ["industrial"],
        "House": ["house"],
        "Deep House": ["house", "deep"],
        "Acid House": ["house", "acid"],
        "Tech House": ["house", "tech"],
        "Progressive House": ["house", "progressive"],
        "Tribal House": ["house", "tribal"],
        "Garage House": ["house", "garage"],
        "Ghetto House": ["house", "ghetto"],
        "UK Garage": ["garage"],
        "Electro": ["electro"],
        "Breakbeat": ["break"],
        "Breaks": ["break"],
        "Broken Beat": ["break", "broken"],
        "Jungle": ["break", "jungle"],
        "Ambient": ["ambient"],
        "Trance": ["trance"],
        "Progressive Trance": ["trance", "progressive"],
        "Psy-Trance": ["trance", "psy"],
        "Goa Trance": ["trance", "psy"],
        "Acid": ["acid"],
        "Minimal": ["minimal"],
        "Dub": ["dub"],
        "Disco": ["disco"],
        "Italo-Disco": ["disco"],
        "Experimental": ["experimental"],
    },
}
PAGE = ("sources", "library", "quarantine", "bandcampFan")  # what the app's Settings page edits
NOT_PATHS = (
    "sources",
    "importFrom",
    "bandcampFan",
    "families",
    "tagSets",
    "audioModel",
    "styleMap",
    "writeGenre",
    "deleteOriginals",
)


def expand(p):
    return Path(p).expanduser().resolve()


def update(path, fn):
    """Change the settings file with fn(saved) through the store, a missing file starting from the defaults; returns
    the saved settings."""
    path = Path(path).expanduser()
    path.parent.mkdir(parents=True, exist_ok=True)

    def change(saved):
        if not saved:
            saved.update(copy.deepcopy(DEFAULTS))
        fn(saved)
        return saved

    return store.update(path, change)


def migrate(saved):
    for key in ("bandcamp", "imports"):  # settings from before this folder: add it once, also as a source
        if key not in saved:
            saved[key] = DEFAULTS[key]
            sources = saved.setdefault("sources", list(DEFAULTS["sources"]))
            if saved[key] not in sources:
                sources.append(saved[key])


def set_page(path, body):
    """Saves the Settings page's keys from body into the settings file; returns the saved settings or {error}."""
    if not isinstance(body, dict):
        return {"error": "body must be an object"}
    return update(path, lambda saved: saved.update({k: body[k] for k in PAGE if k in body}))


def load(path=DEFAULT_PATH):
    saved = store.read(Path(path).expanduser(), {})
    if not saved or any(k not in saved for k in ("bandcamp", "imports")):
        saved = update(path, migrate)
    data = {**DEFAULTS, **saved}
    s = {k: expand(data[k]) for k in DEFAULTS if k not in NOT_PATHS}
    s["sources"] = [expand(p) for p in data["sources"]]
    s["importFrom"] = [expand(p) for p in data["importFrom"]]
    s["bandcampFan"] = data["bandcampFan"]
    s["audioModel"] = data["audioModel"]
    s["styleMap"] = data["styleMap"]
    s["writeGenre"] = data["writeGenre"]
    s["deleteOriginals"] = data["deleteOriginals"] is not False
    s["tagSets"] = data["tagSets"]
    s["families"] = fams = data["families"]
    if not isinstance(fams, dict) or any(
        not isinstance(f, dict) or f.get("color") not in COLORS.values() for f in fams.values()
    ):
        error = f'settings.json "families" must map each family to a colour and symbol; colours: {", ".join(COLORS.values())}'
        print(json.dumps({"error": error}, ensure_ascii=False))  # the engine's error format, not a traceback
        raise SystemExit(1)
    for d in (s["cache"], s["state"].parent, s["libraryIndex"].parent):  # Crate's own folders, never the library
        d.mkdir(parents=True, exist_ok=True)
    return s
