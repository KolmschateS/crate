"""Audio embeddings (the optional `audio` extra, see `make audio`): one vector per track and model, then similar
tracks, My Tag suggestions and a tag check. Read-only on the music; writes only under <crate home>/audio, /models and
tagcheck.json. Never writes tags: the app queues a chosen suggestion for rekordbox-write."""

import hashlib
import json
import os
import re
import shutil
import sys
import time
from collections import Counter
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from concurrent.futures.process import BrokenProcessPool
from importlib import metadata
from multiprocessing import get_context
from pathlib import Path
from urllib.request import urlopen

import numpy as np

from crate import rekordbox
from crate.records import update
from crate.rekordbox_write import family_of
from crate.state import save

NOT_INSTALLED = "The audio extra is not installed: run `make audio`"
NO_MODELS = "The audio models are missing: run `make audio`"
NOT_ANALYSED = "This track is not analysed yet: run Analyse"
MODELS_URL = "https://essentia.upf.edu/models/"
EFFNET, HEAD, CLASSES = (
    "discogs-effnet-bs64-1.pb",
    "genre_discogs400-discogs-effnet-1.pb",
    "genre_discogs400-discogs-effnet-1.json",
)
# name: (path under MODELS_URL, bytes, sha256). Essentia's models are CC BY-NC-SA 4.0: downloaded, never committed.
MODEL_FILES = {
    EFFNET: (
        "feature-extractors/discogs-effnet/" + EFFNET,
        18366619,
        "3ed9af50d5367c0b9c795b294b00e7599e4943244f4cbd376869f3bfc87721b1",
    ),
    HEAD: (
        "classification-heads/genre_discogs400/" + HEAD,
        2057977,
        "3885ba078a35249af94b8e5e4247689afac40deca4401a4bc888daf5a579c01c",
    ),
    CLASSES: (
        "classification-heads/genre_discogs400/" + CLASSES,
        14951,
        "2d367319d9b782ffa10f69abf0e805b3ac4e10899025e5bdbaceda3919b243e0",
    ),
}
SAVE_EVERY = 25  # tracks between saves, so a stopped run resumes where it was
TOP_STYLES = 10
MIN_STYLE = 0.1  # Discogs style probability below which a style suggests nothing
NEIGHBOURS = 10
WORKERS = 4
FILE_TIMEOUT = 120  # seconds one file may take before its worker is killed
EXCERPT = 30  # seconds; tracks longer than three excerpts are embedded from 25%, 50% and 75%


class Unavailable(Exception):
    pass


def installed():
    """Is the audio extra installed? (An uninstall can leave an empty essentia folder behind, so ask the metadata.)"""
    try:
        return bool(metadata.version("essentia-tensorflow"))
    except metadata.PackageNotFoundError:
        return False


def home(cfg):
    return cfg["state"].parent


def models_dir(cfg):
    return home(cfg) / "models"


def store_dir(cfg, model):
    return home(cfg) / "audio" / model


def load_json(path):
    return json.loads(path.read_text()) if path.exists() else {}


def progress(done, total, name):
    print(json.dumps({"event": "progress", "done": done, "total": total, "file": name}), file=sys.stderr, flush=True)


def number(v):
    try:
        return float(v) or None
    except (TypeError, ValueError):
        return None


def catalogue(cfg):
    """Library index and inbox tracks by id, with Rekordbox's My Tags, rating, BPM and key where it has the file."""
    rb = load_json(cfg["rekordboxIndex"]).get("tracks", {})
    by_path = {rekordbox.nfc(t["path"] or ""): (rid, t) for rid, t in rb.items()}
    out = {}
    for scope, path in (("library", cfg["libraryIndex"]), ("inbox", cfg["state"])):
        for tid, t in load_json(path).get("tracks", {}).items():
            if not t.get("path") or tid in out:
                continue
            rid, r = by_path.get(rekordbox.nfc(t["path"]), (None, {}))
            out[tid] = {
                "id": tid,
                "scope": scope,
                "path": t["path"],
                "artist": t.get("artist"),
                "title": t.get("title") or t.get("file"),
                "format": t.get("format"),
                "bpm": number(r.get("bpm")) or number(t.get("bpm")),
                "key": r.get("key") or t.get("key") or None,
                "rbId": rid,
                "myTags": r.get("myTags") or [],
                "rating": r.get("rating") or 0,
            }
    return out


