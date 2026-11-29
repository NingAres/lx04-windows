"""Keep the most recent completed voice exchanges on this Windows account."""

import json
import math
import subprocess
import threading
import time
import uuid


class VoiceHistory:
    limit = 20

    def __init__(self, path, protect):
        self._path = path
        self._protect = protect
        self._lock = threading.Lock()
        self._entries = []
        self._read_error = False
        self._write_error = False

    def load(self):
        with self._lock:
            try:
                raw = self._protect("Unprotect", self._path.read_bytes())
                entries = json.loads(raw)
                if not isinstance(entries, list):
                    raise ValueError("Conversation history must be a list.")
                self._entries = [row for row in entries[:self.limit] if self._valid_entry(row)]
                self._read_error = False
            except FileNotFoundError:
                if self._path.exists():
                    self._read_error = True
            except (OSError, ValueError, subprocess.SubprocessError):
                self._read_error = True

    @staticmethod
    def _valid_entry(row):
        return (isinstance(row, dict) and
                all(isinstance(row.get(field), str) for field in ("id", "provider", "model", "question", "reply")) and
                type(row.get("at")) in (float, int) and math.isfinite(row["at"]) and 0 < row["at"] < 253402300800)

    def record(self, provider, model, question, reply, *, usage=None, at=None):
        exchange = {"id": uuid.uuid4().hex, "at": time.time() if at is None else at, "provider": provider,
                    "model": model, "question": question, "reply": reply}
        if usage:
            exchange["usage"] = dict(usage)
        return self.merge([exchange])

    def merge(self, entries):
        with self._lock:
            if self._read_error:
                return False
            by_id = {row["id"]: row for row in self._entries}
            for row in entries:
                if self._valid_entry(row):
                    by_id.setdefault(row["id"], row)
            updated = sorted(by_id.values(), key=lambda row: row["at"], reverse=True)[:self.limit]
            if updated == self._entries:
                return True
            try:
                encoded = json.dumps(updated, ensure_ascii=False).encode("utf-8")
                encrypted = self._protect("Protect", encoded)
                self._path.parent.mkdir(parents=True, exist_ok=True)
                pending = self._path.with_suffix(".next")
                pending.write_bytes(encrypted)
                pending.replace(self._path)
            except (OSError, subprocess.SubprocessError):
                self._write_error = True
                return False
            self._entries = updated
            self._write_error = False
            return True

    def latest(self, provider):
        with self._lock:
            for exchange in self._entries:
                if exchange["provider"] != provider:
                    continue
                question = " ".join(exchange["question"].split())
                reply = " ".join(exchange["reply"].split())
                return {"at": exchange["at"],
                        "question": question[:160] + ("…" if len(question) > 160 else ""),
                        "reply_preview": reply[:240] + ("…" if len(reply) > 240 else ""),
                        "usage": exchange.get("usage")}
        return None

    def snapshot(self):
        with self._lock:
            return {"entries": list(self._entries), "read_error": self._read_error,
                    "write_error": self._write_error, "limit": self.limit}
