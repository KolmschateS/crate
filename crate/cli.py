import argparse
import json
import sys
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import NamedTuple

from crate import (
    audio,
    bandcamp,
    compass,
    discogs,
    dupes,
    gig,
    imports,
    index,
    playlists,
    records,
    rekordbox,
    rekordbox_write,
    settings,
    state,
    views,
    vocab,
)
from crate.scan import scan
from crate.sort import apply


def existing_dir(value):
    p = Path(value).expanduser().resolve()
    if not p.is_dir():
        raise argparse.ArgumentTypeError(f"not a directory: {value}")
    return p


def read_json_stdin():
    try:
        return json.load(sys.stdin)
    except ValueError:
        return None


def failed(out):
    """The one exit-code rule: an {error} answer, or a list (apply) with an item in error."""
    if isinstance(out, list):
        return any(isinstance(r, dict) and r.get("status") == "error" for r in out)
    return "error" in out


def emit(data):
    print(json.dumps(data, indent=2 if isinstance(data, list) else None, ensure_ascii=False))
    return int(failed(data))


def resolved(v):
    return Path(v).expanduser().resolve()


def arg(*flags, **kw):
    return flags, kw


def one_of(*args):
    """A required group: exactly one of these flags."""
    return "one_of", args


class Command(NamedTuple):
    help: str
    run: Callable  # args namespace -> JSON answer; args.body holds the parsed stdin when stdin is set
    args: tuple = ()
    stdin: bool = False
    settings: bool = True


def cfg(a):
    """The settings, loaded once and only by commands that need them (loading creates the settings file)."""
    if "cfg" not in vars(a):
        a.cfg = settings.load(a.settings)
    return a.cfg


def home(a):
    return cfg(a)["state"].parent


def discogs_token(a):
    return discogs.read_token(discogs.token_path(a.settings))


def ok(err):
    return {"error": err} if err else {"ok": True}


def run_scan(a):
    if not a.inbox:
        c = cfg(a)
        zips = bandcamp.unzip([c["bandcamp"], c["imports"]])
        cache_file = c["state"].parent / "scan-cache.json"
        tracks, cached = scan(c["sources"], c["library"], c["cache"], c["libraryIndex"], 30, cache_file, a.no_cache)
        return {**state.merge(c["state"], tracks, c["library"]), "cached": cached, **zips}
    if not (a.library and a.cache):
        a.usage_error("--inbox needs --library and --cache")
    tracks, _ = scan([a.inbox], a.library, a.cache)
    if a.state:
        state.merge(a.state, tracks, a.library)
    return tracks


def run_index(a):
    c = cfg(a)
    return index.build(c["library"], c["libraryIndex"], c["cache"])


def run_apply_approved(a):
    c = cfg(a)
    c["quarantine"].mkdir(parents=True, exist_ok=True)
    results = state.apply_approved(
        c["state"], c["sources"], c["library"], c["quarantine"], c["families"], c["deleteOriginals"]
    )
    added = [r["dest"] for r in results if r["action"] == "library" and r["status"] == "ok"]
    if added:
        index.build(c["library"], c["libraryIndex"], c["cache"], added)
    freed = [r["freed"] for r in results if "freed" in r]
    return {
        "results": results,
        "deleted": len(freed),
        "freedBytes": sum(freed),
        "importPlaylist": rekordbox_write.import_playlist(c),
    }


def run_answer(a):
    err = state.answer(cfg(a)["state"], a.body) if isinstance(a.body, dict) else "invalid JSON object"
    if err:
        return {"error": err}
    return {"ok": True, "count": len(a.body["ids"])} if a.body.get("kind") == "bulk" else {"ok": True}


def run_apply(a):
    plan = json.loads(a.plan.read_text())
    if not isinstance(plan, list):
        a.usage_error("plan must be a JSON list")
    return apply(plan, [a.inbox], a.library, a.quarantine)


def run_patch(a):
    change = json.loads(a.patch_json) if a.patch_json is not None else json.load(sys.stdin)
    if not isinstance(change, dict):
        a.usage_error("patch must be a JSON object")
    return state.patch(a.state or cfg(a)["state"], change)


