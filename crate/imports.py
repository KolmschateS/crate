"""Import from Downloads: audio files and zips in the importFrom folders, moved on request into the Imports folder
(a source; scan unzips there)."""

import errno
import os
import shutil
from pathlib import Path

from crate.scan import AUDIO_EXTS
from crate.sort import inside, safe, unique

KINDS = AUDIO_EXTS | {".zip"}
DEPTH = 3  # folders below an importFrom folder that are listed


def list_files(cfg):
    files = []
    for root in cfg["importFrom"]:
        for d, dirs, names in os.walk(root):
            rel = Path(d).relative_to(root)
            deeper = len(rel.parts) < DEPTH
            dirs[:] = [x for x in dirs if deeper and not x.startswith(".") and not x.endswith(".app")]
            for n in names:
                p = Path(d) / n
                if n.startswith(".") or p.suffix.lower() not in KINDS or not inside(p, root):
                    continue
                try:
                    st = p.stat()
                except OSError:  # a broken link, or gone since the walk
                    continue
                folder = "" if rel == Path() else str(rel)
                files.append({"path": str(p), "name": n, "folder": folder, "size": st.st_size, "mtime": st.st_mtime})
    return {"files": files}


def move(cfg, paths):
    """Moves each audio file or zip (its real path inside an importFrom folder) into the Imports folder: loose files
    to its top, files in a subfolder to imports/<that folder>/. Never overwrites."""
    moved, failed = [], []
    for raw in paths:
        p = Path(raw).resolve()
        root = next((r for r in cfg["importFrom"] if p != r and p.is_relative_to(r)), None)
        if root is None or not p.is_file() or p.suffix.lower() not in KINDS:
            failed.append({"path": raw, "error": "Not an audio file or zip in your import folders"})
            continue
        folder = cfg["imports"] / safe(p.parent.name) if p.parent != root else cfg["imports"]
        target = unique(folder / p.name)
        try:
            folder.mkdir(parents=True, exist_ok=True)
            try:
                os.rename(p, target)
            except OSError as e:
                if e.errno != errno.EXDEV:
                    raise
                try:  # another disk: copy, check, then remove the original
                    shutil.copy2(p, target)
                    if target.stat().st_size != p.stat().st_size:
                        raise OSError(f"Copy of {p.name} is incomplete") from e
                except BaseException:
                    target.unlink(missing_ok=True)
                    raise
                p.unlink()
        except OSError as e:
            failed.append({"path": raw, "error": str(e)})
        else:
            moved.append({"from": str(p), "to": str(target)})
    return {"moved": moved, "failed": failed}
