"""Genre compass: a fixed angle per My Tag, so tags that share tracks sit next to each other on a circle.

Spectral circular ordering: the positive pointwise mutual information (PPMI) of the tags' co-occurrence over tagged tracks (Rekordbox
and vinyl), then atan2 of the first two non-trivial eigenvectors of the normalised similarity. 0° is the top,
angles run clockwise. Computed once into compass.json and frozen, so a track's fingerprint keeps its shape.
"""

from datetime import UTC, datetime

import numpy as np

from crate import audio
from crate.state import save

VERSION = 1
# The fingerprint draws the "use" category and the tag sets (settings `tagSets`) as their own layers (grain,
# inversion, bars, arrows), not as directions.
LAYERS = {"use"}
MIN_GAP = 20  # degrees between two families


def gaps(angles):
    """(start, width) of the arcs between consecutive angles, clockwise."""
    a = sorted(angles)
    return [(a[i], (a[(i + 1) % len(a)] - a[i]) % 360 or 360) for i in range(len(a))]


def spread(fams):
    """Nudges families closer than MIN_GAP apart, each pair symmetrically, until every gap is wide enough."""
    for _ in range(500):
        order = sorted(fams, key=fams.get)
        tight = False
        for i, f in enumerate(order):
            g = order[(i + 1) % len(order)]
            d = (fams[g] - fams[f]) % 360
            if len(order) > 1 and d < MIN_GAP - 1e-6:
                fams[f] = (fams[f] - (MIN_GAP - d) / 2) % 360
                fams[g] = (fams[g] + (MIN_GAP - d) / 2) % 360
                tight = True
        if not tight:
            return fams
    return fams


def spectral(sim, counts):
    """Angles (degrees, clockwise from the top) of the rows of a similarity matrix."""
    a = sim + 1e-3  # keeps the graph connected, so the eigenvectors are well defined
    np.fill_diagonal(a, 0)
    d = a.sum(1)
    _, vec = np.linalg.eigh(a / np.sqrt(np.outer(d, d)))
    u = vec[:, [-2, -3]] / np.sqrt(d)[:, None]  # the last one is the trivial sqrt(degree) vector
    ang = np.degrees(np.arctan2(u[:, 1], u[:, 0]))
    # Canonical turn: the most used tag at the top, the second most used clockwise of it.
    top, second = np.argsort(-counts, kind="stable")[:2]
    ang = (ang - ang[top]) % 360
    if ang[second] > 180:
        ang = (-ang) % 360
    return ang


def place(vocab, families, tag_lists):
    """{tag: degrees} for every tag in vocab; `families` are spread out, tags without data sit between families."""
    idx = {t: i for i, t in enumerate(vocab)}
    rows = [cols for tags in tag_lists if (cols := [idx[t] for t in set(tags) if t in idx])]
    x = np.zeros((len(rows), len(vocab)))
    for r, cols in enumerate(rows):
        x[r, cols] = 1
    co = x.T @ x
    n = np.diag(co).copy()
    # Positive pointwise mutual information: how much more often two tags share a track than chance would give.
    with np.errstate(divide="ignore"):
        sim = np.maximum(np.log(co * len(rows) / np.maximum(np.outer(n, n), 1)), 0)
    np.fill_diagonal(sim, 0)
    known = [i for i in range(len(vocab)) if sim[i].sum() > 0]
    out = {}
    if len(known) >= 3:
        ang = spectral(sim[np.ix_(known, known)], n[known])
        out = {vocab[i]: float(a) for i, a in zip(known, ang)}
    # Without any family data the families go evenly round the circle; one without data goes in the widest gap.
    fams = {f: out[f] for f in families if f in out} or {f: 360 * i / len(families) for i, f in enumerate(families)}
    for f in families:
        if f not in fams:
            start, width = max(gaps(fams.values()), key=lambda g: g[1])
            fams[f] = (start + width / 2) % 360
    out.update(spread(fams))
    missing = [t for t in vocab if t not in out]
    arcs = gaps(fams.values()) if fams else [(0, 360)]
    for j, arc in enumerate(arcs):  # round-robin over the arcs between families, evenly inside each arc
        mine = missing[j :: len(arcs)]
        for k, t in enumerate(mine):
            out[t] = (arc[0] + arc[1] * (k + 1) / (len(mine) + 1)) % 360
    return {t: round(out[t], 1) % 360 for t in vocab}


def build(cfg, rebuild=False):
    path = audio.home(cfg) / "compass.json"
    if path.exists() and not rebuild:
        return {**audio.load_json(path), "frozen": True}
    groups = audio.load_json(cfg["rekordboxIndex"]).get("tags", {})
    families = list(dict.fromkeys([*cfg["families"], *groups.get("family", [])]))
    sets = {t for s in cfg["tagSets"].values() for t in s["tags"]}
    vocab = [*families, *(t for g, ts in groups.items() if g not in LAYERS for t in ts if t not in sets)]
    vocab = list(dict.fromkeys(vocab))
    rb = audio.load_json(cfg["rekordboxIndex"]).get("tracks", {})
    lists = [t.get("myTags") or [] for t in rb.values()] + [t["myTags"] for t in audio.vinyl_tracks(cfg).values()]
    styles = set(groups.get("style", []))
    out = {
        "version": VERSION,
        "createdAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "angles": place(vocab, families, lists),
        "kind": {t: "family" if t in families else "style" if t in styles else "other" for t in vocab},
    }
    save(path, out)
    return out
