"""Edits to the user's own Rekordbox playlist tree, queued in playlist-ops.json until a write puts them in master.db.

Ops name nodes and tracks by identity (Rekordbox playlist and content ids; `tmp:` ids for nodes they create) and
positions by an anchor (the sibling or track right before them, falling back to the index), so they still apply when
the tree changed in Rekordbox since. An op whose node or track is gone is a conflict: skipped and kept until dismissed.
Crate's own playlists (rekordbox-owned.json) are locked: they are rebuilt on every write, so ops on them are refused."""

import json
import re
from collections import Counter
from datetime import UTC, datetime
from uuid import uuid4

from crate.records import update

SEP = " › "
MAX_NAME = 128
MAX_OPS = 500
MAX_TRACKS = 5000
TEMP = re.compile(r"tmp:[A-Za-z0-9-]{1,64}")
FIELDS = {
    "createFolder": ("tempId", "name", "parentId", "index"),
    "createList": ("tempId", "name", "parentId", "index"),
    "rename": ("id", "name"),
    "moveNode": ("id", "parentId", "index"),
    "deleteNode": ("id",),
    "duplicate": ("id", "tempId", "parentId", "index"),
    "addTracks": ("listId", "trackIds", "index"),
    "moveTracks": ("listId", "entries", "toIndex"),
    "removeTracks": ("listId", "entries"),
    "setOrder": ("listId", "trackIds"),
}


class Invalid(Exception):
    """An op that can never apply: refused when it is added, a conflict when it is replayed."""


class Gone(Exception):
    """A node or track the op names is missing: `args[0]` is the message when adding, `reason` the conflict."""

    def __init__(self, message, reason):
        super().__init__(message)
        self.reason = reason


