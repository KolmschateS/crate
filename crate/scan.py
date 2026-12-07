"""Scan the inbox: probe, quality verdict, spectrogram, tags, duplicates."""

import hashlib
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import mutagen
import numpy as np
from mutagen.id3 import ID3
from mutagen.mp4 import MP4Tags

AUDIO_EXTS = {".mp3", ".flac", ".wav", ".aiff", ".aif", ".m4a", ".ogg"}
TAG_KEYS = ("artist", "title", "genre", "bpm", "key", "label", "year")
ID3_FRAMES = {
    "artist": "TPE1",
    "title": "TIT2",
    "genre": "TCON",
    "bpm": "TBPM",
    "key": "TKEY",
    "label": "TPUB",
    "year": "TDRC",
}
MP4_KEYS = {
    "artist": "©ART",
    "title": "©nam",
    "genre": "©gen",
    "bpm": "tmpo",
    "year": "©day",
    "key": "----:com.apple.iTunes:initialkey",
    "label": "----:com.apple.iTunes:LABEL",
}
VORBIS_KEYS = {
    "artist": ("artist",),
    "title": ("title",),
    "genre": ("genre",),
    "bpm": ("bpm",),
    "key": ("initialkey", "key"),
    "label": ("label", "organization", "publisher"),
    "year": ("date", "year"),
}

# Minimum believable cutoff (kHz) per claimed quality. Real encoders: 320/lossless ~19.5-22, 256 ~19, 192 ~18-19, 128 ~16-17.
LOSSLESS_MIN_KHZ = 18.0
BITRATE_MIN_KHZ = [(256_000, 18.0), (192_000, 17.0), (128_000, 15.0)]

FFT_SIZE = 4096
BAND_HZ = 200
MAX_DECODE_ERROR_LINES = 5  # Soulseek MP3s often log "Header missing" for a frame or two
DROP_DB = 60  # content = within this many dB of the 1-5 kHz reference level
SPECTRUM_MAX_POINTS = 110
CACHE_KEYS = (
    "codec",
    "bitrate",
    "bits",
    "sample_rate",
    "duration",
    "cutoff_khz",
    "verdict",
    "reason",
    "spectrum",
    "spectrogram_png",
    "tags",
)


class Broken(Exception):
    pass


def is_lossless(codec):
    return codec in ("flac", "alac") or codec.startswith("pcm_")


def probe(path):
    out = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_name,sample_rate,bit_rate,bits_per_raw_sample,bits_per_sample:format=duration,bit_rate",
            "-of",
            "json",
            "-protocol_whitelist",
            "file",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if out.returncode:
        raise Broken(out.stderr.strip().splitlines()[-1] if out.stderr.strip() else "ffprobe failed")
    data = json.loads(out.stdout)
    if not data.get("streams"):
        raise Broken("no audio stream")
    s, f = data["streams"][0], data.get("format", {})
    return {
        "codec": s.get("codec_name", ""),
        "bitrate": int(s.get("bit_rate") or f.get("bit_rate") or 0),
        "sample_rate": int(s.get("sample_rate") or 0),
        "duration": float(f.get("duration") or 0),
        "bits": int(s.get("bits_per_raw_sample") or s.get("bits_per_sample") or 0),
    }


def decode_errors(path):
    """First error line if decoding failed or logged many errors; a few glitched frames are tolerated."""
    r = subprocess.run(
        ["ffmpeg", "-v", "error", "-protocol_whitelist", "file", "-i", str(path), "-map", "0:a:0", "-f", "null", "-"],
        capture_output=True,
        text=True,
        check=False,
    )
    lines = r.stderr.strip().splitlines()
    if r.returncode or len(lines) > MAX_DECODE_ERROR_LINES:
        return lines[0] if lines else f"ffmpeg exit code {r.returncode}"
    return ""


