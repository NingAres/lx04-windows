"""Load time-coded lyrics by song identity and cache repeated lookups."""

import base64
import binascii
import html
import json
import logging
import math
import os
import re
import threading
import time
import unicodedata
import zlib
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from ctypes import create_unicode_buffer, windll
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from windows_qrc import decrypt_qrc


LOCAL_LYRICS = Path(os.environ["LOCALAPPDATA"]) / "LX04-Windows" / "lyrics"
STAMP = re.compile(r"\[(\d{1,3}):(\d{2}(?:[.:]\d{1,3})?)\]")
KRC_LINE = re.compile(r"^\[(\d{1,8}),(\d{1,8})\](.*)$")
KRC_WORD = re.compile(r"<(\d{1,8}),(\d{1,8}),(?:-?\d+)>")
QRC_WORD = re.compile(r"\((\d{1,8}),(\d{1,8})\)")
YRC_WORD = re.compile(r"\((\d{1,8}),(\d{1,8}),(?:-?\d+)\)")
LRC_WORD = re.compile(r"<(\d{1,3}):(\d{2}(?:[.:]\d{1,3})?)>")
KRC_MASK = bytes.fromhex("40 47 61 77 5e 32 74 47 51 36 31 2d ce d2 6e 69")
USER_AGENT = "LX04-Windows/1.0 (https://github.com/NingAres/lx04-windows)"
ARTIST_ALIASES = {"邓紫棋": "gem", "鄧紫棋": "gem", "gem邓紫棋": "gem", "gem鄧紫棋": "gem"}
LCID_CHINESE_SIMPLIFIED = 0x0804
LCMAP_SIMPLIFIED_CHINESE = 0x02000000
KUGOU_SONG_SEARCH = "http://mobilecdn.kugou.com/api/v3/search/song"
KUGOU_LYRIC_API = "https://lyrics.kugou.com"
BRACKET_SUFFIX = re.compile(r"\s*[(（\[【]([^()（）\[\]【】]+)[)）\]】]\s*$")
VERSION_TAG = re.compile(
    r"live|现场|演唱会|伴奏|acoustic|remix|\bdj\b|demo|翻唱|纯音乐|instrumental|"
    r"cover|加速|慢摇|sped up|slowed|remaster|重制|清唱|\d+(?:\.\d+)?x",
    re.I,
)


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
    entries = sorted(events.items())
    if sum(bool(text) for _, text in entries) < 2:
        return []
    rows = []
    for index, (at, text) in enumerate(entries):
        tags = list(LRC_WORD.finditer(text))
        if not tags:
            rows.append([at, text])
            continue
        next_row = entries[index + 1][0] if index + 1 < len(entries) else duration
        stamps = [max(at, 60 * int(tag[1]) + float(tag[2].replace(":", ".")) - offset) for tag in tags]
        words = []
        if tags[0].start():
            words.append([at, stamps[0], text[:tags[0].start()]])
        for word_index, tag in enumerate(tags):
            if word_index + 1 < len(tags):
                end_index = tags[word_index + 1].start()
                end_time = stamps[word_index + 1]
            else:
                end_index = len(text)
                end_time = min(next_row, stamps[word_index] + 3)
            token = text[tag.end():end_index]
            if token:
                words.append([stamps[word_index], max(stamps[word_index], end_time), token])
        if words:
            rows.append([at, "".join(word[2] for word in words), words])
    return rows


def simplified_chinese(value):
    """Normalize Unicode and use Windows to map traditional Chinese to simplified."""
    name = unicodedata.normalize("NFKC", value).casefold()
    if re.search(r"[\u3400-\u9fff]", name):
        simplified = create_unicode_buffer(len(name) * 2 + 1)
        if windll.kernel32.LCMapStringW(
            LCID_CHINESE_SIMPLIFIED, LCMAP_SIMPLIFIED_CHINESE, name, -1, simplified, len(simplified)
        ):
            name = simplified.value
    return name


def normalized(value):
    """Normalize spelling and punctuation for a lyric catalog comparison."""
    return "".join(char for char in simplified_chinese(value) if char.isalnum()) if isinstance(value, str) else ""


def normalized_artist(value):
    name = normalized(value)
    return ARTIST_ALIASES.get(name, name)


def local_filename(artist, title):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", f"{artist} - {title}").strip(". ")
    return LOCAL_LYRICS / f"{name[:180]}.lrc"


