"""The gig planner: constraints (from the DJ's description, via Claude in the app) -> a set in sets.json.

`context` is all Claude sees of the library: tag names, the BPM range and past gig names and dates. `build` fills the
duration slot by slot with a beam search over the library, following the BPM and energy curves, mixing by Camelot key,
preferring the asked-for tags (and the sound of a reference gig, when tracks are analysed), and skipping the tracks of
the last three gigs and those swapped out of the set. Only tracks of an asked-for family are planned (any family when
none is asked): a track's own My Tags, or for a track without a family tag the tags its Discogs styles map to."""

import re
from datetime import date

import numpy as np

from crate import audio, rekordbox, sets
from crate.audio import camelot, load_json

SECTIONS = sets.SECTIONS
SPLIT = (0.1, 0.2, 0.4, 0.2, 0.1)  # default share of the duration per section
DURATION = (10, 360)  # minutes
BPM = (60, 200)
BPM_CHANGE = 40  # most the BPM may move from start to end
GIGS_FOLDER = "02 Gigs"
DATED = re.compile(r"(\d{4}-\d{2}-\d{2})\s+(.+)")
RECENT = 3  # the last gigs whose tracks are skipped
BEAM = 8
ALTS = 5
VOCAL = "vocal"
INCLUDE = 3  # score per asked-for style a track has: beats a few BPM off
MIN_STYLE = 0.3  # Discogs style probability a track's inferred tags need
# Discogs styles that are mostly sung: a track with one counts as vocal.
VOCAL_STYLES = {
    "Vocal", "Ballad", "Chanson", "Schlager", "Volksmusik", "Europop", "Dance-pop", "Synth-pop", "K-pop", "J-pop",
    "Indie Pop", "Pop Rock", "Soft Rock", "Brit Pop", "Soul", "Neo Soul", "Contemporary R&B", "RnB/Swing",
    "Rhythm & Blues", "New Jack Swing", "Gospel", "Pop Rap", "Gangsta", "Cloud Rap", "Trap", "Conscious", "Boom Bap",
    "Reggaeton", "Dancehall", "Ragga", "Country", "Folk", "Doo Wop",
}  # fmt: skip


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def clamp(v, lo, hi):
    return min(hi, max(lo, v))


def curve(points, lo, hi):
    """[[x 0–1, y lo–hi]] sorted by x; malformed points dropped."""
    out = []
    for p in points if isinstance(points, list) else []:
        if isinstance(p, list) and len(p) == 2 and num(p[0]) is not None and num(p[1]) is not None:
            out.append([clamp(p[0], 0, 1), clamp(p[1], lo, hi)])
    return sorted(out)


def tags_in(v, vocab):
    return [t for t in v if isinstance(t, str) and t in vocab] if isinstance(v, list) else []


def validate(body, vocab):
    """(constraints, None) with numbers clamped and unknown tags dropped, or (None, error)."""
    if not isinstance(body, dict):
        return None, "constraints must be an object"
    if num(body.get("durationMin")) is None:
        return None, "durationMin must be a number"
    b = body.get("bpm")
    if not (isinstance(b, dict) and num(b.get("start")) is not None and num(b.get("end")) is not None):
        return None, "bpm must have a start and end"
    for k in ("start", "end"):
        if not BPM[0] <= b[k] <= BPM[1]:
            return None, f"BPM {k} {b[k]:g} looks wrong (use {BPM[0]}–{BPM[1]})"
    if abs(b["end"] - b["start"]) > BPM_CHANGE:
        return None, f"BPM {b['start']:g} → {b['end']:g} changes more than {BPM_CHANGE} in one set"
    if not DURATION[0] <= body["durationMin"] <= DURATION[1]:
        return None, f"Duration {body['durationMin']:g} min looks wrong (use {DURATION[0]}–{DURATION[1]} minutes)"
    minutes = round(body["durationMin"])
    name = body.get("name").strip()[:100] if isinstance(body.get("name"), str) else ""
    c = {"name": name or "Gig"}
    if isinstance(body.get("date"), str) and sets.valid_day(body["date"]):
        c["date"] = body["date"]
    c["durationMin"] = minutes
    c["bpm"] = {"start": b["start"], "end": b["end"]}
    if points := curve(b.get("curve"), *BPM):
        c["bpm"]["curve"] = points
    e = body.get("energy")
    c["energy"] = {"curve": [[x, round(y)] for x, y in curve(e.get("curve") if isinstance(e, dict) else [], 1, 5)]}
    fam = body.get("families")
    fam = fam if isinstance(fam, dict) else {}
    c["families"] = {t: clamp(w, 0, 1) for t, w in fam.items() if t in vocab and num(w) is not None}
    st = body.get("styles")
    st = st if isinstance(st, dict) else {}
    c["styles"] = {k: tags_in(st.get(k), vocab) for k in ("include", "avoid")}
    if body.get("mood") in vocab:
        c["mood"] = body["mood"]
    c["avoidVocals"] = body.get("avoidVocals") is True
    c["sections"] = split(body.get("sections"), minutes)
    if isinstance(body.get("reference"), str) and body["reference"].strip():
        c["reference"] = body["reference"].strip()[:100]
    return c, None