def run_secret(a, token):
    """crate token / crate bandcamp-cookie: the secret comes from stdin only with --set."""
    path = discogs.token_path(a.settings) if token else bandcamp.cookie_path(a.settings)
    if a.status:
        return {"set": bool(discogs.read_token(path))}
    if a.clear:
        path.unlink(missing_ok=True)
        return {"ok": True}
    value = sys.stdin.read().strip()
    if not value:
        return {"error": "empty token" if token else "empty cookie"}
    discogs.set_token(path, value)
    return {"ok": True}


def run_lookup(a):
    token = discogs_token(a)
    return discogs.lookup(cfg(a)["state"], token, a.limit) if token else {"error": "no Discogs token"}


def run_discogs_sync(a, collection):
    token = discogs_token(a)
    if not token:
        return {"error": "no Discogs token"}
    return records.run(records.sync, home(a) / ("vinyl.json" if collection else "wantlist.json"), token, collection)


def run_discogs_release(a):
    token = discogs_token(a)
    return (
        records.run(records.release, home(a) / "releases.json", token, a.id) if token else {"error": "no Discogs token"}
    )


def run_bandcamp_download(a):
    cookie = discogs.read_token(bandcamp.cookie_path(a.settings))
    return bandcamp.download(cfg(a), cookie, a.key) if cookie else {"error": bandcamp.NO_COOKIE}


def run_rekordbox_queue(a):
    return rekordbox_write.queue(cfg(a), a.body) if a.body is not None else {"error": "invalid JSON"}


def run_import_move(a):
    paths = a.body.get("paths") if isinstance(a.body, dict) else None
    if not isinstance(paths, list) or not all(isinstance(x, str) for x in paths):
        return {"error": "body must be {paths: [file, ...]}"}
    return imports.move(cfg(a), paths)


SECRET = (
    one_of(
        arg("--set", action="store_true"), arg("--status", action="store_true"), arg("--clear", action="store_true")
    ),
)
COUNT = (arg("--count", type=int, default=1, help="how many changes (a whole gesture)"),)
TRACK_ID = arg("--id", required=True)

