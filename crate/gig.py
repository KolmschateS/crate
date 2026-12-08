"""The gig planner: constraints (from the DJ's description, via Claude in the app) -> the rows of a gig playlist folder.

`context` is all Claude sees of the library: tag names, the BPM range and past gig names and dates. `build` fills the
duration slot by slot with a beam search over the library, following the BPM and energy curves, mixing by Camelot key,
preferring the asked-for tags (and the sound of a reference gig, when tracks are analysed), and skipping the tracks of
the last three gigs and those swapped out of the set. Only tracks of an asked-for family are planned (any family when
none is asked): a track's own My Tags, or for a track without a family tag the tags its Discogs styles map to.
A gig is a playlist folder `02 Gigs/<date> <name>` with a list per section; its constraints, locks, swapped-out
tracks and the planner's picks live in the sidecar gigs.json under the folder's id."""

import re
from datetime import date
from uuid import uuid4

import numpy as np

from crate import audio, playlists, rekordbox, sets
from crate.audio import load_json
from crate.records import update
from crate.vocab import camelot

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


def below(nodes, i):
    """Rekordbox ids of every list under node `i` (itself included), in tree order."""
    return [t for n in nodes if n["id"] == i for t in n.get("trackIds") or []] + [
        t for n in nodes if n["parentId"] == i for t in below(nodes, n["id"])
    ]


def gigs(cfg, tracks=None):
    """Past gigs [{id, name, date, ids}], newest first: the dated children of "02 Gigs" in the playlist tree with the
    queued changes applied, with the library ids of every list below them when `tracks` (catalogue) is given."""
    nodes = playlists.show(cfg).get("nodes", [])
    by_rb = {t["rbId"]: i for i, t in (tracks or {}).items() if t.get("rbId")}
    out = []
    for folder in (n for n in nodes if n["name"] == GIGS_FOLDER and n["kind"] == "folder"):
        for child in (n for n in nodes if n["parentId"] == folder["id"]):
            if m := DATED.fullmatch(child["name"]):
                ids = [by_rb[r] for r in below(nodes, child["id"]) if r in by_rb]
                out.append({"id": child["id"], "name": m[2], "date": m[1], "ids": ids})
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
    """Plans the gig for playlist folder `id` from {constraints, id, description?}: afresh, or, when the folder is in the
    playlist tree, again around its locked tracks and without the swapped-out ones. Constraints, description and each
    pick's why and alternatives go to the folder's sidecar entry; the app turns the rows into playlist ops.
    Returns {ok, id, rows: [{id, rbId, artist, title, section, why, alts: [{id, rbId, artist, title, why}], locked?}],
    name, date, audio, note}."""
    vocab = vocabulary(cfg)
    body = body if isinstance(body, dict) else {}
    c, err = validate(body.get("constraints"), vocab)
    if err:
        return {"error": err}
    fid = body.get("id")
    if not (isinstance(fid, str) and 0 < len(fid) <= 200):
        return {"error": "id must be the playlist folder to plan into"}
    old = load_json(path(cfg)).get("gigs", {}).get(fid, {})
    tracks = audio.catalogue(cfg)
    by_rb = {t["rbId"]: i for i, t in tracks.items() if t["rbId"]}
    current = [by_rb[r] for r in below(playlists.show(cfg).get("nodes", []), fid) if r in by_rb]
    today = date.today().isoformat()
    past = [g for g in gigs(cfg, tracks) if g["id"] != fid and g["date"] <= today]
    ref = next((g for g in past if g["name"].lower() == c.get("reference", "").lower()), None)
    pinned = set(old.get("locked", []))
    locked = {n: i for n, i in enumerate(current) if tracks[i]["rbId"] in pinned}
    skip = {i for g in past[:RECENT] for i in g["ids"]} | {i for g in [ref] if g for i in g["ids"]}
    skip |= set(old.get("excluded", []))
    pool = Pool(cfg, c, tracks, skip - set(locked.values()), vocab)
    if not pool.ids:
        return {"error": "No library tracks fit the families and styles asked for, with a BPM and length to plan with"}
    note = ""
    sims = sound(cfg, pool, ref["ids"]) if ref else None
    if sims is not None:
        pool.sim = sims
    elif "reference" in c:
        note = f"Sound similarity skipped: {'no analysed tracks in' if ref else 'no past gig called'} {c['reference']}"
    where = {i: j for j, i in enumerate(pool.ids)}
    keep = {n: where[i] for n, i in locked.items() if i in where}
    seq = plan(pool, c, keep)
    if not seq:
        return {"error": "Could not plan any tracks; the gig is unchanged"}
    used, rows, secs = set(seq), [], 0.0
    label = ref["name"] if sims is not None else None

    def pick(j):
        t = pool.t[j]
        return {"id": t["id"], "rbId": t["rbId"], "artist": t["artist"], "title": t["title"], "why": pool.why(j, label)}

    for n, j in enumerate(seq):
        s = pool.score(c, np.minimum(1, (secs + pool.dur / 2) / (c["durationMin"] * 60)), seq[n - 1] if n else None)
        alts = [pick(int(a)) for a in np.argsort(-s) if a not in used and pool.t[a]["rbId"]][:ALTS]
        row = pick(j) | {"section": section(secs, c["sections"], n == len(seq) - 1), "alts": alts}
        rows.append(row | ({"locked": True} if n in keep else {}))
        secs += pool.dur[j]
    picks = {r["rbId"]: {"why": r["why"], "alts": r["alts"]} for r in rows if r["rbId"]}
    keep_lists = {k: old.get(k, []) for k in ("locked", "excluded")}
    description = body.get("description", old.get("description", ""))
    out = save(cfg, {"id": fid, "constraints": c, "description": description, "picks": picks, **keep_lists})
    if "error" in out:
        return out
    return {"ok": True, "id": fid, "rows": rows, "name": c["name"], "date": c.get("date") or today,
            "audio": sims is not None, "note": note}  # fmt: skip