def split(given, minutes):
    """Minutes per section summing to `minutes`: the given ones scaled, else SPLIT; rounding goes to the largest."""
    given = given if isinstance(given, dict) else {}
    raw = [max(0, num(given.get(s)) or 0) for s in SECTIONS]
    shares = [r / sum(raw) for r in raw] if sum(raw) else SPLIT
    out = {s: round(minutes * f) for s, f in zip(SECTIONS, shares)}
    out[max(out, key=out.get)] += minutes - sum(out.values())  # the largest is >= 2 from 10 minutes: never negative
    return out


# --- what Claude may see ---------------------------------------------------------------------------------------------


def tag_groups(cfg):
    groups = dict(load_json(cfg["rekordboxIndex"]).get("tags", {}))
    return groups | {name: s["tags"] for name, s in cfg["tagSets"].items()}


def vocabulary(cfg):
    return {t for g in tag_groups(cfg).values() for t in g}


def gigs(cfg, tracks=None):
    """Past gigs [{name, date, ids, set?}], newest first: the sets in sets.json and the dated children of Rekordbox's
    "02 Gigs" folder (with the library ids of every list below them, when `tracks` (catalogue) is given); an exported
    set's folder is that set, so it is listed once."""
    out = [
        {"name": s["name"], "date": s["date"], "ids": [t["id"] for t in s["tracks"]], "set": sid}
        for sid, s in load_json(sets.path(cfg)).get("sets", {}).items()
    ]
    lists = load_json(cfg["rekordboxIndex"]).get("playlists", [])
    by_rb = {t["rbId"]: i for i, t in (tracks or {}).items() if t.get("rbId")}
    seen = {(g["date"], g["name"]) for g in out}
    for folder in (p for p in lists if p["name"] == GIGS_FOLDER):
        for child in (p for p in lists if p.get("parentId") == folder["id"]):
            if (m := DATED.fullmatch(child["name"])) and (m[1], m[2]) not in seen:
                below, todo = [], [child]
                while todo:
                    p = todo.pop()
                    below += p.get("trackIds") or []
                    todo += [q for q in lists if q.get("parentId") == p["id"]]
                out.append({"name": m[2], "date": m[1], "ids": [by_rb[r] for r in below if r in by_rb]})
    return sorted(out, key=lambda g: g["date"], reverse=True)


def context(cfg):
    """Tag names, the library's BPM range and past gig names and dates: nothing else goes to Claude."""
    bpms = [t["bpm"] for t in audio.catalogue(cfg).values() if t["scope"] == "library" and t["bpm"]]
    return {
        "tags": tag_groups(cfg),
        "bpm": [round(min(bpms)), round(max(bpms))] if bpms else [],
        "gigs": [{"name": g["name"], "date": g["date"]} for g in gigs(cfg)],
    }


def check(cfg, body):
    """{constraints, given: the fields the body had (the rest are defaults)} or {error}."""
    c, err = validate(body, vocabulary(cfg))
    return {"error": err} if err else {"constraints": c, "given": [k for k in c if k in body]}


# --- the planner ---------------------------------------------------------------------------------------------------


def at(points, f):
    xs, ys = zip(*points)
    return float(np.interp(f, xs, ys))


def track_tags(cfg, tracks, vocab):
    """{id: tags} for the library tracks: their My Tags, plus for a track without a family tag the tags its Discogs
    styles (>= MIN_STYLE) map to through styleMap; `vocal` too when one of those styles is a sung one."""
    styles = load_json(audio.store_dir(cfg, "effnet") / "styles.json")
    out = {}
    for i, t in tracks.items():
        if t["scope"] != "library":
            continue
        own, top = set(t["myTags"]), {s for s, p in styles.get(i, []) if p >= MIN_STYLE}
        mapped = {x for s in top for x in cfg["styleMap"].get(s, []) if x in vocab}
        out[i] = (own if own & set(cfg["families"]) else own | mapped) | ({VOCAL} if top & VOCAL_STYLES else set())
    return out


