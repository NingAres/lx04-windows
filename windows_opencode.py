"""Read OpenCode V2 task metadata and weekly-quota's local snapshot."""

import json
import sqlite3
import time
from contextlib import closing
from pathlib import Path


ROOT = Path.home() / ".local/share/opencode"
snapshot = {"name": "OpenCode", "tasks": [], "usage": None}


def weekly_usage(now):
    try:
        data = json.loads((ROOT / "weekly-quota.json").read_text(encoding="utf-8"))
        account, app, cap = data["remaining"], data["app"], data["cap"]
        if not all(type(v) in (int, float) and 0 <= v <= 100 for v in (account, app, cap)):
            return None
        reset = data["reset"] / 1000
        checked = data["checked"] / 1000
        if not checked <= now < reset:
            return None
        # Match the desktop tooltip: the account balance may constrain the app.
        available = min(app, account * 100 / cap) if cap else 0
        window = {"resets_at": reset, "window_minutes": 10080}
        return {"stale": now - checked >= 1800,
                "primary": {**window, "remaining": round(available, 1)},
                "secondary": {**window, "remaining": account}}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def recent_tasks(now):
    uri = (ROOT / "opencode.db").as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=0.5)) as db:
        rows = db.execute("""
            SELECT id, title, directory, time_busy, time_idle, idle_outcome, time_updated,
                   json_extract(model, '$.id')
            FROM session_v2
            WHERE parent_id IS NULL AND time_archived IS NULL AND time_busy IS NOT NULL
              AND json_extract(model, '$.providerID') = 'openai'
              AND (SELECT json_extract(data, '$.model.providerID') FROM session_message
                   WHERE session_id = session_v2.id AND type = 'assistant'
                   ORDER BY seq DESC LIMIT 1) = 'openai'
            ORDER BY time_busy DESC LIMIT 6
        """).fetchall()
    tasks = []
    for sid, title, directory, busy, idle, outcome, updated, model in rows:
        running = busy > (idle or 0)
        age = max(0, int(now - (updated if running else idle) / 1000))
        state = "Done" if outcome == "succeeded" else "Stopped"
        if running:
            state = "Working" if age < 900 else "Stopped"
        end = (now * 1000 if state == "Working" else updated) if running else idle
        tasks.append({"id": sid, "title": title, "project": Path(directory or "").name,
                      "model": model, "state": state, "age_seconds": age,
                      "total_ms": max(0, int(end - busy)), "started_at": busy})
    return sorted(tasks, key=lambda task: task["state"] != "Working")


def sample(on_request):
    global snapshot
    previous = set()
    while True:
        now = time.time()
        try:
            tasks = recent_tasks(now)
        except (sqlite3.Error, OSError, ValueError, TypeError):
            tasks = []
        active = {(t["id"], t["started_at"]) for t in tasks if t["state"] == "Working"}
        snapshot = {"name": "OpenCode", "tasks": tasks, "usage": weekly_usage(now)}
        if active - previous:
            on_request("opencode")
        previous = active
        time.sleep(3)