def priority(tracks, families):
    """Ids in analysis order: Rekordbox ★5 without a family, then the 00 Inbox rule (no family or no rating), then the
    rest; stable within each group."""

    def rank(t):
        fam = family_of(t["myTags"], families)
        if t["rbId"] and t["rating"] == 5 and not fam:
            return 0
        return 1 if t["rbId"] and t["scope"] == "library" and not (fam and t["rating"]) else 2

    return sorted(tracks, key=lambda i: rank(tracks[i]))


# --- models --------------------------------------------------------------------------------------------------------


def valid(path, size, sha):
    return path.exists() and path.stat().st_size == size and hashlib.sha256(path.read_bytes()).hexdigest() == sha


def download_models(dest):
    """Fetch the model files that are missing or wrong into dest; a file is kept only when its size and sha256 match."""
    dest.mkdir(parents=True, exist_ok=True)
    got = []
    for name, (path, size, sha) in MODEL_FILES.items():
        if valid(dest / name, size, sha):
            continue
        with urlopen(MODELS_URL + path, timeout=120) as r:
            data = r.read()
        if len(data) != size or hashlib.sha256(data).hexdigest() != sha:
            return {"error": f"{name}: size or checksum mismatch, not saved"}
        tmp = dest / f".{name}.tmp"
        tmp.write_bytes(data)
        os.replace(tmp, dest / name)
        got.append(name)
    return {"ok": True, "downloaded": got}


_effnet = None


def _effnet_init(models):
    global _effnet
    import essentia

    essentia.log.warningActive = False
    import essentia.standard as es

    _effnet = (
        es.TensorflowPredictEffnetDiscogs(graphFilename=str(models / EFFNET), output="PartitionedCall:1"),
        es.TensorflowPredict2D(
            graphFilename=str(models / HEAD), input="serving_default_model_Placeholder", output="PartitionedCall:0"
        ),
    )