class Pool:
    """The usable library tracks as arrays, scored per slot in one go: only tracks of an asked-for family (any family
    when none is asked) without an avoided style (or vocals, when asked)."""

    def __init__(self, cfg, c, tracks, skip, vocab):
        lib = rekordbox.library_tracks(cfg)
        energy = cfg["tagSets"].get("energy", {}).get("tags", [])
        avoid = set(c["styles"]["avoid"]) | ({VOCAL} if c["avoidVocals"] else set())
        families = set(c["families"]) or set(cfg["families"])
        tags = track_tags(cfg, tracks, vocab)
        self.ids = [
            i
            for i, t in tracks.items()
            if i in tags and t["bpm"] and lib.get(i, {}).get("duration") and i not in skip
            and tags[i] & families and not avoid & tags[i]
        ]  # fmt: skip
        ts = [tracks[i] for i in self.ids]
        self.t = ts
        self.bpm = np.array([t["bpm"] for t in ts], float)
        self.dur = np.array([lib[i]["duration"] for i in self.ids], float)
        self.energy = np.array([next((n + 1 for n, e in enumerate(energy) if e in t["myTags"]), np.nan) for t in ts])
        keys = [camelot(t["key"]) for t in ts]
        self.key = keys
        self.knum = np.array([int(k[:-1]) if k else -1 for k in keys])
        self.kmaj = np.array([k[-1] == "B" if k else False for k in keys])
        want = c["families"] | {s: INCLUDE for s in c["styles"]["include"]} | ({c["mood"]: 0.5} if "mood" in c else {})
        self.match = [[g for g in want if g in tags[i]] for i in self.ids]
        self.tags = np.array([sum(want[g] for g in m) for m in self.match], float)
        self.sim = np.zeros(len(ts))

    def score(self, c, f, prev):
        """Each track's score for a slot centred at duration fraction `f` (array), after track index `prev`."""
        b = c["bpm"]
        tb = np.interp(f, *zip(*b["curve"])) if "curve" in b else b["start"] + (b["end"] - b["start"]) * f
        d = np.abs(self.bpm - tb)
        s = self.tags + 3 * self.sim - 0.25 * d - 0.05 * d**2  # convex: rising tracks beat swapped pairs
        if pts := c["energy"]["curve"]:
            s -= np.nan_to_num(np.abs(self.energy - np.interp(f, *zip(*pts))), nan=0.5)
        if prev is not None:
            s -= 4 * (np.abs(self.bpm - self.bpm[prev]) > 0.06 * self.bpm[prev])
            if self.knum[prev] < 0:
                s -= 1
            else:
                d = (self.knum - self.knum[prev]) % 12
                mixes = (d == 0) | ((self.kmaj == self.kmaj[prev]) & ((d == 1) | (d == 11)))
                s -= np.where(self.knum < 0, 1, np.where(mixes, 0, 4))
        return s

    def why(self, j, ref):
        t = self.t[j]
        parts = [f"{round(t['bpm'])} BPM", *([self.key[j]] if self.key[j] else []), *self.match[j]]
        if not np.isnan(self.energy[j]):
            parts.append(f"e{int(self.energy[j])}")
        if ref:
            parts.append(f"{round(self.sim[j] * 100)}% like {ref}")
        return " · ".join(parts)


def sound(cfg, pool, ids):
    """Cosine of every pool track to the mean vector of `ids`, or None when there are no vectors for them."""
    index, vectors, _ = audio.load_store(audio.store_dir(cfg, cfg["audioModel"]))
    rows = [index[i]["row"] for i in ids if i in index]
    if vectors is None or not rows:
        return None
    mean = vectors[rows].mean(axis=0)
    mean /= np.linalg.norm(mean) or 1
    have = np.array([i in index for i in pool.ids])
    sims = np.zeros(len(pool.ids))
    sims[have] = vectors[[index[i]["row"] for i in pool.ids if i in index]] @ mean
    return sims


