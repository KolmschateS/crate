import argparse
import json
import sys
from pathlib import Path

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
    sets,
    settings,
    state,
    views,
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


def emit(data, code=0):
    print(json.dumps(data, ensure_ascii=False))
    return code


def main(argv=None):
    parser = argparse.ArgumentParser(prog="crate", description="Check, tag and sort Soulseek downloads.")
    sub = parser.add_subparsers(dest="command", required=True)
    s = sub.add_parser("scan", help="scan all sources into the state (or, with --inbox, print one inbox's tracks)")
    s.add_argument("--settings", default=settings.DEFAULT_PATH)
    s.add_argument("--inbox", type=existing_dir, help="legacy mode: scan only this folder")
    s.add_argument("--library", type=existing_dir)
    s.add_argument("--cache", type=lambda v: Path(v).expanduser().resolve())
    s.add_argument("--state", type=lambda v: Path(v).expanduser().resolve(), help="also merge results into this file")
    s.add_argument("--no-cache", action="store_true", help="re-analyze every file instead of reusing scan-cache.json")
    i = sub.add_parser("index", help="build or refresh the library index (read-only on the library)")
    i.add_argument("--settings", default=settings.DEFAULT_PATH)
    aa = sub.add_parser("apply-approved", help="apply the approved and quarantined tracks in the state")
    aa.add_argument("--settings", default=settings.DEFAULT_PATH)
    an = sub.add_parser("answer", help="store the DJ's answer from stdin ({kind, id, answer, edit?, note?})")
    an.add_argument("--settings", default=settings.DEFAULT_PATH)
    a = sub.add_parser("apply", help="execute a plan.json and print per-file results as JSON")
    a.add_argument("--plan", type=Path, required=True)
    a.add_argument("--inbox", type=existing_dir, required=True, help="only files inside the inbox are moved")
    a.add_argument("--library", type=existing_dir, required=True)
    a.add_argument("--quarantine", type=existing_dir, required=True)
    pt = sub.add_parser("patch", help="deep-merge a JSON patch from stdin into the state (keeps the DJ's answers)")
    pt.add_argument("--state", type=lambda v: Path(v).expanduser().resolve())
    pt.add_argument("--settings", default=settings.DEFAULT_PATH)
    pt.add_argument("--json", dest="patch_json", help="the patch as an argument instead of stdin")
    tk = sub.add_parser("token", help="set (from stdin), check or clear the Discogs personal token")
    tk.add_argument("--settings", default=settings.DEFAULT_PATH)
    mode = tk.add_mutually_exclusive_group(required=True)
    for flag in ("--set", "--status", "--clear"):
        mode.add_argument(flag, action="store_true")
    lk = sub.add_parser("lookup", help="look up proposed tracks on Discogs (release, label, year, style suggestions)")
    lk.add_argument("--settings", default=settings.DEFAULT_PATH)
    lk.add_argument("--limit", type=int)
    rs = sub.add_parser("rekordbox-sync", help="read a copy of the Rekordbox library into rekordbox.json")
    rs.add_argument("--settings", default=settings.DEFAULT_PATH)
    rp = sub.add_parser("rekordbox-playlist", help="write a Rekordbox XML playlist of library tracks not in Rekordbox")
    rp.add_argument("--settings", default=settings.DEFAULT_PATH)
    rp.add_argument("--name")
    for name, text in (
        ("discogs-wants", "fetch your Discogs wantlist into wantlist.json (keeps your likes)"),
        ("discogs-collection", "fetch your Discogs collection into vinyl.json (keeps your notes)"),
        ("wantlist-like", "like or unlike a wantlist release from stdin ({id, liked}); local only"),
        ("vinyl-note", "store your note for a vinyl release from stdin ({id, note}); local only"),
        ("view", "store a saved Library view from stdin ({id, view}; view null deletes) in views.json"),
    ):
        sub.add_parser(name, help=text).add_argument("--settings", default=settings.DEFAULT_PATH)
    dr = sub.add_parser("discogs-release", help="fetch a release's tracklist into releases.json and print it")
    dr.add_argument("id", type=int)
    dr.add_argument("--settings", default=settings.DEFAULT_PATH)
    bk = sub.add_parser("bandcamp-cookie", help="set (from stdin), check or clear the Bandcamp identity cookie")
    bk.add_argument("--settings", default=settings.DEFAULT_PATH)
    mode = bk.add_mutually_exclusive_group(required=True)
    for flag in ("--set", "--status", "--clear"):
        mode.add_argument(flag, action="store_true")
    bs = sub.add_parser("bandcamp-sync", help="read the Bandcamp collection into bandcamp.json with library status")
    bs.add_argument("--settings", default=settings.DEFAULT_PATH)
    bd = sub.add_parser("bandcamp-download", help="download Bandcamp purchases as AIFF into the Bandcamp folder")
    bd.add_argument("--settings", default=settings.DEFAULT_PATH)
    which = bd.add_mutually_exclusive_group(required=True)
    which.add_argument("--key", help="one purchase, e.g. a123456")
    which.add_argument("--missing", action="store_true", help="every purchase that is not in the library yet")
    rst = sub.add_parser("rekordbox-status", help="is Rekordbox running, queued edits and backups")
    rst.add_argument("--settings", default=settings.DEFAULT_PATH)
    rq = sub.add_parser("rekordbox-queue", help="merge My Tag/rating edits from stdin into the write queue")
    rq.add_argument("--settings", default=settings.DEFAULT_PATH)
    rw = sub.add_parser("rekordbox-write", help="back up master.db, then write the queue, colours and playlists")
    rw.add_argument("--settings", default=settings.DEFAULT_PATH)
    rr = sub.add_parser("rekordbox-restore", help="back up master.db, then put a backup back")
    rr.add_argument("--settings", default=settings.DEFAULT_PATH)
    rr.add_argument("--name", required=True)
    az = sub.add_parser("analyze", help="embed library and inbox tracks with an audio model (needs `make audio`)")
    az.add_argument("--model", choices=list(audio.EMBEDDERS), help="default: settings audioModel")
    az.add_argument("--limit", type=int)
    sm = sub.add_parser("similar", help="tracks that sound like, mix with or are tagged like a track")
    sm.add_argument("--id", required=True)
    sm.add_argument("--mode", choices=("sound", "mix", "tags"), default="sound")
    sm.add_argument("--k", type=int, default=10)
    sg = sub.add_parser("suggest", help="My Tag suggestions for a track, from its sound neighbours and Discogs styles")
    sg.add_argument("--id", required=True)
    mp = sub.add_parser("map", help="lay out tracks in 2D by sound (analysed) or by My Tags (with vinyl) for Spectrum")
    mp.add_argument("--mode", choices=("sound", "tags"), default="sound")
    ss = sub.add_parser(
        "set-save", help="create or update a gig set from stdin ({id?, name, date, description, tracks})"
    )
    sd = sub.add_parser("set-delete", help="remove a gig set")
    se = sub.add_parser(
        "set-export", help="back up master.db, then write only this set (02 Gigs/<date> <name>); later writes keep it"
    )
    for p in (sd, se):
        p.add_argument("--id", required=True)
    gc = sub.add_parser("gig-context", help="what Claude sees to read a gig description: tag names, BPM range, gigs")
    gk = sub.add_parser("gig-check", help="check and clamp gig constraints from stdin")
    gb = sub.add_parser("gig-build", help="plan a gig set from stdin ({constraints, id?, description?}) and save it")
    plain = [
        sub.add_parser(name, help=text)
        for name, text in (
            ("views-export", "back up master.db, then write as rekordbox-write does (views go to 04 Crates)"),
            ("tagcheck", "family outliers and missing style tags, from sound neighbours"),
            ("tagcheck-ignore", "hide a tag check item from stdin ({id, kind, tag})"),
            ("dupes", "group the same recordings in library and inbox by fingerprint (never deletes)"),
            ("audio-status", "audio extra, models, fpcalc and how many tracks are analysed"),
            ("audio-models", "download the audio models into the crate home (checks size and sha256)"),
            ("import-list", "audio files and zips in the importFrom folders (Downloads)"),
            ("import-move", "move files from stdin ({paths}) out of the importFrom folders into the imports folder"),
            ("playlists-view", "the Rekordbox playlist tree with the queued playlist changes applied"),
            ("playlist-ops", "queue playlist changes from stdin ({ops: [...]}) or drop one ({dismiss: id})"),
            ("playlist-undo", "take back the last queued playlist change"),
            ("playlist-redo", "queue the last taken-back playlist change again"),
            ("playlist-changes", "the queued playlist changes in words, with their conflicts"),
            ("playlist-write", "back up master.db, then write only the queued playlist changes"),
        )
    ]
    for p in (az, sm, sg, mp, ss, sd, se, gc, gk, gb, *plain):
        p.add_argument("--settings", default=settings.DEFAULT_PATH)
    cp = sub.add_parser("compass", help="fix an angle per My Tag for the fingerprints into compass.json (once)")
    cp.add_argument("--settings", default=settings.DEFAULT_PATH)
    cp.add_argument("--rebuild", action="store_true", help="compute the angles again (fingerprints change shape)")
    args = parser.parse_args(argv)

    audio_commands = {
        "analyze": lambda cfg: audio.analyze(cfg, args.model or cfg["audioModel"], args.limit),
        "similar": lambda cfg: audio.similar(cfg, args.id, args.mode, args.k),
        "suggest": lambda cfg: audio.suggest(cfg, args.id),
        "map": lambda cfg: audio.map_points(cfg, args.mode),
        "tagcheck": audio.tagcheck,
        "tagcheck-ignore": lambda cfg: audio.ignore(cfg, read_json_stdin()),
        "dupes": dupes.run,
        "audio-status": audio.status,
        "audio-models": lambda cfg: audio.download_models(audio.models_dir(cfg)),
    }
    if args.command in audio_commands:
        out = audio_commands[args.command](settings.load(args.settings))
        return emit(out, 1 if "error" in out else 0)

    set_commands = {
        "set-save": lambda cfg: sets.save_set(cfg, read_json_stdin()),
        "set-delete": lambda cfg: sets.delete_set(cfg, args.id),
        "set-export": lambda cfg: rekordbox_write.export_set(cfg, args.id),
        "views-export": rekordbox_write.write,
        "gig-context": gig.context,
        "gig-check": lambda cfg: gig.check(cfg, read_json_stdin()),
        "gig-build": lambda cfg: gig.build(cfg, read_json_stdin()),
        "playlists-view": playlists.show,
        "playlist-ops": lambda cfg: playlists.add(cfg, read_json_stdin()),
        "playlist-undo": lambda cfg: playlists.step(cfg, back=True),
        "playlist-redo": lambda cfg: playlists.step(cfg, back=False),
        "playlist-changes": playlists.changes,
        "playlist-write": rekordbox_write.playlist_write,
    }
    if args.command in set_commands:
        out = set_commands[args.command](settings.load(args.settings))
        return emit(out, 1 if "error" in out else 0)
    if args.command == "import-list":
        return emit(imports.list_files(settings.load(args.settings)))
    if args.command == "import-move":
        body = read_json_stdin()
        paths = body.get("paths") if isinstance(body, dict) else None
        if not isinstance(paths, list) or not all(isinstance(x, str) for x in paths):
            return emit({"error": "body must be {paths: [file, ...]}"}, 1)
        return emit(imports.move(settings.load(args.settings), paths))
    if args.command == "compass":
        return emit(compass.build(settings.load(args.settings), args.rebuild))
    if args.command == "scan" and not args.inbox:
        cfg = settings.load(args.settings)
        zips = bandcamp.unzip([cfg["bandcamp"], cfg["imports"]])
        cache_file = cfg["state"].parent / "scan-cache.json"
        tracks, cached = scan(
            cfg["sources"], cfg["library"], cfg["cache"], cfg["libraryIndex"], 30, cache_file, args.no_cache
        )
        return emit({**state.merge(cfg["state"], tracks, cfg["library"]), "cached": cached, **zips})
    if args.command == "scan" and not (args.library and args.cache):
        parser.error("--inbox needs --library and --cache")
    if args.command == "index":
        cfg = settings.load(args.settings)
        return emit(index.build(cfg["library"], cfg["libraryIndex"], cfg["cache"]))
    if args.command == "apply-approved":
        cfg = settings.load(args.settings)
        cfg["quarantine"].mkdir(parents=True, exist_ok=True)
        results = state.apply_approved(
            cfg["state"], cfg["sources"], cfg["library"], cfg["quarantine"], cfg["families"], cfg["deleteOriginals"]
        )
        added = [r["dest"] for r in results if r["action"] == "library" and r["status"] == "ok"]
        if added:
            index.build(cfg["library"], cfg["libraryIndex"], cfg["cache"], added)
        freed = [r["freed"] for r in results if "freed" in r]
        return emit({"results": results, "deleted": len(freed), "freedBytes": sum(freed)})
    if args.command == "answer":
        try:
            body = json.load(sys.stdin)
        except ValueError:
            body = None
        err = (
            state.answer(settings.load(args.settings)["state"], body)
            if isinstance(body, dict)
            else "invalid JSON object"
        )
        if err:
            return emit({"error": err}, 1)
        return emit({"ok": True, "count": len(body["ids"])} if body.get("kind") == "bulk" else {"ok": True})
    if args.command in ("token", "bandcamp-cookie"):
        token = args.command == "token"
        path = discogs.token_path(args.settings) if token else bandcamp.cookie_path(args.settings)
        if args.status:
            return emit({"set": bool(discogs.read_token(path))})
        if args.clear:
            path.unlink(missing_ok=True)
            return emit({"ok": True})
        value = sys.stdin.read().strip()
        if not value:
            return emit({"error": "empty token" if token else "empty cookie"}, 1)
        discogs.set_token(path, value)
        return emit({"ok": True})
    if args.command in ("bandcamp-sync", "bandcamp-download"):
        cfg = settings.load(args.settings)
        cookie = discogs.read_token(bandcamp.cookie_path(args.settings))
        if args.command == "bandcamp-sync":
            out = bandcamp.sync(cfg, cookie)
        else:
            out = bandcamp.download(cfg, cookie, args.key) if cookie else {"error": bandcamp.NO_COOKIE}
        return emit(out, 1 if "error" in out else 0)
    if args.command == "lookup":
        token = discogs.read_token(discogs.token_path(args.settings))
        if not token:
            return emit({"error": "no Discogs token"}, 1)
        out = discogs.lookup(settings.load(args.settings)["state"], token, args.limit)
        return emit(out, 1 if "error" in out else 0)
    if args.command in ("wantlist-like", "vinyl-note", "view"):
        home = settings.load(args.settings)["state"].parent
        try:
            body = json.load(sys.stdin)
        except ValueError:
            body = None
        if args.command == "wantlist-like":
            err = records.like(home / "wantlist.json", body)
        elif args.command == "view":
            err = views.store(home / "views.json", body)
        else:
            err = records.note(home / "vinyl.json", body)
        return emit({"error": err}, 1) if err else emit({"ok": True})
    if args.command in ("discogs-wants", "discogs-collection", "discogs-release"):
        home = settings.load(args.settings)["state"].parent
        token = discogs.read_token(discogs.token_path(args.settings))
        if not token:
            return emit({"error": "no Discogs token"}, 1)
        if args.command == "discogs-release":
            out = records.run(records.release, home / "releases.json", token, args.id)
        else:
            collection = args.command == "discogs-collection"
            out = records.run(records.sync, home / ("vinyl.json" if collection else "wantlist.json"), token, collection)
        return emit(out, 1 if "error" in out else 0)
    if args.command in ("rekordbox-sync", "rekordbox-playlist"):
        cfg = settings.load(args.settings)
        out = rekordbox.sync(cfg) if args.command == "rekordbox-sync" else rekordbox.playlist(cfg, args.name)
        return emit(out, 1 if "error" in out else 0)
    if args.command.startswith("rekordbox-"):
        cfg = settings.load(args.settings)
        if args.command == "rekordbox-queue":
            try:
                out = rekordbox_write.queue(cfg, json.load(sys.stdin))
            except ValueError:
                out = {"error": "invalid JSON"}
        elif args.command == "rekordbox-restore":
            out = rekordbox_write.restore(cfg, args.name)
        else:
            out = rekordbox_write.status(cfg) if args.command == "rekordbox-status" else rekordbox_write.write(cfg)
        return emit(out, 1 if "error" in out else 0)
    if args.command == "scan":
        tracks, _ = scan([args.inbox], args.library, args.cache)
        if args.state:
            state.merge(args.state, tracks, args.library)
        print(json.dumps(tracks, indent=2, ensure_ascii=False))
        return 0
    if args.command == "patch":
        change = json.loads(args.patch_json) if args.patch_json is not None else json.load(sys.stdin)
        if not isinstance(change, dict):
            parser.error("patch must be a JSON object")
        return emit(state.patch(args.state or settings.load(args.settings)["state"], change))
    plan = json.loads(args.plan.read_text())
    if not isinstance(plan, list):
        parser.error("plan must be a JSON list")
    results = apply(plan, [args.inbox], args.library, args.quarantine)
    print(json.dumps(results, indent=2, ensure_ascii=False))
    return int(any(r["status"] == "error" for r in results))