def _effnet_one(job):
    k, path = job
    import essentia.standard as es

    try:
        a = es.MonoLoader(filename=str(path), sampleRate=16000, resampleQuality=4)()
        n = EXCERPT * 16000
        segs = (
            [a]
            if len(a) <= 3 * n
            else [a[int(len(a) * f) - n // 2 : int(len(a) * f) + n // 2] for f in (0.25, 0.5, 0.75)]
        )
        emb = np.vstack([_effnet[0](s) for s in segs])
        return k, emb.mean(0), _effnet[1](emb).mean(0)
    except Exception as e:  # noqa: BLE001 - one unreadable file must not stop the run
        return k, None, str(e) or type(e).__name__


def _pool(fn, jobs, workers, init, initargs, timeout):
    """Runs `jobs` in a fresh pool, at most `workers` at a time; yields (job, result), or (job, None) for a job still
    running after `timeout` seconds (its pool is then killed). Returns (jobs to run again, jobs that were running
    when a worker died)."""
    todo, running, lost = list(jobs)[::-1], {}, []
    # spawn, not fork: TensorFlow does not survive a fork
    pool = ProcessPoolExecutor(workers, mp_context=get_context("spawn"), initializer=init, initargs=initargs)
    try:
        while running or (todo and not lost):
            while todo and not lost and len(running) < workers:
                j = todo.pop()
                running[pool.submit(fn, j)] = (j, time.monotonic())
            done, _ = wait(running, timeout=1, return_when=FIRST_COMPLETED)
            for f in done:
                j, _ = running.pop(f)
                if isinstance(f.exception(), BrokenProcessPool):
                    lost.append(j)
                else:
                    yield j, f.result()
            if late := [f for f, (_, t) in running.items() if time.monotonic() - t > timeout]:
                for f in late:
                    yield running.pop(f)[0], None
                for p in list(pool._processes.values()):  # private: no public way to stop a hung worker
                    p.kill()
                return [*todo, *(j for j, _ in running.values())], lost
        return todo, lost
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def pooled(fn, jobs, workers, init=None, initargs=(), timeout=FILE_TIMEOUT):
    """Yields (job, fn(job)) per job from worker processes, in any order. A worker that dies (a decoder's native
    crash) breaks the pool: the unfinished jobs go to a fresh pool of `workers`. A job that was running when two
    pools broke then runs alone in its own process, and yields (job, None) if it kills that one too. A job running
    longer than `timeout` seconds yields (job, None) and does not block the rest. (multiprocessing.Pool would instead
    wait for a lost result forever.)"""
    todo, struck = list(jobs), []
    while todo:
        todo, lost = yield from _pool(fn, todo, workers, init, initargs, timeout)
        for j in lost:
            if j not in struck:
                struck.append(j)
                todo.append(j)
            elif (yield from _pool(fn, [j], 1, init, initargs, timeout))[1]:
                yield j, None


def _effnet_run(paths, models):
    classes = [c.split("---")[-1] for c in json.loads((models / CLASSES).read_text())["classes"]]
    for (k, _), r in pooled(_effnet_one, list(enumerate(paths)), WORKERS, _effnet_init, (models,)):
        _, emb, p = r or (k, None, "the analyser crashed or hung on this file")
        if emb is None:
            yield k, None, p
        else:
            yield k, emb, [[classes[j], round(float(p[j]), 3)] for j in np.argsort(p)[::-1][:TOP_STYLES]]


def effnet(paths, models):
    """Yields (index into paths, mean embedding, top Discogs styles) or (index, None, error) per file, in any order."""
    if not all((models / n).exists() for n in MODEL_FILES):
        raise Unavailable(NO_MODELS)
    if not installed():
        raise Unavailable(NOT_INSTALLED)
    return _effnet_run(paths, models)


EMBEDDERS = {"effnet": effnet}


# --- store ---------------------------------------------------------------------------------------------------------


def load_store(d):
    """(index {id: {row, path, mtime, size}}, L2-normalised float32 vectors or None, styles {id: [[style, p]]})."""
    vectors = np.load(d / "vectors.npy") if (d / "vectors.npy").exists() else None
    return load_json(d / "index.json"), vectors, load_json(d / "styles.json")


def save_store(d, index, rows, styles):
    d.mkdir(parents=True, exist_ok=True)
    tmp = d / "vectors.tmp.npy"
    np.save(tmp, np.array(rows, np.float32))
    os.replace(tmp, d / "vectors.npy")
    save(d / "styles.json", styles)
    save(d / "index.json", index)  # last: every row it points at is already written


def analyze(cfg, model, limit=None):
    """Embed the tracks whose path, size or mtime changed since their vector was stored, in priority order."""
    if model not in EMBEDDERS:
        return {"error": f"unknown audio model: {model}"}
    tracks = catalogue(cfg)
    d = store_dir(cfg, model)
    index, vectors, styles = load_store(d)
    rows = list(vectors) if vectors is not None else []
    todo, cached = [], 0
    for i in priority(tracks, cfg["families"]):
        p = Path(tracks[i]["path"])
        if not p.is_file():
            continue
        st, e = p.stat(), index.get(i)
        if e and (e["path"], e["mtime"], e["size"]) == (str(p), st.st_mtime, st.st_size):
            cached += 1
        else:
            todo.append((i, p, st))
    todo = todo[:limit] if limit is not None else todo
    done, failed = 0, []
    try:
        results = EMBEDDERS[model]([p for _, p, _ in todo], models_dir(cfg)) if todo else []
        for n, (k, vec, extra) in enumerate(results, 1):
            i, p, st = todo[k]
            if vec is None:
                failed.append({"id": i, "error": extra})
            else:
                row = index[i]["row"] if i in index else len(rows)
                vec = (vec / (np.linalg.norm(vec) or 1)).astype(np.float32)
                rows[row:row + 1] = [vec]  # fmt: skip
                index[i] = {"row": row, "path": str(p), "mtime": st.st_mtime, "size": st.st_size}
                if extra is not None:
                    styles[i] = extra[:TOP_STYLES]
                done += 1
            progress(n, len(todo), p.name)
            if n % SAVE_EVERY == 0:
                save_store(d, index, rows, styles)
    except Unavailable as e:
        return {"error": str(e)}
    if done:
        save_store(d, index, rows, styles)
    return {"model": model, "analysed": done, "cached": cached, "failed": failed, "total": len(tracks)}


def status(cfg):
    tracks = catalogue(cfg)
    index = load_json(store_dir(cfg, cfg["audioModel"]) / "index.json")
    return {
        "model": cfg["audioModel"],
        "installed": installed(),
        "models": all((models_dir(cfg) / n).exists() for n in MODEL_FILES),
        "fpcalc": bool(shutil.which("fpcalc")),
        "analysed": sum(i in index for i in tracks),
        "total": len(tracks),
    }


# --- similar -------------------------------------------------------------------------------------------------------

CAMELOT = re.compile(r"(1[0-2]|[1-9])([AB])", re.IGNORECASE)
MUSICAL = re.compile(r"([A-G])([#♯b♭]?)\s*(m|min|minor|maj|major)?")
PITCH = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
ACCIDENTAL = {"": 0, "#": 1, "♯": 1, "b": -1, "♭": -1}


def camelot(name):
    """Camelot code ("8A") for a Camelot or musical key name ("8A", "Am", "F#m", "Db"), else None."""
    name = (name or "").strip()
    if m := CAMELOT.fullmatch(name):
        return f"{int(m[1])}{m[2].upper()}"
    if not (m := MUSICAL.fullmatch(name)):
        return None
    pc = PITCH[m[1]] + ACCIDENTAL[m[2]]
    minor = m[3] in ("m", "min", "minor")
    # each step on the wheel is a fifth (7 semitones); A minor and C major are 8
    return f"{((pc - (9 if minor else 0)) * 7 + 7) % 12 + 1}{'A' if minor else 'B'}"


def compatible(a, b):
    """Same key, one step on the wheel, or the relative major/minor."""
    (na, la), (nb, lb) = (int(a[:-1]), a[-1]), (int(b[:-1]), b[-1])
    return na == nb or (la == lb and (na - nb) % 12 in (1, 11))


def ranked(cfg, tid, tracks):
    """[(id, cosine)] best first over the other analysed catalogue tracks, or None when tid has no vector."""
    index, vectors, _ = load_store(store_dir(cfg, cfg["audioModel"]))
    if tid not in index or vectors is None:
        return None
    ids = [i for i in index if i in tracks and i != tid]
    sims = vectors[[index[i]["row"] for i in ids]] @ vectors[index[tid]["row"]] if ids else np.zeros(0)
    return [(ids[j], float(sims[j])) for j in np.argsort(-sims, kind="stable")]


def brief(t):
    return {k: t.get(k) for k in ("id", "scope", "artist", "title")}


def result(t, score, reason):
    return {**brief(t), "score": round(score, 4), "reason": reason}


def vocabulary(cfg):
    return [t for g in load_json(cfg["rekordboxIndex"]).get("tags", {}).values() for t in g]


def vinyl_tracks(cfg):
    """Vinyl tracks with My Tags in their note (vinyl.json notes.<release>.tracks.<position>.tags)."""
    vinyl = load_json(home(cfg) / "vinyl.json")
    out = {}
    for rid, note in vinyl.get("notes", {}).items():
        item = vinyl.get("items", {}).get(rid, {})
        for pos, n in (note.get("tracks") or {}).items():
            if n.get("tags"):
                tid = f"vinyl:{rid}:{pos}"
                title = f"{item.get('title') or ''} {pos}".strip()
                out[tid] = {
                    "id": tid,
                    "scope": "vinyl",
                    "artist": item.get("artist"),
                    "title": title,
                    "myTags": n["tags"],
                }
    return out


def tag_vectors(cfg, tracks):
    """(vocabulary, {id: track} of digital and vinyl tracks with a vocabulary tag, their L2-normalised tag vectors)."""
    vocab = vocabulary(cfg)
    pool = {i: t for i, t in {**tracks, **vinyl_tracks(cfg)}.items() if set(t["myTags"]) & set(vocab)}
    m = np.array([[t in pool[i]["myTags"] for t in vocab] for i in pool], float).reshape(len(pool), len(vocab))
    return vocab, pool, m / np.linalg.norm(m, axis=1, keepdims=True)


def similar_tags(cfg, tracks, tid, k):
    vocab, pool, m = tag_vectors(cfg, tracks)
    if tid not in pool:
        return {"error": "This track has no My Tags"}
    ids = list(pool)
    sims = m @ m[ids.index(tid)]
    out = []
    for j in np.argsort(-sims, kind="stable"):
        if ids[j] != tid and sims[j] > 0 and len(out) < k:
            shared = [t for t in vocab if t in pool[ids[j]]["myTags"] and t in pool[tid]["myTags"]]
            out.append(result(pool[ids[j]], float(sims[j]), "same tags: " + ", ".join(shared)))
    return {"id": tid, "mode": "tags", "results": out}


def sound_reason(t, s):
    """ "93% similar · 124 BPM · 8A", with BPM and key where the track has them."""
    bpm, key = t.get("bpm"), camelot(t.get("key")) or t.get("key")
    return " · ".join([f"{round(s * 100)}% similar", *([f"{round(bpm)} BPM"] if bpm else []), *([key] if key else [])])


def similar(cfg, tid, mode="sound", k=10):
    tracks = catalogue(cfg)
    if mode == "tags":
        return similar_tags(cfg, tracks, tid, k)
    if tid not in tracks:
        return {"error": f"unknown track: {tid}"}
    near = ranked(cfg, tid, tracks)
    if near is None:
        return {"error": NOT_ANALYSED}
    if mode == "sound":
        out = [result(tracks[i], s, sound_reason(tracks[i], s)) for i, s in near[:k]]
        return {"id": tid, "mode": mode, "results": out}
    me, key = tracks[tid], camelot(tracks[tid]["key"])
    if not (me["bpm"] and key):
        return {"error": "Mix needs this track's BPM and key"}
    out = []
    for i, s in near:
        t, c = tracks[i], camelot(tracks[i]["key"])
        if t["bpm"] and c and abs(t["bpm"] - me["bpm"]) <= 0.06 * me["bpm"] and compatible(key, c):
            out.append(result(t, s, f"{round(t['bpm'])} BPM · {c}"))
            if len(out) == k:
                break
    return {"id": tid, "mode": mode, "results": out}


# --- map -----------------------------------------------------------------------------------------------------------

MAP_SEED = 42
MAP_NEIGHBOURS = 15  # UMAP's default; fewer rows than this get PCA


def project(X):
    """(rows as 2D points scaled to 0..1 per axis, "umap" | "pca"): UMAP on cosine with a fixed seed, else PCA."""
    X = np.asarray(X, np.float32)
    if len(X) < 2:
        return np.full((len(X), 2), 0.5), "pca"
    try:
        import umap
    except ImportError:
        umap = None
    if umap and len(X) > MAP_NEIGHBOURS:
        layout = umap.UMAP(metric="cosine", random_state=MAP_SEED, n_jobs=1, compatibility_layout=True)
        Y, method = layout.fit_transform(X), "umap"
    else:
        c = X - X.mean(0)
        Y, method = c @ np.linalg.svd(c, full_matrices=False)[2][:2].T, "pca"
        Y = np.pad(Y, ((0, 0), (0, 2 - Y.shape[1])))  # one feature: one axis
    lo, span = Y.min(0), Y.max(0) - Y.min(0)
    return np.where(span > 0, (Y - lo) / np.where(span > 0, span, 1), 0.5), method


def map_inputs(cfg, mode):
    """(ids, rows): the analysed digital tracks' sound vectors, or the tagged digital and vinyl tracks' tag vectors."""
    tracks = catalogue(cfg)
    if mode == "tags":
        _, pool, m = tag_vectors(cfg, tracks)
        return list(pool), m
    index, vectors, _ = load_store(store_dir(cfg, cfg["audioModel"]))
    ids = [i for i in index if i in tracks] if vectors is not None else []
    return ids, vectors[[index[i]["row"] for i in ids]] if ids else np.zeros((0, 2), np.float32)


def map_points(cfg, mode):
    """Lays out the mode's tracks in 2D into <crate home>/map-<mode>.json, again only when its inputs changed."""
    ids, rows = map_inputs(cfg, mode)
    key = hashlib.sha256(json.dumps(ids).encode() + np.ascontiguousarray(rows).tobytes()).hexdigest()
    path = home(cfg) / f"map-{mode}.json"
    cache = load_json(path)
    cached = cache.get("key") == key
    if not cached:
        xy, method = project(rows)
        points = [{"id": i, "x": round(float(x), 4), "y": round(float(y), 4)} for i, (x, y) in zip(ids, xy)]
        cache = {"key": key, "method": method, "points": points}
        save(path, cache)
    return {"mode": mode, "count": len(cache["points"]), "method": cache["method"], "cached": cached}


# --- suggest and tag check -----------------------------------------------------------------------------------------


def suggest(cfg, tid):
    """Tags the track lacks: voted by its 10 nearest tagged sound neighbours (≥4), or mapped from its Discogs styles."""
    tracks = catalogue(cfg)
    if tid not in tracks:
        return {"error": f"unknown track: {tid}"}
    near = ranked(cfg, tid, tracks)
    if near is None:
        return {"error": NOT_ANALYSED}
    vocab, mine = vocabulary(cfg), set(tracks[tid]["myTags"])
    nb = [i for i, _ in near if tracks[i]["myTags"]][:NEIGHBOURS]
    votes = Counter(t for i in nb for t in set(tracks[i]["myTags"]))
    out = [
        {"tag": t, "source": "neighbours", "score": c / NEIGHBOURS, "why": f"{c}/{NEIGHBOURS} neighbours: {t}"}
        for t, c in votes.most_common()
        if c >= 4 and t not in mine
    ]
    best = {}
    for style, p in load_json(store_dir(cfg, "effnet") / "styles.json").get(tid, []):
        for t in cfg["styleMap"].get(style, []) if p >= MIN_STYLE else []:
            if t in vocab and t not in mine and p > best.get(t, (0, ""))[0]:
                best[t] = (p, style)
    out += [{"tag": t, "source": "discogs", "score": p, "why": f"Discogs: {s} {p:.2f}"} for t, (p, s) in best.items()]
    return {"id": tid, "suggestions": out}


KINDS = ("outlier", "missing")


def tagcheck(cfg):
    """Tagged tracks whose family <20% of their 10 nearest tagged neighbours share (outliers), and non-family tags
    ≥6 of those neighbours share but the track lacks (missing); minus the ignored items in tagcheck.json."""
    tracks, fams = catalogue(cfg), cfg["families"]
    index, vectors, _ = load_store(store_dir(cfg, cfg["audioModel"]))
    ids = [i for i in index if i in tracks and tracks[i]["myTags"]]
    ignored = {(x["id"], x["kind"], x["tag"]) for x in load_json(home(cfg) / "tagcheck.json").get("ignored", [])}
    outliers, missing = [], []
    if len(ids) < 2:
        return {"outliers": outliers, "missing": missing}
    v = vectors[[index[i]["row"] for i in ids]]
    sims = v @ v.T  # shortcut: n×n in memory, ~16 MB for 2,000 tagged tracks; go blockwise past ~10k
    np.fill_diagonal(sims, -np.inf)
    for r, i in enumerate(ids):
        tags = tracks[i]["myTags"]
        nb = [tracks[ids[j]]["myTags"] for j in np.argsort(-sims[r], kind="stable")[: min(NEIGHBOURS, len(ids) - 1)]]
        info = brief(tracks[i])
        if fam := [f for f in fams if f in tags]:
            share = sum(any(f in t for f in fam) for t in nb) / len(nb)
            if share < 0.2 and (i, "outlier", fam[0]) not in ignored:
                major = Counter(f for t in nb for f in fams if f in t).most_common(1)
                outliers.append(
                    {
                        **info,
                        "kind": "outlier",
                        "tag": fam[0],
                        "majority": major[0][0] if major else None,
                        "majorityCount": major[0][1] if major else 0,
                        "share": share,
                    }
                )
        for t, c in Counter(x for n in nb for x in set(n) if x not in fams).items():
            if c >= 6 and t not in tags and (i, "missing", t) not in ignored:
                missing.append({**info, "kind": "missing", "tag": t, "count": c})
    return {"outliers": outliers, "missing": missing}


def ignore(cfg, body):
    if not (
        isinstance(body, dict)
        and isinstance(body.get("id"), str)
        and body.get("kind") in KINDS
        and isinstance(body.get("tag"), str)
    ):
        return {"error": "body must be {id: string, kind: outlier|missing, tag: string}"}
    item = {k: body[k] for k in ("id", "kind", "tag")}

    def fn(data):
        ignored = data.setdefault("ignored", [])
        if item not in ignored:
            ignored.append(item)

    update(home(cfg) / "tagcheck.json", fn)
    return {"ok": True}
