"""Expose Windows media sessions to the LX04 host and device voice routes."""

import json
import os
import queue
import subprocess
import threading
import time
from contextlib import suppress
from pathlib import Path

from windows_timed_lyrics import TimedLyrics


ACTIONS = frozenset(("play", "pause", "previous", "next"))
POWERSHELL = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"


class MediaWorker:
    """Run a persistent local Windows PowerShell worker with a deadline per call."""

    def __init__(self, script):
        self._script = Path(__file__).with_name(script)
        self._access = threading.Lock()
        self._process = None
        self._replies = None

    def _start(self):
        process = subprocess.Popen(
            [str(POWERSHELL), "-NoProfile", "-NonInteractive", "-File", str(self._script)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW,
        )
        replies = queue.Queue()

        def read():
            with process.stdout:
                for line in process.stdout:
                    replies.put(line)
            replies.put(None)

        threading.Thread(target=read, daemon=True).start()
        self._process, self._replies = process, replies

    def request(self, operation, *, timeout=2.5, **target):
        """Run a session query or action, returning an empty result on disconnect."""
        deadline = time.monotonic() + timeout
        if not self._access.acquire(timeout=timeout):
            return {}
        try:
            if self._process is None:
                self._start()
            process = self._process
            process.stdin.write(json.dumps({"op": operation, **target}) + "\n")
            process.stdin.flush()
            line = self._replies.get(timeout=max(0, deadline - time.monotonic()))
            if line is None:
                raise EOFError
            return json.loads(line)
        except (OSError, ValueError, EOFError, queue.Empty):
            if self._process is not None:
                with suppress(OSError, subprocess.TimeoutExpired):
                    self._process.kill()
                    self._process.wait(timeout=0.25)
                with suppress(OSError):
                    self._process.stdin.close()
                self._process = None
            return {}
        finally:
            self._access.release()


class WindowsMedia:
    """Coordinate media state, controls, and independent lyric lookups."""

    def __init__(self):
        self._playback = MediaWorker("windows_media.ps1")
        self._native_lyrics = MediaWorker("windows_lyrics.ps1")
        self._timed_lyrics = TimedLyrics()
        self._apple_search = threading.Lock()
        self._refresh = threading.Event()
        self._snapshot = (0, [])

    def request(self, operation, **target):
        """Run a WinRT action or query and wake the sampler after confirmed controls."""
        result = self._playback.request(operation, **target)
        if operation in ACTIONS and result.get("ok"):
            self._refresh.set()
        return result

    def sample(self):
        """Refresh the status cache independently of screen and voice requests."""
        while True:
            result = self.request("status")
            if "sessions" in result:
                self._snapshot = (time.monotonic(), result["sessions"])
            self._refresh.wait(1)
            self._refresh.clear()

    def lyrics(self, *, id, revision, open):
        """Return a timeline when available, or the Apple Music highlighted lines."""
        target = next((row for row in self.sessions() if row["id"] == id and row["revision"] == revision
                       and row["source"].startswith("AppleInc.AppleMusicWin_")), None)
        if not target:
            return {"lines": []}
        timed = self._timed_lyrics.get(target)
        if timed is None:
            return {"lines": [], "looking_up": True}
        if timed:
            return timed
        result = self._native_lyrics.request("lyrics", title=target["title"], open=open, timeout=1.4)
        valid = any(row["id"] == id and row["revision"] == revision for row in self.sessions())
        return result if valid and "lines" in result else {"lines": []}

    def play_song(self, query):
        """Use Apple Music's search and its matching track's Play action."""
        if not self._apple_search.acquire(blocking=False):
            return False
        try:
            script = Path(__file__).with_name("windows_apple_music.ps1")
            result = subprocess.run(
                [str(POWERSHELL), "-NoProfile", "-NonInteractive", "-File", str(script)],
                input=(json.dumps({"query": query}) + "\n").encode("utf-8"),
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5.2,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            accepted = result.returncode == 0 and result.stdout.strip() == b"played"
            if accepted:
                self._refresh.set()
            return accepted
        except (OSError, subprocess.TimeoutExpired):
            return False
        finally:
            self._apple_search.release()

    def sessions(self):
        """Return recent sessions in the order used by the playback screen."""
        recorded, rows = self._snapshot
        age = time.monotonic() - recorded
        if age > 5:
            return []
        current = [{**row, "position": min(row["duration"], row["position"] + age)}
                   if row["status"] == "Playing" else row for row in rows]
        return sorted(current, key=lambda row: (not row["current"], row["status"] != "Playing"))