COMMANDS = {
    "scan": Command(
        "scan all sources into the state (or, with --inbox, print one inbox's tracks)",
        run_scan,
        (
            arg("--inbox", type=existing_dir, help="legacy mode: scan only this folder"),
            arg("--library", type=existing_dir),
            arg("--cache", type=resolved),
            arg("--state", type=resolved, help="also merge results into this file"),
            arg("--no-cache", action="store_true", help="re-analyze every file instead of reusing scan-cache.json"),
        ),
    ),
    "index": Command("build or refresh the library index (read-only on the library)", run_index),
    "settings-set": Command(
        "save the Settings page's sources, library, quarantine and bandcampFan from stdin into the settings file",
        lambda a: settings.set_page(a.settings, a.body),
        stdin=True,
    ),
    "apply-approved": Command("apply the approved and quarantined tracks in the state", run_apply_approved),
    "answer": Command("store the DJ's answer from stdin ({kind, id, answer, edit?, note?})", run_answer, stdin=True),
    "apply": Command(
        "execute a plan.json and print per-file results as JSON",
        run_apply,
        (
            arg("--plan", type=Path, required=True),
            arg("--inbox", type=existing_dir, required=True, help="only files inside the inbox are moved"),
            arg("--library", type=existing_dir, required=True),
            arg("--quarantine", type=existing_dir, required=True),
        ),
        settings=False,
    ),
    "patch": Command(
        "deep-merge a JSON patch from stdin into the state (keeps the DJ's answers)",
        run_patch,
        (
            arg("--state", type=resolved),
            arg("--json", dest="patch_json", help="the patch as an argument instead of stdin"),
        ),
    ),
    "token": Command(
        "set (from stdin), check or clear the Discogs personal token", partial(run_secret, token=True), SECRET
    ),
    "lookup": Command(
        "look up proposed tracks on Discogs (release, label, year, style suggestions)",
        run_lookup,
        (arg("--limit", type=int),),
    ),
    "rekordbox-sync": Command(
        "read a copy of the Rekordbox library into rekordbox.json", lambda a: rekordbox.sync(cfg(a))
    ),
    "rekordbox-playlist": Command(
        "write a Rekordbox XML playlist of library tracks not in Rekordbox",
        lambda a: rekordbox.playlist(cfg(a), a.name),
        (arg("--name"),),
    ),
    "discogs-wants": Command(
        "fetch your Discogs wantlist into wantlist.json (keeps your likes)", partial(run_discogs_sync, collection=False)
    ),
    "discogs-collection": Command(
        "fetch your Discogs collection into vinyl.json (keeps your notes)", partial(run_discogs_sync, collection=True)
    ),
    "wantlist-like": Command(
        "like or unlike a wantlist release from stdin ({id, liked}); local only",
        lambda a: ok(records.like(home(a) / "wantlist.json", a.body)),
        stdin=True,
    ),
    "vinyl-note": Command(
        "store your note for a vinyl release from stdin ({id, note}); local only",
        lambda a: ok(records.note(home(a) / "vinyl.json", a.body)),
        stdin=True,
    ),
    "view": Command(
        "store a saved Library view from stdin ({id, view}; view null deletes) in views.json",
        lambda a: ok(views.store(home(a) / "views.json", a.body)),
        stdin=True,
    ),
    "discogs-release": Command(
        "fetch a release's tracklist into releases.json and print it", run_discogs_release, (arg("id", type=int),)
    ),
    "bandcamp-cookie": Command(
        "set (from stdin), check or clear the Bandcamp identity cookie", partial(run_secret, token=False), SECRET
    ),
    "bandcamp-sync": Command(
        "read the Bandcamp collection into bandcamp.json with library status",
        lambda a: bandcamp.sync(cfg(a), discogs.read_token(bandcamp.cookie_path(a.settings))),
    ),
    "bandcamp-download": Command(
        "download Bandcamp purchases as AIFF into the Bandcamp folder",
        run_bandcamp_download,
        (
            one_of(
                arg("--key", help="one purchase, e.g. a123456"),
                arg("--missing", action="store_true", help="every purchase that is not in the library yet"),
            ),
        ),
    ),
    "rekordbox-status": Command(
        "is Rekordbox running, queued edits and backups", lambda a: rekordbox_write.status(cfg(a))
    ),
    "rekordbox-queue": Command(
        "merge My Tag/rating edits from stdin into the write queue", run_rekordbox_queue, stdin=True
    ),
    "rekordbox-write": Command(
        "back up master.db, then write the queue, colours and playlists", lambda a: rekordbox_write.write(cfg(a))
    ),
    "rekordbox-restore": Command(
        "back up master.db, then put a backup back",
        lambda a: rekordbox_write.restore(cfg(a), a.name),
        (arg("--name", required=True),),
    ),
    "analyze": Command(
        "embed library and inbox tracks with an audio model (needs `make audio`)",
        lambda a: audio.analyze(cfg(a), a.model or cfg(a)["audioModel"], a.limit),
        (arg("--model", choices=list(audio.EMBEDDERS), help="default: settings audioModel"), arg("--limit", type=int)),
    ),
    "similar": Command(
        "tracks that sound like, mix with or are tagged like a track",
        lambda a: audio.similar(cfg(a), a.id, a.mode, a.k),
        (TRACK_ID, arg("--mode", choices=("sound", "mix", "tags"), default="sound"), arg("--k", type=int, default=10)),
    ),
    "suggest": Command(
        "My Tag suggestions for a track, from its sound neighbours and Discogs styles",
        lambda a: audio.suggest(cfg(a), a.id),
        (TRACK_ID,),
    ),
    "map": Command(
        "lay out tracks in 2D by sound (analysed) or by My Tags (with vinyl) for Spectrum",
        lambda a: audio.map_points(cfg(a), a.mode),
        (arg("--mode", choices=("sound", "tags"), default="sound"),),
    ),
    "gig-context": Command(
        "what Claude sees to read a gig description: tag names, BPM range, gigs", lambda a: gig.context(cfg(a))
    ),
    "gig-check": Command("check and clamp gig constraints from stdin", lambda a: gig.check(cfg(a), a.body), stdin=True),
    "gig-build": Command(
        "plan the gig for a playlist folder from stdin ({constraints, id, description?})",
        lambda a: gig.build(cfg(a), a.body),
        stdin=True,
    ),
    "gig-save": Command(
        "merge a gig's constraints, locks, swapped-out tracks or picks from stdin ({id})",
        lambda a: gig.save(cfg(a), a.body),
        stdin=True,
    ),
    "gig-migrate": Command(
        "once: turn the sets in sets.json into queued 02 Gigs playlist folders", lambda a: gig.migrate(cfg(a))
    ),
    "playlist-undo": Command(
        "take back the last queued playlist changes",
        lambda a: playlists.answer(cfg(a), playlists.step(cfg(a), True, a.count)),
        COUNT,
    ),
    "playlist-redo": Command(
        "queue the last taken-back playlist changes again",
        lambda a: playlists.answer(cfg(a), playlists.step(cfg(a), False, a.count)),
        COUNT,
    ),
    "views-export": Command(
        "back up master.db, then write as rekordbox-write does (views go to 04 Crates)",
        lambda a: rekordbox_write.write(cfg(a)),
    ),
    "tagcheck": Command(
        "family outliers and missing style tags, from sound neighbours", lambda a: audio.tagcheck(cfg(a))
    ),
    "tagcheck-ignore": Command(
        "hide a tag check item from stdin ({id, kind, tag})", lambda a: audio.ignore(cfg(a), a.body), stdin=True
    ),
    "dupes": Command(
        "group the same recordings in library and inbox by fingerprint (never deletes)", lambda a: dupes.run(cfg(a))
    ),
    "audio-status": Command(
        "audio extra, models, fpcalc and how many tracks are analysed", lambda a: audio.status(cfg(a))
    ),
    "audio-models": Command(
        "download the audio models into the crate home (checks size and sha256)",
        lambda a: audio.download_models(audio.models_dir(cfg(a))),
    ),
    "import-list": Command(
        "audio files and zips in the importFrom folders (Downloads)", lambda a: imports.list_files(cfg(a))
    ),
    "import-move": Command(
        "move files from stdin ({paths}) out of the importFrom folders into the imports folder",
        run_import_move,
        stdin=True,
    ),
    "playlists-view": Command(
        "the Rekordbox playlist tree with the queued playlist changes applied", lambda a: playlists.show(cfg(a))
    ),
    "playlist-ops": Command(
        "queue playlist changes from stdin ({ops: [...]}) or drop one ({dismiss: id})",
        lambda a: playlists.answer(cfg(a), playlists.add(cfg(a), a.body)),
        stdin=True,
    ),
    "playlist-changes": Command(
        "the queued playlist changes in words, with their conflicts", lambda a: playlists.changes(cfg(a))
    ),
    "playlist-write": Command(
        "back up master.db, then write only the queued playlist changes",
        lambda a: rekordbox_write.playlist_write(cfg(a)),
    ),
    "vocab": Command(
        "the vocabulary the app reads: families, tag sets, styles, synced My Tags and the key notation table",
        lambda a: vocab.publish(cfg(a)),
    ),
    "compass": Command(
        "fix an angle per My Tag for the fingerprints into compass.json (once)",
        lambda a: compass.build(cfg(a), a.rebuild),
        (arg("--rebuild", action="store_true", help="compute the angles again (fingerprints change shape)"),),
    ),
}


def specs(c):
    return (arg("--settings", default=settings.DEFAULT_PATH),) * c.settings + c.args


def flags(c):
    plain = [s for spec in specs(c) for s in (spec[1] if spec[0] == "one_of" else (spec,))]
    return [f for names, _ in plain for f in names]


def run_commands(a):
    return {"commands": {name: {"flags": flags(c), "stdin": c.stdin} for name, c in COMMANDS.items()}}


COMMANDS["commands"] = Command(
    "every command with its flags and whether it reads stdin, as JSON (the app's contract test)",
    run_commands,
    settings=False,
)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="crate", description="Check, tag and sort Soulseek downloads.")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, c in COMMANDS.items():
        p = sub.add_parser(name, help=c.help)
        for spec in specs(c):
            if spec[0] == "one_of":
                group = p.add_mutually_exclusive_group(required=True)
                for flags, kw in spec[1]:
                    group.add_argument(*flags, **kw)
            else:
                p.add_argument(*spec[0], **spec[1])
    args = parser.parse_args(argv)
    args.usage_error = parser.error
    c = COMMANDS[args.command]
    if c.stdin:
        args.body = read_json_stdin()
    return emit(c.run(args))