# --- the sidecar: gigs.json {migrated?, gigs: {<folder id>: {constraints, description, locked, excluded, picks}}} ---


def path(cfg):
    return cfg["state"].parent / "gigs.json"


def id_list(v):
    return isinstance(v, list) and len(v) <= 500 and all(isinstance(i, str) for i in v)


def save(cfg, body):
    """Merges {id, constraints?, description?, locked?, excluded?, picks?} into gig `id` (a playlist folder id; picks
    per Rekordbox id). `locked`: Rekordbox ids that stay on Regenerate; `excluded`: library ids it leaves out."""
    if not isinstance(body, dict) or not (isinstance(body.get("id"), str) and 0 < len(body["id"]) <= 200):
        return {"error": "id must be a playlist folder id"}
    for k in ("locked", "excluded"):
        if k in body and not id_list(body[k]):
            return {"error": f"{k} must be a list of at most 500 ids"}
    if "constraints" in body and not isinstance(body["constraints"], dict):
        return {"error": "constraints must be an object"}
    if "description" in body and not (isinstance(body["description"], str) and len(body["description"]) <= 1000):
        return {"error": "description must be at most 1000 characters"}
    picks = body.get("picks", {})
    if not (isinstance(picks, dict) and len(picks) <= 500 and all(isinstance(p, dict) for p in picks.values())):
        return {"error": "picks must be {<rekordbox id>: {why, alts}}"}

    def fn(data):
        g = data.setdefault("gigs", {}).setdefault(body["id"], {})
        g.update({k: body[k] for k in ("constraints", "description", "locked", "excluded") if k in body})
        if "picks" in body:
            g["picks"] = g.get("picks", {}) | picks

    update(path(cfg), fn)
    return {"ok": True}