def plan(pool, c, locked):
    """Track indices filling the duration: a beam search, one slot per step; `locked` {slot: index} is kept. When the
    tracks run out first, the best plan that got furthest."""
    target = c["durationMin"] * 60
    beams, done, last = [(0.0, [], 0.0)], [], []  # (score, indices, seconds)
    last_lock = max(locked, default=-1)
    while beams:
        grown = []
        for score, seq, secs in beams:
            n = len(seq)
            s = pool.score(c, np.minimum(1, (secs + pool.dur / 2) / target), seq[-1] if seq else None)
            s[seq] = -np.inf
            s[[j for k, j in locked.items() if k != n]] = -np.inf
            options = [locked[n]] if n in locked else [j for j in np.argsort(-s)[:BEAM] if np.isfinite(s[j])]
            grown += [(score + s[j], [*seq, int(j)], secs + pool.dur[j]) for j in options]
        beams = []
        for b in sorted(grown, key=lambda b: -b[0]):
            if b[2] >= target and len(b[1]) > last_lock:
                done.append(b)
            elif len(beams) < BEAM:
                beams.append(b)
        last = beams or last
        if len(done) >= BEAM:
            break
    if done:
        return max(done, key=lambda b: b[0] / len(b[1]))[1]
    return max(last, key=lambda b: b[0])[1] if last else []


def section(start, minutes, last):
    edges = np.cumsum([minutes[s] * 60 for s in SECTIONS])
    if last:
        return [s for s in SECTIONS if minutes[s]][-1]
    return SECTIONS[min(int(np.searchsorted(edges, start, side="right")), len(SECTIONS) - 1)]


def build(cfg, body):
    """Plans a set from {constraints, id?, description?} and saves it: {ok, id, tracks, audio, note} or {error}."""
    vocab = vocabulary(cfg)
    c, err = validate((body or {}).get("constraints") if isinstance(body, dict) else None, vocab)
    if err:
        return {"error": err}
    sid = body.get("id")
    old = load_json(sets.path(cfg)).get("sets", {}).get(sid) if sid else {}
    if old is None:
        return {"error": f"unknown set: {sid}"}
    tracks = audio.catalogue(cfg)
    today = date.today().isoformat()
    past = [g for g in gigs(cfg, tracks) if not (sid and g.get("set") == sid) and g["date"] <= today]
    ref = next((g for g in past if g["name"].lower() == c.get("reference", "").lower()), None)
    locked = {n: t for n, t in enumerate(old.get("tracks", [])) if t.get("locked")}
    skip = {i for g in past[:RECENT] for i in g["ids"]} | {i for g in [ref] if g for i in g["ids"]}
    skip |= set(old.get("excluded", []))
    pool = Pool(cfg, c, tracks, skip - {t["id"] for t in locked.values()}, vocab)
    if not pool.ids:
        return {"error": "No library tracks fit the families and styles asked for, with a BPM and length to plan with"}
    note = ""
    sims = sound(cfg, pool, ref["ids"]) if ref else None
    if sims is not None:
        pool.sim = sims
    elif "reference" in c:
        note = f"Sound similarity skipped: {'no analysed tracks in' if ref else 'no past gig called'} {c['reference']}"
    where = {i: j for j, i in enumerate(pool.ids)}
    keep = {n: where[t["id"]] for n, t in locked.items() if t["id"] in where}
    seq = plan(pool, c, keep)
    if not seq:
        return {"error": "Could not plan any tracks; the set is unchanged"}
    used, rows, secs = set(seq), [], 0.0
    label = ref["name"] if sims is not None else None
    for n, j in enumerate(seq):
        s = pool.score(c, np.minimum(1, (secs + pool.dur / 2) / (c["durationMin"] * 60)), seq[n - 1] if n else None)
        alts = [int(a) for a in np.argsort(-s) if a not in used][:ALTS]
        row = {"id": pool.ids[j], "section": section(secs, c["sections"], n == len(seq) - 1)}
        row |= {"note": locked[n].get("note", ""), "locked": True} if n in keep else {"note": ""}
        row |= {"why": pool.why(j, label), "alts": [{"id": pool.ids[a], "why": pool.why(a, label)} for a in alts]}
        rows.append(row)
        secs += pool.dur[j]
    out = sets.save_set(
        cfg,
        {
            **({"id": sid} if sid else {}),
            "name": c["name"],
            "date": c.get("date") or old.get("date") or today,
            "description": body.get("description", old.get("description", "")),
            "constraints": c,
            "tracks": rows,
        },
    )
    if "error" in out:
        return out
    return {**out, "tracks": len(rows), "audio": sims is not None, "note": note}