def fetch_lyric_text(endpoint, referer=None, **params):
    """Fetch a bounded response from a lyric catalog."""
    headers = {"User-Agent": USER_AGENT}
    if referer:
        headers["Referer"] = referer
    request = Request(endpoint + "?" + urlencode(params, quote_via=quote), headers=headers)
    try:
        with urlopen(request, timeout=3) as response:
            return response.read(2_000_000).decode("utf-8-sig")
    except (OSError, UnicodeError):
        return ""


def fetch_lyric_json(endpoint, **params):
    """Read a JSON response, treating malformed or unavailable data as a miss."""
    try:
        return json.loads(fetch_lyric_text(endpoint, **params))
    except ValueError:
        return None


def search_lrclib(**params):
    """Return candidates for an LRCLIB search, or an empty list on failure."""
    candidates = fetch_lyric_json("https://lrclib.net/api/search", **params)
    return candidates if isinstance(candidates, list) else []


def parse_krc(content, duration):
    """Decode KRC and return rows with absolute word timestamps in seconds."""
    if not isinstance(content, str) or len(content) > 256_000:
        return []
    try:
        raw = base64.b64decode(content, validate=True)
        if not raw.startswith(b"krc1"):
            return []
        packed = bytes(value ^ KRC_MASK[index % len(KRC_MASK)] for index, value in enumerate(raw[4:]))
    except binascii.Error:
        return []
    return parse_word_lyrics(inflate_lyric(packed), duration, KRC_WORD, relative=True)


def inflate_lyric(packed):
    """Decode a bounded compressed Unicode lyric response."""
    try:
        decoder = zlib.decompressobj()
        decoded = decoder.decompress(packed, 240_001)
        return decoded.decode("utf-8-sig") if decoder.eof and len(decoded) <= 240_000 else ""
    except (UnicodeError, zlib.error):
        return ""


def parse_word_lyrics(source, duration, pattern, *, relative=False, postfix=False):
    """Parse KRC, QRC or YRC lines into the shared playback timeline."""
    if not isinstance(source, str) or len(source) > 240_000:
        return []
    rows = {}
    for line in source.splitlines():
        header = KRC_LINE.match(line)
        if not header:
            continue
        start = int(header[1])
        if start / 1000 > duration:
            continue
        body = header[3]
        tags = list(pattern.finditer(body))
        words = []
        for index, tag in enumerate(tags):
            if postfix:
                begin = tags[index - 1].end() if index else 0
                token = body[begin:tag.start()]
            else:
                end = tags[index + 1].start() if index + 1 < len(tags) else len(body)
                token = body[tag.end():end]
            at = ((start if relative else 0) + int(tag[1])) / 1000
            if token:
                words.append([at, at + int(tag[2]) / 1000, token])
        text = "".join(word[2] for word in words) if tags else body
        if text.strip() and len(text) <= 280:
            rows[start] = [start / 1000, text, words] if words else [start / 1000, text]
    result = [row for _, row in sorted(rows.items())]
    return result if any(len(row) == 3 and len(row[2]) > 1 for row in result) else []


def artist_names(value):
    """Compare singer lists written with different catalog separators."""
    if not isinstance(value, str):
        return set()
    return {name for part in re.split(r"[、＆&/;,，]", value) if (name := normalized_artist(part))}


def split_title(value):
    """Separate catalogue subtitles from tags that identify a different recording."""
    title = simplified_chinese(value) if isinstance(value, str) else ""
    versions = set()
    while suffix := BRACKET_SUFFIX.search(title):
        versions.update(tag.casefold() for tag in VERSION_TAG.findall(suffix[1]))
        title = title[:suffix.start()]
    # Some catalogues delimit the same version information with a dash.
    parts = re.split(r"\s+[–—-]\s+", title)
    if len(parts) > 1 and (tags := VERSION_TAG.findall(parts[-1])):
        versions.update(tag.casefold() for tag in tags)
        title = " - ".join(parts[:-1])
    return title.strip(), versions


def search_variants(title, artist):
    """Try SMTC metadata, its simplified spelling, primary artist and base title."""
    base, _ = split_title(title)
    primary = re.split(r"\s*[、＆&/;,，]\s*", artist, maxsplit=1)[0]
    pairs = ((title, artist), (simplified_chinese(title), simplified_chinese(artist)),
             (title, primary), (base, artist), (base, primary))
    return tuple(dict.fromkeys((name, singer) for name, singer in pairs if name))


