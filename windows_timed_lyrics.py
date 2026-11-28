"""Load time-coded lyrics by song identity and cache repeated lookups."""

import json
import os
import re
import threading
import time
import unicodedata
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen


LOCAL_LYRICS = Path(os.environ["LOCALAPPDATA"]) / "LX04-Windows" / "lyrics"
STAMP = re.compile(r"\[(\d{1,3}):(\d{2}(?:[.:]\d{1,3})?)\]")
USER_AGENT = "LX04-Windows/1.0 (https://github.com/NingAres/lx04-windows)"
ARTIST_ALIASES = {"邓紫棋": "gem", "鄧紫棋": "gem", "gem邓紫棋": "gem", "gem鄧紫棋": "gem"}


def parse_lrc(source, duration):
    """Convert standard LRC timestamps and file offsets to sorted seconds and lines."""
    if not isinstance(source, str) or len(source) > 120_000:
        return []
    metadata = re.search(r"\[offset\s*:\s*([+-]?\d{1,5})\]", source, re.I)
    offset = int(metadata[1]) / 1000 if metadata else 0
    events = {}
    for line in source.splitlines():
        stamps = list(STAMP.finditer(line))
        if not stamps:
            continue
        text = line[stamps[-1].end():].strip()
        for stamp in stamps:
            seconds = float(stamp[2].replace(":", "."))
            at = round(max(0, 60 * int(stamp[1]) + seconds - offset), 3)
            if seconds < 60 and at <= duration + 2:
                if at not in events or text:
                    events[at] = text[:280]
    return [[at, text] for at, text in sorted(events.items())] if sum(bool(text) for text in events.values()) >= 2 else []


def normalized(value):
    if not isinstance(value, str):
        return ""
    return "".join(char for char in unicodedata.normalize("NFKC", value).casefold() if char.isalnum())


def normalized_artist(value):
    name = normalized(value)
    return ARTIST_ALIASES.get(name, name)


def local_filename(artist, title):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", f"{artist} - {title}").strip(". ")
    return LOCAL_LYRICS / f"{name[:180]}.lrc"


def load_timed_lyrics(title, artist, album, duration):
    """Prefer a local sidecar, then an exact LRCLIB track/artist/duration match."""
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            file = local_filename(artist, title)
            if file.stat().st_size <= 240_000:
                rows = parse_lrc(file.read_text(encoding=encoding), duration)
                if rows:
                    return {"timed": rows, "source": "local"}
            break
        except OSError:
            break
        except UnicodeError:
            continue
    query = urlencode({"track_name": title, "artist_name": artist})
    request = Request("https://lrclib.net/api/search?" + query, headers={"User-Agent": USER_AGENT})
    try:
        with urlopen(request, timeout=3) as response:
            candidates = json.loads(response.read(2_000_000))
    except (OSError, ValueError):
        return {}
    if not isinstance(candidates, list):
        return {}
    wanted_title, wanted_artist = normalized(title), normalized_artist(artist)
    wanted_album = normalized(re.sub(r"\s*[-–]\s*single\s*$", "", album, flags=re.I))
    matches = [row for row in candidates if isinstance(row, dict) and row.get("syncedLyrics")
               and normalized(row.get("trackName")) == wanted_title
               and normalized_artist(row.get("artistName")) == wanted_artist
               and isinstance(row.get("duration"), (int, float)) and abs(row["duration"] - duration) <= 2]
    matches.sort(key=lambda row: (bool(wanted_album and normalized(row.get("albumName")) != wanted_album),
                                  abs(row["duration"] - duration)))
    for match in matches:
        rows = parse_lrc(match["syncedLyrics"], duration)
        if rows:
            return {"timed": rows, "source": "lrclib"}
    return {}


class TimedLyrics:
    """Run bounded song lookups independently of live playback and native lyrics."""

    def __init__(self):
        self._pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="lx04-lyrics")
        self._cache = OrderedDict()
        self._lock = threading.Lock()

    def get(self, row):
        """Return a completed result or None while the source is being checked."""
        title, artist, duration = row["title"], row["artist"] or "", row["duration"]
        artist, _, album = artist.partition(" — ")
        if not title or not artist or not 0 < duration <= 3600:
            return {}
        key = (title, artist, row["album"] or album, duration)
        with self._lock:
            cached = self._cache.get(key)
            if cached and cached[0] < time.monotonic() - 900 and cached[1].done():
                del self._cache[key]
                cached = None
            if cached is None:
                if sum(not value[1].done() for value in self._cache.values()) >= 2:
                    return None
                cached = (time.monotonic(), self._pool.submit(load_timed_lyrics, *key))
                self._cache[key] = cached
            self._cache.move_to_end(key)
            if len(self._cache) > 32:
                self._cache.popitem(last=False)
        future = cached[1]
        return future.result() if future.done() else None
