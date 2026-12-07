"""Apply a plan: convert ok tracks to tagged AIFF in the library, move the rest to quarantine."""

import re
import shutil
import subprocess
from pathlib import Path

import mutagen
from mutagen.aiff import AIFF
from mutagen.id3 import APIC, ID3, TBPM, TCON, TDRC, TIT2, TKEY, TPE1, TPUB
from mutagen.mp4 import MP4Cover, MP4Tags

from crate.scan import TAG_KEYS, is_lossless, probe, read_tags

FRAMES = {"artist": TPE1, "title": TIT2, "genre": TCON, "bpm": TBPM, "key": TKEY, "label": TPUB, "year": TDRC}


def family_genre(tags, families):
    """The genre for a track's family tags in family order, e.g. "House / Techno"; "" without a family."""
    return " / ".join(f.capitalize() for f in families if f in tags)


def safe(name):
    return re.sub(r'[\x00-\x1f/\\:*?"<>|]', "_", str(name or "")).strip().strip(".").strip()[:120]


def unique(path):
    candidate, n = path, 2
    while candidate.exists():
        candidate = path.with_name(f"{path.stem} ({n}){path.suffix}")
        n += 1
    return candidate


def inside(path, root):
    return path.resolve().is_relative_to(root.resolve())


def artwork(path):
    f = mutagen.File(path)
    t = getattr(f, "tags", None)
    if isinstance(t, ID3) and (pics := t.getall("APIC")):
        return pics[0].mime, pics[0].data
    if getattr(f, "pictures", None):  # FLAC
        return f.pictures[0].mime, f.pictures[0].data
    if isinstance(t, MP4Tags) and t.get("covr"):
        c = t["covr"][0]
        return ("image/png" if c.imageformat == MP4Cover.FORMAT_PNG else "image/jpeg"), bytes(c)
    return None


def convert(src, dest):
    info = probe(src)
    codec = "pcm_s24be" if is_lossless(info["codec"]) and info["bits"] > 16 else "pcm_s16be"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-n",
            "-protocol_whitelist",
            "file",
            "-i",
            str(src),
            "-map",
            "0:a:0",
            "-map_metadata",
            "-1",
            "-c:a",
            codec,
            "-f",
            "aiff",
            str(dest),
        ],
        check=True,
        capture_output=True,
    )


def write_tags(dest, tags, art):
    a = AIFF(dest)
    if a.tags is None:
        a.add_tags()
    for k, frame in FRAMES.items():
        if tags.get(k):
            a.tags.setall(frame.__name__, [frame(encoding=3, text=str(tags[k]))])
    if art:
        a.tags.setall("APIC", [APIC(encoding=3, mime=art[0], type=3, desc="Cover", data=art[1])])
    a.save(v2_version=3)  # ID3v2.3: what Rekordbox reads most reliably


def library_path(library, tags, src):
    artist = safe(tags["artist"]) or "Unknown Artist"
    title = safe(tags["title"]) or safe(src.stem) or "Untitled"
    return library / f"{artist} - {title}.aiff"


def verify(src, dest):
    """Raise unless dest exists, ffprobe reads it and its duration matches the source's within 1 s."""
    if not dest.is_file():
        raise ValueError("converted file missing")
    got, want = probe(dest)["duration"], probe(src)["duration"]
    if abs(got - want) > 1:
        raise ValueError(f"converted duration {got:.1f} s does not match the source's {want:.1f} s")


def prune_empty(folder, sources):
    """Remove folder and its emptied parents, up to but never including the source root it lies in."""
    roots = [r.resolve() for r in sources]
    while any(folder != r and folder.is_relative_to(r) for r in roots):
        try:
            folder.rmdir()
        except OSError:  # not empty (or gone): stop
            return
        folder = folder.parent


def apply_one(item, sources, library, quarantine, delete=True):
    src = Path(item["path"]).resolve()
    if not src.is_file() or not any(inside(src, root) for root in sources):
        raise ValueError("source is not a file inside a source folder")
    action = item.get("action")
    if action == "skip":
        return {"status": "skipped"}
    if action == "quarantine":
        dest = unique(quarantine / src.name)
        if not inside(dest, quarantine):
            raise ValueError("destination outside quarantine")
        shutil.move(src, dest)
        return {"status": "ok", "dest": str(dest)}
    if action != "library":
        raise ValueError(f"unknown action {action!r}")

    source_tags = read_tags(src)
    tags = {k: item.get(k) or source_tags[k] for k in TAG_KEYS}
    if "genre" in item:  # an explicit genre (also empty) wins over the source file's tag
        tags["genre"] = item["genre"]
    dest = unique(library_path(library, tags, src))
    folder = dest.parent
    if not inside(dest, library):
        raise ValueError("destination outside library")
    folder.mkdir(parents=True, exist_ok=True)
    try:
        if src.suffix.lower() in (".aiff", ".aif"):
            shutil.copy2(src, dest)
        else:
            convert(src, dest)
        write_tags(dest, tags, artwork(src))
        verify(src, dest)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    # Delete only a verified original inside a source folder, never one inside the library.
    if not delete or inside(src, library):
        return {"status": "ok", "dest": str(dest)}
    size = src.stat().st_size
    src.unlink()
    return {"status": "ok", "dest": str(dest), "freed": size}


def apply(plan, sources, library, quarantine, delete=True):
    results = []
    for item in plan:
        try:
            results.append({"path": item.get("path"), **apply_one(item, sources, library, quarantine, delete)})
            if results[-1]["status"] == "ok" and not Path(item["path"]).exists():
                prune_empty(Path(item["path"]).resolve().parent, sources)
        except Exception as e:  # noqa: BLE001 - report every per-file failure, keep going
            err = e.stderr.decode(errors="replace").strip() if isinstance(e, subprocess.CalledProcessError) else str(e)
            results.append(
                {"path": item.get("path") if isinstance(item, dict) else None, "status": "error", "error": err}
            )
    return results