def recording_rank(title, artist, duration, name, singer, length):
    """Rank an exact identity or a subtitle variant while keeping live and remix tags."""
    base, versions = split_title(title)
    candidate, candidate_versions = split_title(name)
    if not candidate or normalized(base) != normalized(candidate) or versions != candidate_versions:
        return None
    wanted_artists, found_artists = artist_names(artist), artist_names(singer)
    if not wanted_artists or not found_artists or not (
        wanted_artists.issubset(found_artists) or found_artists.issubset(wanted_artists)
    ):
        return None
    if not isinstance(length, (int, float)) or not 0 < length or abs(length - duration) > 5:
        return None
    return (wanted_artists != found_artists, normalized(title) != normalized(name), abs(length - duration))


def lyric_result(rows, source, title, artist, duration):
    """Keep the matched recording alongside its timeline for the source chooser."""
    return {"timed": rows, "source": source, "track": {
        "title": title if isinstance(title, str) else "",
        "artist": artist if isinstance(artist, str) else "",
        "duration": duration if isinstance(duration, (int, float)) and math.isfinite(duration) and duration > 0 else None,
    }}


def download_kugou_lyrics(candidates, duration, song=None):
    """Read KRC from the lyric candidates returned for a song hash or keyword."""
    for match in candidates[:3]:
        if not isinstance(match, dict) or not match.get("id") or not match.get("accesskey"):
            continue
        data = fetch_lyric_json(KUGOU_LYRIC_API + "/download", ver=1, client="pc", id=match["id"],
                                accesskey=match["accesskey"], fmt="krc", charset="utf8")
        if isinstance(data, dict):
            rows = parse_krc(data.get("content"), duration)
            if rows:
                length = match.get("duration")
                fallback = song or {}
                return lyric_result(rows, "kugou", fallback.get("songname") or match.get("song"),
                                    fallback.get("singername") or match.get("singer"),
                                    fallback.get("duration") or
                                    (length / 1000 if isinstance(length, (int, float)) else None))
    return {}


def load_kugou_lyrics(title, artist, duration):
    """Follow the taskbar app's song search, recording match and hash-based KRC lookup."""
    duration_ms = round(duration * 1000)
    seen_hashes = set()
    variants = search_variants(title, artist)
    for name, singer in variants:
        keyword = f"{name} {singer}"
        data = fetch_lyric_json(KUGOU_SONG_SEARCH, format="json", keyword=keyword, page=1, pagesize=10, showtype=1)
        if not isinstance(data, dict):
            break
        songs = json_field(data, "data", "info")
        if not isinstance(songs, list):
            continue
        matches = []
        for song in songs:
            if not isinstance(song, dict) or not song.get("hash") or song["hash"] in seen_hashes:
                continue
            rank = recording_rank(title, artist, duration, song.get("songname"),
                                  song.get("singername"), song.get("duration"))
            if rank is not None:
                matches.append((rank, song))
        for _, song in sorted(matches, key=lambda match: match[0])[:3]:
            song_hash = song["hash"]
            seen_hashes.add(song_hash)
            data = fetch_lyric_json(KUGOU_LYRIC_API + "/search", ver=1, man="yes", client="pc",
                                    hash=song_hash, duration=duration_ms)
            if isinstance(data, dict) and isinstance(data.get("candidates"), list):
                match = download_kugou_lyrics(data["candidates"], duration, song)
                if match:
                    return match
    # A song can still have a lyric entry in a region where the catalogue omits its audio.
    for name, singer in variants:
        data = fetch_lyric_json(KUGOU_LYRIC_API + "/search", ver=1, man="yes", client="pc",
                                keyword=f"{name} {singer}", duration=duration_ms)
        if not isinstance(data, dict) or not isinstance(data.get("candidates"), list):
            continue
        matches = []
        for row in data["candidates"]:
            if not isinstance(row, dict) or not isinstance(row.get("duration"), (int, float)):
                continue
            rank = recording_rank(title, artist, duration, row.get("song"), row.get("singer"), row["duration"] / 1000)
            if rank is not None:
                matches.append((rank, row))
        match = download_kugou_lyrics([row for _, row in sorted(matches, key=lambda match: match[0])], duration)
        if match:
            return match
    return {}


