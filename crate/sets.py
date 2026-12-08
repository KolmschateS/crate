"""The old gig sets in .crate/sets.json: {sets: {<id>: {name, date, description, constraints?, createdAt, updatedAt,
tracks: [{id, section, note, locked?, why?, alts?}], excluded?}}}. Crate no longer writes it: crate/gig.py migrate()
turns these sets into playlist folders once. Gigs are played section by section, in SECTIONS order."""

import re
from datetime import date

SECTIONS = ("opener", "start", "middle", "end", "close")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def path(cfg):
    return cfg["state"].parent / "sets.json"


def valid_day(s):
    try:
        return bool(DAY.fullmatch(s)) and bool(date.fromisoformat(s))
    except ValueError:
        return False