def count(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


def is_index(v):
    return type(v) is int and v >= 0


def check(op):
    """The op with only its known fields, or Invalid for a malformed one."""
    if not isinstance(op, dict) or op.get("type") not in FIELDS:
        raise Invalid(f"unknown op: {op.get('type') if isinstance(op, dict) else op!r}")
    t = op["type"]
    out = {"type": t, **{k: op.get(k) for k in FIELDS[t]}}
    for k in ("id", "listId", "parentId"):
        if k in out and not (isinstance(out[k], str) and 0 < len(out[k]) <= 200):
            raise Invalid(f"{t}: {k} must be a playlist id")
    if "tempId" in out and not (isinstance(out["tempId"], str) and TEMP.fullmatch(out["tempId"])):
        raise Invalid(f"{t}: tempId must look like tmp:<uuid>")
    if "name" in out and not (isinstance(out["name"], str) and out["name"].strip() and len(out["name"]) <= MAX_NAME):
        raise Invalid(f"{t}: the name must be 1–{MAX_NAME} characters")
    for k in ("index", "toIndex"):
        if k in out and not is_index(out[k]):
            raise Invalid(f"{t}: {k} must be a whole number from 0")
    ids = out.get("trackIds")
    if "trackIds" in out and not (
        isinstance(ids, list) and 0 < len(ids) <= MAX_TRACKS and all(isinstance(i, str) for i in ids)
    ):
        raise Invalid(f"{t}: trackIds must be 1–{MAX_TRACKS} track ids")
    es = out.get("entries")
    if "entries" in out and not (
        isinstance(es, list)
        and 0 < len(es) <= MAX_TRACKS
        and all(isinstance(e, dict) and isinstance(e.get("trackId"), str) and is_index(e.get("occurrence")) for e in es)
    ):
        raise Invalid(f"{t}: entries must be 1–{MAX_TRACKS} {{trackId, occurrence}}")
    if es:
        out["entries"] = [{"trackId": e["trackId"], "occurrence": e["occurrence"]} for e in es]
    if "name" in out:
        out["name"] = out["name"].strip()
    return out


def ident(ids, p):
    """The track at position p as [trackId, occurrence]: which of the list's copies of that track it is."""
    return [ids[p], ids[:p].count(ids[p])]


def find(ids, track, occurrence):
    """Position of the occurrence-th copy of track in ids, or None."""
    seen = 0
    for p, i in enumerate(ids):
        if i == track:
            if seen == occurrence:
                return p
            seen += 1
    return None


class Tree:
    """The playlist tree while ops are applied: nodes by id and each parent's children in order. Every applied op
    records `effects`, the same change in positions of the tree as it was right before it (for the writer)."""

    def __init__(self, base, tracks, owned):
        self.tracks, self.effects, self.deleted, self.entry = tracks, [], [], None
        self.nodes = {
            n["id"]: {
                "id": n["id"],
                "name": n["name"],
                "parentId": n["parentId"],
                "kind": n["kind"],
                "trackIds": list(n.get("trackIds") or []),
                "locked": n["id"] in owned,
                "pending": False,
            }
            for n in base
        }
        self.kids = {}
        for n in base:
            self.kids.setdefault(n["parentId"], []).append(n["id"])

    # --- lookups ---

    def node(self, i):
        if i not in self.nodes:
            raise Gone(f"unknown playlist: {i}", None)
        return self.nodes[i]

    def path(self, i):
        names = []
        while i in self.nodes:
            names.append(self.nodes[i]["name"])
            i = self.nodes[i]["parentId"]
        return SEP.join(reversed(names))

    def where(self, parent):
        return "the top level" if parent == "root" else self.path(parent)

    def below(self, i):
        """i and everything inside it, parents first."""
        out = [i]
        for k in self.kids.get(i, []):
            out += self.below(k)
        return out

    def editable(self, n):
        if n["locked"]:
            raise Invalid(f'"{n["name"]}" is managed by Crate and rebuilt on every write; duplicate it to edit a copy')
        return n

    def folder(self, i):
        """The parent `i` ("root" or an unlocked folder)."""
        if i != "root":
            n = self.editable(self.node(i))
            if n["kind"] != "folder":
                raise Invalid(f'"{n["name"]}" is not a folder')
        return i

    def playlist(self, i):
        n = self.editable(self.node(i))
        if n["kind"] == "smart":
            raise Invalid(f'"{n["name"]}" is a smart list: Rekordbox does not store its tracks')
        if n["kind"] != "list":
            raise Invalid(f'"{n["name"]}" is not a list')
        return n

    def fresh(self, i):
        if i in self.nodes:
            raise Invalid(f"{i} is already used")
        return i

    def positions(self, n, entries):
        out = []
        for e in entries:
            p = find(n["trackIds"], e["trackId"], e["occurrence"])
            if p is None or p in out:
                raise Gone(
                    f"track {e['trackId']} #{e['occurrence']} is not in {n['name']}",
                    f"a track is no longer in {n['name']}",
                )
            out.append(p)
        return sorted(out)

    def known(self, ids):
        for i in ids:
            if i not in self.tracks:
                raise Gone(f"unknown track: {i}", "a track is no longer in Rekordbox")

    # --- positions ---

    def slot(self, siblings, op):
        """Where a node goes among `siblings`: after its anchor, else at its index."""
        after = op.get("after")
        if after is None:
            return 0
        return siblings.index(after) + 1 if after in siblings else min(op["index"], len(siblings))

    def anchor(self, siblings, index):
        if index > len(siblings):
            raise Invalid(f"index {index} is past the end ({len(siblings)})")
        return siblings[index - 1] if index else None

    def prepare(self, op):
        """Validate op against this tree and add its anchor (`after`)."""
        op = check(op)
        t = op["type"]
        for k in ("id", "listId"):
            if k in op:
                self.node(op[k])
        if t in ("createFolder", "createList", "duplicate", "moveNode"):
            self.folder(op["parentId"])
            moving = op["id"] if t == "moveNode" else None
            siblings = [k for k in self.kids.get(op["parentId"], []) if k != moving]
            op["after"] = self.anchor(siblings, op["index"])
        if t == "addTracks":
            ids = self.playlist(op["listId"])["trackIds"]
            if op["index"] > len(ids):
                raise Invalid(f"index {op['index']} is past the end ({len(ids)})")
            op["after"] = ident(ids, op["index"] - 1) if op["index"] else None
        if t == "moveTracks":
            n = self.playlist(op["listId"])
            if op["toIndex"] > len(n["trackIds"]):
                raise Invalid(f"toIndex {op['toIndex']} is past the end ({len(n['trackIds'])})")
            moved = self.positions(n, op["entries"])
            before = [p for p in range(op["toIndex"]) if p not in moved]
            op["after"] = ident(n["trackIds"], before[-1]) if before else None
        if t == "setOrder" and Counter(op["trackIds"]) != Counter(self.playlist(op["listId"])["trackIds"]):
            raise Invalid(f'setOrder needs the same tracks as "{self.nodes[op["listId"]]["name"]}"')
        return op

    # --- applying (every check before the first change) ---

    def apply(self, op):
        getattr(self, op["type"])(op)

    def touch(self, i):
        self.nodes[i]["pending"] = True

    def insert(self, parent, node, op):
        siblings = self.kids.setdefault(parent, [])
        pos = self.slot(siblings, op)
        siblings.insert(pos, node["id"])
        self.nodes[node["id"]] = node
        return pos

    def create(self, op, kind):
        parent, i = self.folder(op["parentId"]), self.fresh(op["tempId"])
        new = {"id": i, "name": op["name"], "parentId": parent, "kind": kind, "trackIds": []}
        pos = self.insert(parent, {**new, "locked": False, "pending": True}, op)
        self.effects.append(("create", i, kind, op["name"], parent, pos))

    def createFolder(self, op):
        self.create(op, "folder")

    def createList(self, op):
        self.create(op, "list")

    def rename(self, op):
        n = self.editable(self.node(op["id"]))
        n["name"] = op["name"]
        self.touch(n["id"])
        self.effects.append(("rename", n["id"], op["name"]))

    def moveNode(self, op):
        n = self.editable(self.node(op["id"]))
        parent = self.folder(op["parentId"])
        if parent in self.below(n["id"]):
            raise Invalid(f'"{n["name"]}" cannot move into itself')
        self.kids[n["parentId"]].remove(n["id"])
        n["parentId"] = parent
        pos = self.insert(parent, n, op)
        self.touch(n["id"])
        self.effects.append(("move", n["id"], parent, pos))

    def deleteNode(self, op):
        n = self.editable(self.node(op["id"]))
        gone = self.below(n["id"])
        if any(self.nodes[i]["locked"] for i in gone):
            raise Invalid(f'"{n["name"]}" holds playlists managed by Crate; delete or move yours out of it instead')
        lists = sum(self.nodes[i]["kind"] != "folder" for i in gone[1:])
        info = {"id": n["id"], "name": n["name"], "kind": n["kind"], "path": self.path(n["id"])}
        self.deleted.append({"opId": self.entry, **info, "lists": lists if n["kind"] == "folder" else 1})
        self.kids[n["parentId"]].remove(n["id"])
        for i in gone:
            del self.nodes[i]
        self.effects.append(("delete", n["id"]))

    def duplicate(self, op):
        src = self.node(op["id"])
        if src["kind"] == "smart":
            raise Invalid(f'"{src["name"]}" is a smart list: Rekordbox does not store its tracks')
        parent, top = self.folder(op["parentId"]), self.fresh(op["tempId"])
        # Children get `<tempId>/<id>`; smart lists inside are left out (their tracks are not stored).
        todo = [i for i in self.below(src["id"]) if self.nodes[i]["kind"] != "smart"]
        new = {i: top if i == src["id"] else f"{top}/{i}" for i in todo}
        for i in todo:
            s = self.nodes[i]
            copy = {
                **s,
                "id": new[i],
                "name": f"{s['name']} copy" if i == src["id"] else s["name"],
                "parentId": parent if i == src["id"] else new[s["parentId"]],
                "trackIds": list(s["trackIds"]),
                "locked": False,
                "pending": True,
            }
            if i == src["id"]:
                pos = self.insert(parent, copy, op)
            else:
                self.kids.setdefault(copy["parentId"], []).append(copy["id"])
                self.nodes[copy["id"]] = copy
                pos = len(self.kids[copy["parentId"]]) - 1
            self.effects.append(("create", copy["id"], copy["kind"], copy["name"], copy["parentId"], pos))
            if copy["trackIds"]:
                self.effects.append(("add", copy["id"], 0, copy["trackIds"]))

    def addTracks(self, op):
        n = self.playlist(op["listId"])
        self.known(op["trackIds"])
        ids, after = n["trackIds"], op.get("after")
        p = find(ids, *after) if after else None
        pos = 0 if after is None else p + 1 if p is not None else min(op["index"], len(ids))
        ids[pos:pos] = op["trackIds"]
        self.touch(n["id"])
        self.effects.append(("add", n["id"], pos, op["trackIds"]))

    def reorder(self, n, perm):
        n["trackIds"] = [n["trackIds"][p] for p in perm]
        self.touch(n["id"])
        if perm != sorted(perm):
            self.effects.append(("reorder", n["id"], perm))

    def moveTracks(self, op):
        n = self.playlist(op["listId"])
        moved = self.positions(n, op["entries"])
        rest = [p for p in range(len(n["trackIds"])) if p not in moved]
        after = op.get("after")
        a = find(n["trackIds"], *after) if after else None
        if after is None:
            pos = 0
        elif a is not None and a not in moved:
            pos = rest.index(a) + 1
        else:
            pos = min(op["toIndex"], len(n["trackIds"])) - sum(p < op["toIndex"] for p in moved)
            pos = max(0, min(pos, len(rest)))
        self.reorder(n, rest[:pos] + moved + rest[pos:])

    def removeTracks(self, op):
        n = self.playlist(op["listId"])
        gone = self.positions(n, op["entries"])
        n["trackIds"] = [t for p, t in enumerate(n["trackIds"]) if p not in gone]
        self.touch(n["id"])
        self.effects.append(("remove", n["id"], gone))

    def setOrder(self, op):
        n = self.playlist(op["listId"])
        free, perm = list(range(len(n["trackIds"]))), []
        for t in op["trackIds"]:
            p = next((p for p in free if n["trackIds"][p] == t), None)
            if p is not None:
                free.remove(p)
                perm.append(p)
        self.reorder(n, perm + free)

    # --- words ---

    def label(self, op):
        t, p = op["type"], self.path
        if t in ("createFolder", "createList"):
            kind = "folder" if t == "createFolder" else "list"
            return f'New {kind} "{op["name"]}"' + ("" if op["parentId"] == "root" else f" in {p(op['parentId'])}")
        if t == "rename":
            return f'Renamed {p(op["id"])} to "{op["name"]}"'
        if t == "moveNode":
            return f"Moved {p(op['id'])} to {self.where(op['parentId'])}"
        if t == "deleteNode":
            return f"Deleted {p(op['id'])}"
        if t == "duplicate":
            return f"Duplicated {p(op['id'])} into {self.where(op['parentId'])}"
        if t == "addTracks":
            return f"Added {count(len(op['trackIds']), 'track')} to {p(op['listId'])}"
        if t == "moveTracks":
            return f"Moved {count(len(op['entries']), 'track')} in {p(op['listId'])}"
        if t == "removeTracks":
            return f"Removed {count(len(op['entries']), 'track')} from {p(op['listId'])}"
        return f"Froze the order of {p(op['listId'])}"


def replay(base, tracks, owned, entries):
    """Apply entries in order: (tree, conflicts [{id, label, reason}], [(entry id, effects)] of the applied ones)."""
    tree, conflicts, applied = Tree(base, tracks, owned), [], []
    for e in entries:
        tree.entry, mark = e["id"], len(tree.effects)
        try:
            tree.apply(e["op"])
            applied.append((e["id"], tree.effects[mark:]))
        except (Gone, Invalid) as x:
            del tree.effects[mark:]
            names = e.get("names", {})
            reason = getattr(x, "reason", None) or str(x)
            if isinstance(x, Gone) and not x.reason:  # a playlist is gone: name it as it was when the op was made
                missing = next((i for i in names if i not in tree.nodes), None)
                reason = f"{names.get(missing, 'a playlist')} no longer exists"
            conflicts.append({"id": e["id"], "label": e.get("label", ""), "reason": reason})
            for i in names:
                if i in tree.nodes:
                    tree.nodes[i]["conflict"] = reason
    return tree, conflicts, applied


def append(base, tracks, owned, entries, ops, now=None):
    """entries plus `ops`, each validated against the tree as it is after the ones before; Invalid rejects them all."""
    if not isinstance(ops, list) or not 0 < len(ops) <= MAX_OPS:
        raise Invalid(f"body must be {{ops: [op, ...]}} with 1–{MAX_OPS} ops, or {{dismiss: id}}")
    tree, _, _ = replay(base, tracks, owned, entries)
    at = now or datetime.now(UTC).isoformat(timespec="seconds")
    out = []
    for raw in ops:
        try:
            op = tree.prepare(raw)
            label = tree.label(op)
            refs = [op[k] for k in ("id", "listId", "parentId") if k in op and op[k] != "root"]
            names = {i: tree.nodes[i]["name"] for i in refs}
            tree.apply(op)
        except Gone as x:
            raise Invalid(str(x)) from None
        out.append({"id": uuid4().hex[:12], "at": at, "op": op, "label": label, "names": names})
    return entries + out


def dismiss(entries, oid):
    return [e for e in entries if e["id"] != oid]


def view(base, tracks, owned, entries):
    tree, conflicts, _ = replay(base, tracks, owned, entries)
    nodes = []

    def walk(parent):
        for seq, i in enumerate(tree.kids.get(parent, []), 1):
            nodes.append({**tree.nodes[i], "seq": seq})
            walk(i)

    walk("root")
    used = {t for n in nodes for t in n["trackIds"]}
    return {
        "nodes": nodes,
        "tracks": {t: tracks[t] for t in used if t in tracks},
        "pending": len(entries),
        "conflicts": conflicts,
        "recentlyDeleted": tree.deleted,
    }


# --- the ops file --------------------------------------------------------------------------------------------------


def path(cfg):
    return cfg["rekordboxIndex"].parent / "playlist-ops.json"


def load(cfg):
    p = path(cfg)
    return {"ops": [], "undone": [], **(json.loads(p.read_text()) if p.exists() else {})}


def context(cfg):
    """(base playlists, tracks, owned ids) from rekordbox.json and rekordbox-owned.json, or None before a sync."""
    index = cfg["rekordboxIndex"]
    if not index.exists():
        return None
    rb = json.loads(index.read_text())
    owned = index.parent / "rekordbox-owned.json"
    ids = json.loads(owned.read_text()).get("ids", []) if owned.exists() else []
    return rb.get("playlists", []), rb.get("tracks", {}), set(ids)


def show(cfg):
    ctx = context(cfg)
    return view(*ctx, load(cfg)["ops"]) if ctx else {"error": "Sync Rekordbox first"}


def edit(cfg, fn):
    """Run fn(data) -> result on the ops file under its lock; adds `pending` to a successful result."""
    out = {}

    def run(data):
        data.setdefault("ops", [])
        data.setdefault("undone", [])
        out.update(fn(data))
        if "error" not in out:
            out.update(ok=True, pending=len(data["ops"]))

    update(path(cfg), run)
    return out


def add(cfg, body):
    ctx = context(cfg)
    if not ctx:
        return {"error": "Sync Rekordbox first"}

    def fn(data):
        if isinstance(body, dict) and "dismiss" in body:
            if not any(e["id"] == body["dismiss"] for e in data["ops"]):
                return {"error": f"Unknown change: {body['dismiss']}"}
            data["ops"] = dismiss(data["ops"], body["dismiss"])
            return {}
        try:
            entries = append(*ctx, data["ops"], body.get("ops") if isinstance(body, dict) else None)
        except Invalid as e:
            return {"error": str(e)}
        new = entries[len(data["ops"]) :]
        data.update(ops=entries, undone=[])
        return {"ids": [e["id"] for e in new]}

    return edit(cfg, fn)


def step(cfg, back, count=1):
    """Takes back (or queues again) the last `count` ops: a whole gesture in one go; their labels, newest first."""
    src, dest, word = ("ops", "undone", "undone") if back else ("undone", "ops", "redone")

    def fn(data):
        if not data[src]:
            return {"error": f"Nothing to {'undo' if back else 'redo'}"}
        moved = [data[src].pop() for _ in range(min(max(count, 1), len(data[src])))]
        data[dest].extend(moved)
        return {word: [e.get("label", "") for e in moved]}

    return edit(cfg, fn)


def answer(cfg, out):
    """A successful edit's answer with the tree and the change list as they are now: one engine call per gesture."""
    return out if "error" in out else {**out, "view": show(cfg), **changes(cfg)}


def changes(cfg):
    ctx, entries = context(cfg), load(cfg)["ops"]
    reasons = {c["id"]: c["reason"] for c in replay(*ctx, entries)[1]} if ctx else {}
    return {
        "changes": [
            {
                "id": e["id"],
                "at": e["at"],
                "label": e.get("label", ""),
                **({"conflict": reasons[e["id"]]} if e["id"] in reasons else {}),
            }
            for e in entries
        ]
    }


# --- writing (an open session on master.db; rekordbox_write runs the checks and the backup) ------------------------


def renumber(rows, attr):
    """pyrekordbox's position maths needs Seq / TrackNo to run 1..n; Rekordbox can leave gaps."""
    for k, r in enumerate(rows, 1):
        if getattr(r, attr) != k:
            setattr(r, attr, k)
    return rows


def children(db, parent):
    from pyrekordbox.masterdb.models import DjmdPlaylist

    return renumber(db.get_playlist(ParentID=parent).order_by(DjmdPlaylist.Seq).all(), "Seq")


def songs(db, pid):
    from pyrekordbox.masterdb.models import DjmdSongPlaylist

    return renumber(db.get_playlist_songs(PlaylistID=pid).order_by(DjmdSongPlaylist.TrackNo).all(), "TrackNo")


def folder_ref(parent):
    """move_playlist's parent: pyrekordbox only takes a folder there (None keeps the current parent), so the top level
    is a stand-in folder with ID "root" that is never added to the session."""
    from pyrekordbox.masterdb.models import DjmdPlaylist

    return DjmdPlaylist(ID="root", Attribute=1) if parent == "root" else parent


def effect(db, e, rid, real):
    kind, i = e[0], rid(e[1])
    if kind == "create":
        _, tmp, what, name, parent, pos = e
        p = rid(parent)
        children(db, p)
        make = db.create_playlist_folder if what == "folder" else db.create_playlist
        real[tmp] = make(name, parent=None if p == "root" else p, seq=pos + 1).ID
    elif kind == "rename":
        db.rename_playlist(i, e[2])
    elif kind == "move":
        pl, p = db.get_playlist(ID=i), rid(e[2])
        children(db, pl.ParentID)
        if p == pl.ParentID:
            db.move_playlist(pl, seq=e[3] + 1)
        else:
            children(db, p)
            db.move_playlist(pl, parent=folder_ref(p), seq=e[3] + 1)
            if db.playlist_xml is not None and db.playlist_xml.get(pl.ID) is not None:
                db.playlist_xml.update(pl.ID, parent_id=p)
    elif kind == "delete":  # the playlist (with what a folder holds), never a file
        children(db, db.get_playlist(ID=i).ParentID)
        db.delete_playlist(i)
    elif kind == "add":
        songs(db, i)
        for k, cid in enumerate(e[3]):
            db.add_to_playlist(i, cid, track_no=e[2] + k + 1)
    elif kind == "remove":
        # Not db.remove_from_playlist: it commits halfway, and a write must stay one commit.
        rows = songs(db, i)
        for p in e[2]:
            db.delete(rows[p])
        renumber([r for p, r in enumerate(rows) if p not in e[2]], "TrackNo")
    elif kind == "reorder":
        rows = songs(db, i)
        now = list(rows)
        for k, r in enumerate(rows[p] for p in e[2]):
            if now[k] is not r:
                db.move_song_in_playlist(i, r, k + 1)
                now.remove(r)
                now.insert(k, r)


def write_ops(db, entries, owned):
    """Apply the queued ops to the open master.db, rebased on its playlists as they are now. Returns the applied
    entry ids, the real ids of the nodes they created ({tmp id: id}) and how many were conflicts (they stay queued)."""
    from crate import rekordbox

    tracks = {str(c.ID): True for c in db.get_content().all()}
    _, conflicts, applied = replay(rekordbox.playlists(db), tracks, owned, entries)
    real = {}
    for _, effects in applied:
        for e in effects:
            effect(db, e, lambda i: real.get(i, i), real)
    return {"applied": [i for i, _ in applied], "ids": real, "conflicts": len(conflicts)}


def remap(e, ids):
    op = {k: ids.get(v, v) if isinstance(v, str) else v for k, v in e["op"].items()}
    return {**e, "op": op, "names": {ids.get(k, k): v for k, v in e.get("names", {}).items()}}


def written(cfg, done):
    """After the commit: drop the applied ops; conflicts and ops added meanwhile stay, with the real ids of the nodes
    this write created. The redo stack is cleared: it can name nodes that are gone."""
    applied = set(done["applied"])

    def fn(data):
        data["ops"] = [remap(e, done["ids"]) for e in data.get("ops", []) if e["id"] not in applied]
        data["undone"] = []

    update(path(cfg), fn)
    gigs = cfg["state"].parent / "gigs.json"  # crate/gig.py's sidecar, keyed by gig folder id
    if done["ids"] and gigs.exists():
        update(gigs, lambda d: d.update(gigs={done["ids"].get(k, k): v for k, v in d.get("gigs", {}).items()}))
