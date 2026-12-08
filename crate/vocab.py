"""Crate's vocabulary, the engine's source of truth: key notations to Camelot, key compatibility, families, tag sets and
their defaults. `crate vocab` publishes it to the app."""

import json
import re

# Family My Tag -> Rekordbox track colour and sticker symbol; the first family in this order wins.
FAMILIES = {
    "house": {"color": "Yellow", "symbol": "▲"},
    "techno": {"color": "Blue", "symbol": "●"},
    "electro": {"color": "Purple", "symbol": "■"},
    "trance": {"color": "Pink", "symbol": "◆"},
    "break": {"color": "Orange", "symbol": "✚"},
    "ambient": {"color": "Aqua", "symbol": "○"},
    "function": {"color": "Green", "symbol": "★"},
}
# Crate's tag sets: tags rekordbox-write adds inside an existing My Tag category (Rekordbox allows at most 4
# categories and 128 tags); `oneOf` sets keep one tag per track.
TAG_SETS = {
    "energy": {"category": "use", "tags": ["e1", "e2", "e3", "e4", "e5"], "oneOf": True},
    "mood": {"category": "sound", "tags": ["dark", "neutral", "bright"], "oneOf": True},
    "mix": {"category": "use", "tags": ["tool", "track", "long intro", "long outro"], "oneOf": False},
}

PITCH = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
ACCIDENTAL = {"": 0, "#": 1, "♯": 1, "b": -1, "♭": -1}
MINOR, MAJOR = ("m", "min", "minor"), ("", "maj", "major")


def wheel(pc, minor):
    # each step on the wheel is a fifth (7 semitones); A minor and C major are 8
    return f"{((pc - (9 if minor else 0)) * 7 + 7) % 12 + 1}{'A' if minor else 'B'}"


# Every key notation Crate reads, without whitespace -> its Camelot code: Camelot (8A, 8a), Open Key (1m = 8A,
# 1d = 8B) and musical names (Am, F#min, Db, C major).
KEYS = {
    **{f"{n}{x}": f"{n}{x.upper()}" for n in range(1, 13) for x in "AaBb"},
    **{f"{n}{x}": f"{(n + 6) % 12 + 1}{'A' if x in 'mM' else 'B'}" for n in range(1, 13) for x in "mMdD"},
    **{
        f"{p}{a}{q}": wheel(PITCH[p] + ACCIDENTAL[a], q in MINOR)
        for p in PITCH
        for a in ACCIDENTAL
        for q in MINOR + MAJOR
    },
}


def camelot(name):
    """Camelot code ("8A") of any notation in KEYS, whitespace ignored; None when empty or unknown."""
    return KEYS.get(re.sub(r"\s+", "", name or ""))


def compatible(a, b):
    """Same key, one step on the wheel, or the relative major/minor (Camelot codes)."""
    (na, la), (nb, lb) = (int(a[:-1]), a[-1]), (int(b[:-1]), b[-1])
    return na == nb or (la == lb and (na - nb) % 12 in (1, 11))


def family_of(tags, families):
    """The track's family: the first of `families` (settings order) among its tags, else None."""
    return next((f for f in families if f in tags), None)


def rivals(tag_sets, tag):
    """The tags `tag` excludes: all of the one-of tag set it belongs to, none otherwise."""
    return next((s["tags"] for s in tag_sets.values() if s.get("oneOf") and tag in s["tags"]), [])


def publish(cfg):
    """What the app reads of the vocabulary: families, tag sets and styleMap's styles from settings, the synced My Tag
    categories from rekordbox.json and the key table."""
    rb = cfg["rekordboxIndex"]
    return {
        "families": cfg["families"],
        "tagSets": cfg["tagSets"],
        "styles": list(cfg["styleMap"]),
        "tags": json.loads(rb.read_text()).get("tags", {}) if rb.exists() else {},
        "keys": KEYS,
    }