def json_field(value, *keys):
    """Read a field from a nested catalog response."""
    for key in keys:
        if not isinstance(value, dict):
            return None
        value = value.get(key)
    return value


def singer_list(rows):
    """Join the singer names used by QQ, NetEase and Soda's catalog responses."""
    if not isinstance(rows, list):
        return ""
    return "/".join(row["name"] for row in rows if isinstance(row, dict) and isinstance(row.get("name"), str))


def find_ranked_songs(title, artist, duration, search, identity):
    """Try metadata variants and retain unique recordings in matched order."""
    seen = set()
    for name, singer in search_variants(title, artist):
        songs = search(f"{name} {singer}")
        ranked = []
        if not isinstance(songs, list):
            return
        for song in songs:
            if not isinstance(song, dict):
                continue
            key, track_name, singers, length = identity(song)
            if not key or key in seen:
                continue
            rank = recording_rank(title, artist, duration, track_name, singers, length)
            if rank is not None:
                ranked.append((rank, key, song))
        for _, key, song in sorted(ranked, key=lambda item: item[0]):
            if key not in seen:
                seen.add(key)
                yield song


QQ_API = "https://c.y.qq.com"
NETEASE_API = "https://music.163.com"
SODA_REFERER = "https://music.douyin.com/"


def search_qq(keyword):
    """Read the QQ catalog using the same search endpoint as the taskbar app."""
    data = fetch_lyric_json(QQ_API + "/soso/fcgi-bin/client_search_cp",
                            referer="https://y.qq.com/", w=keyword, n=10, p=1, format="json", new_json=1)
    return json_field(data, "data", "song", "list")


def qq_identity(song):
    """Read ID, artist and duration from a QQ candidate."""
    return (song.get("mid") or song.get("songmid") or song.get("id") or song.get("songid"),
            song.get("name") or song.get("songname"), singer_list(song.get("singer")), song.get("interval"))


def load_qq_lyrics(title, artist, duration):
    """Try QQ QRC before QQ LRC across matched recordings, reusing the search."""
    candidates = []
    for song in find_ranked_songs(title, artist, duration, search_qq, qq_identity):
        candidates.append(song)
        track_id = song.get("id") or song.get("songid")
        if not str(track_id).isdigit():
            continue
        body = fetch_lyric_text(QQ_API + "/qqmusic/fcgi-bin/lyric_download.fcg", referer=QQ_API + "/",
                                musicid=track_id, version=15, miniversion=82, lrctype=4)
        match = re.search(r"<content\b[^>]*>\s*(?:<!\[CDATA\[)?([\da-fA-F\s]+)", body)
        if not match or len(match[1]) > 200_000:
            continue
        try:
            content = inflate_lyric(decrypt_qrc(bytes.fromhex(match[1])))
        except ValueError:
            continue
        embedded = re.search(r'LyricContent="([^"]*)"', content)
        rows = parse_word_lyrics(html.unescape(embedded[1]) if embedded else content, duration, QRC_WORD, postfix=True)
        if rows:
            return lyric_result(rows, "qq-qrc", *qq_identity(song)[1:])
    for song in candidates:
        mid = song.get("mid") or song.get("songmid")
        if not mid:
            continue
        data = fetch_lyric_json(QQ_API + "/lyric/fcgi-bin/fcg_query_lyric_new.fcg",
                                referer="https://y.qq.com/portal/player.html", songmid=mid,
                                g_tk=5381, format="json", nobase64=0)
        encoded = json_field(data, "lyric")
        if not isinstance(encoded, str):
            continue
        try:
            rows = parse_lrc(html.unescape(base64.b64decode(encoded).decode("utf-8-sig")), duration)
        except (binascii.Error, UnicodeError):
            continue
        if rows:
            return lyric_result(rows, "qq-lrc", *qq_identity(song)[1:])
    return {}


def search_netease(keyword):
    """Search the NetEase track catalog."""
    data = fetch_lyric_json(NETEASE_API + "/api/cloudsearch/pc", referer=NETEASE_API + "/",
                            csrf_token="", s=keyword, type=1, offset=0, limit=10)
    return json_field(data, "result", "songs")


def netease_identity(song):
    """Read ID, artist and duration from a NetEase candidate."""
    milliseconds = song.get("dt") or song.get("duration")
    return (song.get("id"), song.get("name"), singer_list(song.get("ar")),
            milliseconds / 1000 if isinstance(milliseconds, (int, float)) else None)