def cutoff_khz(path, duration, sample_rate):
    """(cutoff, spectrum): highest 200 Hz band still within DROP_DB of the 1-5 kHz level (and clearly above the
    noise floor), plus band levels relative to that reference, averaged down to at most SPECTRUM_MAX_POINTS."""
    seg = min(5.0, duration)
    starts = [duration * f for f in (0.25, 0.5, 0.75)] if duration > 3 * seg else [0.0]
    window = np.hanning(FFT_SIZE)
    power = np.zeros(FFT_SIZE // 2 + 1)
    for start in starts:
        raw = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-ss",
                str(start),
                "-t",
                str(seg),
                "-protocol_whitelist",
                "file",
                "-i",
                str(path),
                "-map",
                "0:a:0",
                "-ac",
                "1",
                "-f",
                "f32le",
                "-",
            ],
            capture_output=True,
            check=False,
        ).stdout
        x = np.frombuffer(raw, np.float32)
        frames = x[: len(x) // FFT_SIZE * FFT_SIZE].reshape(-1, FFT_SIZE)
        power += (np.abs(np.fft.rfft(frames * window)) ** 2).sum(axis=0)
    if power.sum() < 1e-12:
        raise Broken("no audio decoded or silent")
    freqs = np.fft.rfftfreq(FFT_SIZE, 1 / sample_rate)
    edges = np.searchsorted(freqs, np.arange(1000, sample_rate / 2, BAND_HZ))
    bands_db = 10 * np.log10(np.add.reduceat(power, edges) / np.diff(np.append(edges, len(freqs))) + 1e-20)
    centers = (freqs[edges] + BAND_HZ / 2) / 1000
    ref = np.median(bands_db[centers < 5])
    n = -(-len(centers) // SPECTRUM_MAX_POINTS)  # bands per point
    groups = np.arange(0, len(centers), n)
    sizes = np.diff(np.append(groups, len(centers)))
    spectrum = {
        "khz": np.round(np.add.reduceat(centers, groups) / sizes, 1).tolist(),
        "db": np.round(np.add.reduceat(bands_db - ref, groups) / sizes, 1).tolist(),
    }
    floor = bands_db.min()
    if floor >= ref - DROP_DB:  # no real drop anywhere: full band
        return round(sample_rate / 2000, 1), spectrum
    threshold = max(ref - DROP_DB, floor + 10)
    return round(float(centers[np.nonzero(bands_db >= threshold)[0].max()]), 1), spectrum


def verdict(codec, bitrate, cutoff):
    if is_lossless(codec):
        claim, need = "lossless", LOSSLESS_MIN_KHZ
    else:
        claim = f"{bitrate // 1000} kbps"
        need = next((khz for rate, khz in BITRATE_MIN_KHZ if bitrate >= rate), None)
    if need is not None and cutoff < need:
        return "suspect", f"{claim} but cutoff {cutoff} kHz (expected >= {need})"
    return "ok", f"{claim}, cutoff {cutoff} kHz"


def spectrogram(path, cache):
    st = path.stat()
    out = cache / (hashlib.sha1(f"{path}|{st.st_size}|{st.st_mtime}".encode()).hexdigest()[:16] + ".png")
    if not out.exists():
        r = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-y",
                "-protocol_whitelist",
                "file",
                "-i",
                str(path),
                "-lavfi",
                "showspectrumpic=s=1024x384:legend=1",
                "-frames:v",
                "1",
                str(out),
            ],
            capture_output=True,
            check=False,
        )
        if r.returncode:
            return None
    return str(out)


def _first(v):
    v = v[0] if isinstance(v, list) and v else v
    return (v.decode(errors="replace") if isinstance(v, bytes) else str(v)).strip()


def read_tags(path):
    tags = dict.fromkeys(TAG_KEYS, "")
    try:
        f = mutagen.File(path)
    except Exception:  # noqa: BLE001 - unreadable tags fall back to the filename
        f = None
    t = getattr(f, "tags", None)
    if isinstance(t, ID3):
        for k, frame in ID3_FRAMES.items():
            if frame in t:
                tags[k] = _first(t[frame].text)
    elif isinstance(t, MP4Tags):
        for k, key in MP4_KEYS.items():
            if key in t:
                tags[k] = _first(t[key])
    elif t is not None:  # Vorbis comments (FLAC, Ogg)
        for k, names in VORBIS_KEYS.items():
            tags[k] = next((_first(t[n]) for n in names if n in t), "")
    if not tags["artist"] or not tags["title"]:
        artist, sep, title = path.stem.partition(" - ")
        if sep:
            tags["artist"] = tags["artist"] or artist.strip()
            tags["title"] = tags["title"] or title.strip()
        else:
            tags["title"] = tags["title"] or path.stem
    return tags


def dup_key(tags):
    norm = lambda s: re.sub(r"[^\w]+", " ", s.casefold()).strip()
    a, t = norm(tags["artist"]), norm(tags["title"])
    return f"{a}|{t}" if a and t else None


