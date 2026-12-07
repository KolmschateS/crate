"""Same recordings across the library and the inbox, by Chromaprint fingerprint (fpcalc -raw). Reports groups in
dupes.json; never moves or deletes a file."""

import json
import os
import shutil
import subprocess
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

import numpy as np

from crate.audio import catalogue, home, load_json
from crate.scan import parallel
from crate.state import save

NO_FPCALC = "fpcalc (Chromaprint) is not installed: run `make audio`"
LENGTH = 120  # seconds fingerprinted from the start; one item is ~0.124 s
# Two fingerprints are one recording when, at the offset most of their identical items agree on, at most THRESHOLD of
# the bits differ over at least MIN_OVERLAP aligned items (~12 s). The same audio re-encoded (MP3 vs AIFF) differs in
# roughly 0.02-0.15 of its bits, unrelated music in about 0.5; 0.25 leaves room for a different master or fade.
THRESHOLD = 0.25
MIN_OVERLAP = 100
MIN_VOTES = 10  # identical items at one offset before two tracks are compared at all
COMMON = 50  # item values this frequent (silence, test tones) don't vote


def fingerprint(path):
    r = subprocess.run(
        ["fpcalc", "-raw", "-json", "-length", str(LENGTH), str(path)],
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )
    if r.returncode:
        raise RuntimeError(r.stderr.strip() or f"fpcalc exited with {r.returncode}")
    return json.loads(r.stdout)["fingerprint"]


def ber(a, b, offset):
    """Bit error rate where a[i] lines up with b[i - offset]; 1.0 if they overlap by fewer than MIN_OVERLAP items."""
    a, b = (a[offset:], b) if offset >= 0 else (a, b[-offset:])
    n = min(len(a), len(b))
    return float(np.bitwise_count(a[:n] ^ b[:n]).sum()) / (32 * n) if n >= MIN_OVERLAP else 1.0


def groups(fps):
    """Lists of ids (≥2) whose fingerprints match; fps maps id -> uint32 array."""
    hits = defaultdict(list)
    for t, fp in fps.items():
        for pos, v in enumerate(fp.tolist()):
            hits[v].append((t, pos))
    votes = Counter()
    for h in hits.values():
        if len(h) <= COMMON:
            for (a, pa), (b, pb) in combinations(h, 2):
                if a != b:
                    votes[(a, b, pa - pb) if a < b else (b, a, pb - pa)] += 1
    best = {}
    for (a, b, o), n in votes.items():
        if n >= MIN_VOTES and n > best.get((a, b), (0, 0))[0]:
            best[(a, b)] = (n, o)
    parent = {t: t for t in fps}

    def root(t):
        while parent[t] != t:
            t = parent[t]
        return t

    for (a, b), (_, o) in best.items():
        if ber(fps[a], fps[b], o) <= THRESHOLD:
            parent[root(a)] = root(b)
    out = defaultdict(list)
    for t in fps:
        out[root(t)].append(t)
    return [g for g in out.values() if len(g) > 1]


def _fingerprint_or_error(p):
    try:
        return fingerprint(p)
    except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired) as e:
        return str(e)


def run(cfg):
    if not shutil.which("fpcalc"):
        return {"error": NO_FPCALC}
    tracks = catalogue(cfg)
    cache_file = home(cfg) / "fingerprints.json"
    cache = load_json(cache_file)
    fps, todo, failed = {}, [], []
    for i, t in tracks.items():
        p = Path(t["path"])
        if not p.is_file():
            continue
        e = cache.get(str(p))
        if e and e["mtime"] == p.stat().st_mtime:
            fps[i] = e["fp"]
        else:
            todo.append((i, p))
    for (i, p), fp in zip(todo, parallel(_fingerprint_or_error, [p for _, p in todo])):
        if isinstance(fp, str):
            failed.append({"id": i, "error": fp})
        else:
            fps[i] = fp
            cache[str(p)] = {"mtime": p.stat().st_mtime, "fp": fp}
    if todo:
        tmp = cache_file.with_name(cache_file.name + ".tmp")
        tmp.write_text(json.dumps(cache))  # compact: ~1,000 numbers per track
        os.replace(tmp, cache_file)
    found = groups({i: np.array(fp, np.int64).astype(np.uint32) for i, fp in fps.items()})
    keys = ("id", "scope", "path", "artist", "title", "format")
    out = {
        "groups": [[{k: tracks[i][k] for k in keys} for i in g] for g in found],
        "tracks": len(fps),
        "failed": failed,
    }
    save(home(cfg) / "dupes.json", out)
    return out