def migrate(cfg):
    """Once (after a Rekordbox sync): the sets in sets.json become gig folders `02 Gigs/<date> <name>` as queued
    playlist ops, a list per non-empty section in section order (tracks not in Rekordbox skipped), their planner fields
    the folder's sidecar entry. A set exported there before stays as it is and is handed to the user: it leaves
    rekordbox-owned.json, so writes no longer rebuild it (nor `02 Gigs`, so new gigs can go in it). sets.json stays."""
    nothing = {"ok": True, "migrated": 0, "skipped": 0}
    if load_json(path(cfg)).get("migrated") or not playlists.context(cfg):
        return nothing
    old = load_json(sets.path(cfg)).get("sets", {})
    owned_file = cfg["rekordboxIndex"].parent / "rekordbox-owned.json"
    exported = set(load_json(owned_file).get("sets", []))
    nodes = playlists.show(cfg)["nodes"]

    def kids(p):
        return [n for n in nodes if n["parentId"] == p]

    def subtree(i):
        return {i} | {x for n in kids(i) for x in subtree(n["id"])}

    top = next((n for n in kids("root") if n["kind"] == "folder" and n["name"] == GIGS_FOLDER), None)
    cid = {i: t["rbId"] for i, t in audio.catalogue(cfg).items() if t["rbId"]}
    parent, count = (top["id"], len(kids(top["id"]))) if top else (f"tmp:{uuid4()}", 0)
    release, ops, side, skipped = {top["id"]} if top else set(), [], {}, 0

    def meta(s):
        rows = [t for t in s["tracks"] if t["id"] in cid]

        def alts(t):
            return [a | {"rbId": cid[a["id"]]} for a in t.get("alts", []) if a["id"] in cid]

        return {
            **({"constraints": s["constraints"]} if s.get("constraints") else {}),
            "description": s.get("description", ""),
            "locked": [cid[t["id"]] for t in rows if t.get("locked")],
            "excluded": s.get("excluded", []),
            "picks": {cid[t["id"]]: {"why": t["why"], "alts": alts(t)} for t in rows if "why" in t},
        }

    for sid, s in sorted(old.items(), key=lambda kv: kv[1]["date"]):
        name = f"{s['date']} {s['name']}"[: playlists.MAX_NAME]
        there = next((n for n in kids(top["id"]) if n["name"] == name), None) if top and sid in exported else None
        if there:
            side[there["id"]] = meta(s)
            release |= subtree(there["id"])
            continue
        if not top and not ops:
            ops.append({"type": "createFolder", "tempId": parent, "name": GIGS_FOLDER, "parentId": "root",
                        "index": len(kids("root"))})  # fmt: skip
        fid, k = f"tmp:{uuid4()}", 0
        ops.append({"type": "createFolder", "tempId": fid, "name": name, "parentId": parent, "index": count})
        count += 1
        for sec in SECTIONS:
            rows = [t["id"] for t in s["tracks"] if t["section"] == sec]
            skipped += sum(i not in cid for i in rows)
            if cids := [cid[i] for i in rows if i in cid]:
                lid = f"tmp:{uuid4()}"
                ops.append({"type": "createList", "tempId": lid, "name": sec, "parentId": fid, "index": k})
                ops.append({"type": "addTracks", "listId": lid, "trackIds": cids, "index": 0})
                k += 1
        side[fid] = meta(s)
    if exported or release & set(load_json(owned_file).get("ids", [])):

        def hand_over(d):
            d["ids"] = [i for i in d.get("ids", []) if i not in release]
            d.pop("sets", None)

        update(owned_file, hand_over)
    # shortcut: more than 500 ops go in batches; a failing later batch leaves the earlier ones queued (rerun duplicates).
    for k in range(0, len(ops), playlists.MAX_OPS):
        if "error" in (out := playlists.add(cfg, {"ops": ops[k : k + playlists.MAX_OPS]})):
            return out
    update(path(cfg), lambda d: (d.setdefault("gigs", {}).update(side), d.update(migrated=True)))
    return {"ok": True, "migrated": len(side), "skipped": skipped}