def audio_files(root, min_age=0):
    """Audio files under root; skips hidden files (incl. macOS ._ files) and files modified < min_age seconds ago.
    Partial downloads (.crdownload, .part, .download) never match AUDIO_EXTS."""
    now = time.time()
    return sorted(
        p
        for p in root.rglob("*")
        if p.is_file()
        and p.suffix.lower() in AUDIO_EXTS
        and not p.name.startswith(".")
        and now - p.stat().st_mtime >= min_age
    )


def parallel(fn, paths):
    """fn(path) for every path on a thread pool; one JSON progress line per finished file on stderr; results in order."""
    results = [None] * len(paths)
    with ThreadPoolExecutor(4) as pool:
        futures = {pool.submit(fn, p): i for i, p in enumerate(paths)}
        for done, f in enumerate(as_completed(futures), 1):
            i = futures[f]
            results[i] = f.result()
            line = {"event": "progress", "done": done, "total": len(paths), "file": paths[i].name}
            print(json.dumps(line, ensure_ascii=False), file=sys.stderr, flush=True)
    return results


def analyze(path, cache, fast=False):
    """fast skips the full-file decode pass (used for the library index)."""
    track = {
        "id": hashlib.sha1(str(path).encode()).hexdigest()[:12],
        "path": str(path),
        "codec": "",
        "bitrate": 0,
        "sample_rate": 0,
        "bits": 0,
        "duration": 0.0,
        "cutoff_khz": None,
        "verdict": "broken",
        "reason": "",
        "spectrogram_png": None,
        "spectrum": None,
        "tags": read_tags(path),
        "duplicate_of": None,
    }
    try:
        info = probe(path)
        track.update({k: info[k] for k in ("codec", "bitrate", "sample_rate", "bits", "duration")})
        if info["duration"] <= 0 or info["sample_rate"] <= 0:
            raise Broken("zero duration")
        if not fast and (err := decode_errors(path)):
            raise Broken(f"decode error: {err}")
        track["cutoff_khz"], track["spectrum"] = cutoff_khz(path, info["duration"], info["sample_rate"])
        track["verdict"], track["reason"] = verdict(info["codec"], info["bitrate"], track["cutoff_khz"])
    except Broken as e:
        track["reason"] = str(e)
    track["spectrogram_png"] = spectrogram(path, cache)
    return track


def library_keys(library, index=None):
    """dup_key -> library path, from the library index when it exists, else from every library file's tags."""
    seen = {}
    if index and index.exists():
        for t in json.loads(index.read_text())["tracks"].values():
            seen.setdefault(dup_key(t), t["path"])
        return seen
    for p in audio_files(library):
        seen.setdefault(dup_key(read_tags(p)), str(p))
    return seen


def scan(sources, library, cache, index=None, min_age=0, cache_file=None, refresh=False):
    """Returns (tracks, reused). With cache_file, the analysis of a file whose path, mtime and size are unchanged and
    whose spectrogram still exists is reused (unless refresh); the cache is rewritten with only the current files."""
    cache.mkdir(parents=True, exist_ok=True)
    seen = library_keys(library, index)
    files = [(src, p.resolve()) for src in sources if src.is_dir() for p in audio_files(src, min_age)]
    old = json.loads(cache_file.read_text()) if cache_file and cache_file.exists() and not refresh else {}
    stats = {p: p.stat() for _, p in files}
    tracks, todo = {}, []
    for _, p in files:
        e = old.get(str(p)) or {}
        same = (e.get("mtime"), e.get("size")) == (stats[p].st_mtime, stats[p].st_size)
        if same and e["spectrogram_png"] and Path(e["spectrogram_png"]).exists():
            tracks[p] = {"id": hashlib.sha1(str(p).encode()).hexdigest()[:12], "path": str(p), "duplicate_of": None}
            tracks[p].update({k: e[k] for k in CACHE_KEYS})
        else:
            todo.append(p)
    reused = len(tracks)
    tracks.update(zip(todo, parallel(lambda p: analyze(p, cache), todo)))
    if cache_file:
        new = {t["path"]: {"mtime": stats[p].st_mtime, "size": stats[p].st_size, **{k: t[k] for k in CACHE_KEYS}}
               for p, t in tracks.items()}  # fmt: skip
        tmp = cache_file.with_name(cache_file.name + ".tmp")
        tmp.write_text(json.dumps(new, ensure_ascii=False))
        os.replace(tmp, cache_file)
    result = [tracks[p] for _, p in files]
    for (src, p), t in zip(files, result):
        t["source"] = str(src)
        t["size"] = stats[p].st_size
        key = dup_key(t["tags"])
        if key:
            t["duplicate_of"] = seen.get(key)
            seen.setdefault(key, t["path"])
    return result, reused