def load_netease_lyrics(title, artist, duration):
    """Read NetEase YRC with an LRC fallback for the matched recording."""
    for song in find_ranked_songs(title, artist, duration, search_netease, netease_identity):
        data = fetch_lyric_json(NETEASE_API + "/api/song/lyric", referer=NETEASE_API + "/",
                                id=song["id"], lv=1, kv=1, tv=1, yv=1, ytv=1, rv=1, yrv=1)
        rows = parse_word_lyrics(json_field(data, "yrc", "lyric"), duration, YRC_WORD)
        if rows:
            return lyric_result(rows, "netease-yrc", *netease_identity(song)[1:])
        rows = parse_lrc(json_field(data, "lrc", "lyric"), duration)
        if rows:
            return lyric_result(rows, "netease-lrc", *netease_identity(song)[1:])
    return {}


def search_soda(keyword):
    """Read the track entities from Soda Music's catalog."""
    data = fetch_lyric_json("https://api.qishui.com/luna/search/track", referer=SODA_REFERER,
                            q=keyword, cursor=0, count=20, aid=386088)
    groups = json_field(data, "result_groups")
    if not isinstance(groups, list):
        return None
    tracks = []
    for group in groups:
        items = json_field(group, "data")
        if json_field(group, "id") == "tracks" and isinstance(items, list):
            tracks.extend(json_field(item, "entity", "track") for item in items)
    return tracks


def soda_identity(song):
    """Read ID, artist and duration from a Soda Music candidate."""
    milliseconds = song.get("duration")
    return (song.get("id"), song.get("name"), singer_list(song.get("artists")),
            milliseconds / 1000 if isinstance(milliseconds, (int, float)) else None)


def load_soda_lyrics(title, artist, duration):
    """Read Soda's KRC or LRC for the matched recording."""
    for song in find_ranked_songs(title, artist, duration, search_soda, soda_identity):
        track_id = str(song["id"])
        if not track_id.isdigit():
            continue
        data = fetch_lyric_json("https://beta-luna.douyin.com/luna/h5/seo_track", referer=SODA_REFERER,
                                track_id=track_id, device_platform="web")
        if str(json_field(data, "seo_track", "track", "id")) != track_id:
            continue
        kind = json_field(data, "lyric", "type")
        text = json_field(data, "lyric", "content")
        rows = []
        if kind == "krc":
            rows = parse_word_lyrics(text, duration, KRC_WORD, relative=True)
        elif kind == "lrc":
            rows = parse_lrc(text, duration)
        if rows:
            return lyric_result(rows, "soda-" + kind, *soda_identity(song)[1:])
    return {}


def match_lrclib(candidates, title, artist, album, duration):
    """Select parseable timed lyrics for the same track, artist, and duration."""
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
            return lyric_result(rows, "lrclib", match.get("trackName"), match.get("artistName"), match.get("duration"))
    return {}


def parse_lrclib_words(content, duration):
    """Read the optional LRCLIB lyricsfile word timeline."""
    if not isinstance(content, str) or not 0 < len(content) <= 240_000:
        return []
    try:
        document = json.loads(content)
    except ValueError:
        try:
            import yaml
        except ImportError:
            return []
        try:
            document = yaml.safe_load(content)
        except (yaml.YAMLError, RecursionError, ValueError):
            return []
    lines = json_field(document, "lines")
    if not isinstance(lines, list) or len(lines) > 4096:
        return []
    rows = {}
    for line in lines:
        start = json_field(line, "start_ms")
        if not isinstance(start, int) or not 0 <= start / 1000 <= duration:
            continue
        source_words = line.get("words")
        words = []
        if isinstance(source_words, list) and len(source_words) <= 280:
            for index, word in enumerate(source_words):
                at, end, text = (json_field(word, field) for field in ("start_ms", "end_ms", "text"))
                if not isinstance(at, int) or not isinstance(text, str) or not 0 <= at / 1000 <= duration or not text:
                    continue
                if not isinstance(end, int):
                    end = (json_field(source_words[index + 1], "start_ms") if index + 1 < len(source_words)
                           else line.get("end_ms"))
                words.append([at / 1000, max(at, end if isinstance(end, int) else at) / 1000, text[:280]])
        text = "".join(word[2] for word in words) if words else line.get("text")
        if isinstance(text, str) and text.strip() and len(text) <= 280:
            rows[start] = [start / 1000, text, words] if words else [start / 1000, text]
    return [row for _, row in sorted(rows.items())]


def load_lrclib_lyrics(title, artist, album, duration):
    """Use the upstream exact LRCLIB lookup before alternate catalog searches."""
    for name, singer, record in dict.fromkeys(((title, artist, album),
                                              (simplified_chinese(title), simplified_chinese(artist),
                                               simplified_chinese(album)))):
        params = {"track_name": name, "artist_name": singer, "duration": round(duration)}
        if record:
            params["album_name"] = record
        data = fetch_lyric_json("https://lrclib.net/api/get", **params)
        if not isinstance(data, dict) or data.get("instrumental"):
            continue
        rows = parse_lrclib_words(data.get("lyricsfile"), duration) if data.get("hasWordSync") else []
        rows = rows or parse_lrc(data.get("syncedLyrics"), duration)
        if rows:
            return lyric_result(rows, "lrclib", data.get("trackName"), data.get("artistName"), data.get("duration"))
    for name, singer in search_variants(title, artist):
        match = match_lrclib(search_lrclib(track_name=name, artist_name=singer), title, artist, album, duration)
        if match:
            return match
    return match_lrclib(search_lrclib(q=title), title, artist, album, duration)


def load_local_lyrics(title, artist, duration):
    """Load the matched track's local LRC sidecar."""
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            file = local_filename(artist, title)
            if file.stat().st_size <= 240_000:
                rows = parse_lrc(file.read_text(encoding=encoding), duration)
                if rows:
                    return lyric_result(rows, "local", title, artist, duration)
            break
        except OSError:
            break
        except UnicodeError:
            continue
    return {}


class TimedLyrics:
    """Run bounded song lookups independently of live playback and native lyrics."""

    def __init__(self):
        self._pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="lx04-lyrics")
        self._cache = OrderedDict()
        self._lock = threading.Lock()
        self._providers = {
            "local": load_local_lyrics,
            "kugou": load_kugou_lyrics,
            "qq": load_qq_lyrics,
            "lrclib": load_lrclib_lyrics,
            "netease": load_netease_lyrics,
            "soda": load_soda_lyrics,
        }

    def get(self, row, *, source="", list_sources=False):
        """Return selected lyrics or progressively list the available sources."""
        title, artist, duration = row["title"], row["artist"] or "", row["duration"]
        artist, _, album = artist.partition(" — ")
        if not title or not artist or not 0 < duration <= 3600:
            return {}
        if source and source not in self._providers:
            return {}
        track = (title, artist, row["album"] or album, duration)
        providers = (source,) if source and not list_sources else self._providers
        available = []
        pending = False
        with self._lock:
            for provider in providers:
                result = self._lookup(track, provider, limit=2 if list_sources else 3)
                if not list_sources:
                    if result is None:
                        return {"timed": [], "looking_up": True}
                    if result:
                        return result
                elif result is None:
                    pending = True
                elif result:
                    available.append({
                        "id": provider, "source": result["source"],
                        "track": result["track"],
                        "word_timed": any(len(line) > 2 and line[2] for line in result["timed"]),
                    })
        return {"sources": available, "looking_up": pending} if list_sources else {}

    def _lookup(self, track, provider, *, limit):
        """Reuse a provider lookup for automatic playback and manual selection."""
        key = (track, provider)
        now = time.monotonic()
        cached = self._cache.get(key)
        if cached and cached[1].done() and now - cached[0] >= 900:
            del self._cache[key]
            cached = None
        if cached is None:
            if sum(not future.done() for _, future in self._cache.values()) >= limit:
                return None
            title, artist, album, duration = track
            args = (title, artist, album, duration) if provider == "lrclib" else (title, artist, duration)
            cached = (now, self._pool.submit(self._fetch, provider, args))
            self._cache[key] = cached
        self._cache.move_to_end(key)
        if len(self._cache) > 128:
            oldest_done = next(item for item, (_, future) in self._cache.items() if future.done())
            del self._cache[oldest_done]
        future = cached[1]
        if not future.done():
            return None
        return future.result()

    def _fetch(self, provider, args):
        """Treat a provider error as a miss so other sources remain selectable."""
        try:
            return self._providers[provider](*args)
        except Exception:
            logging.getLogger(__name__).exception("Could not load lyric provider %s", provider)
            return {}
