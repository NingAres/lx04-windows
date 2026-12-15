"""Local display preferences and short-lived page changes."""

import copy
import json
import os
import threading
import time
import uuid
from pathlib import Path


DISPLAY_FILE = Path(os.environ["LOCALAPPDATA"]) / "LX04-Windows" / "display-settings.json"
PAGE_IDS = ("opencode", "codex", "claude", "deepseek", "sys", "media")
DEFAULTS = {
    "pages": [{"id": key, "visibility": "on" if key == "sys" else "auto", "dwell": 60}
              for key in PAGE_IDS],
    "rotate": True,
    "follow_working": False,
    "auto_return_system": True,
    "pin_seconds": 60,
}
_lock = threading.Lock()
_config = copy.deepcopy(DEFAULTS)
_focus = None
_model_requests = {}
MODEL_REQUEST_TTL = 60


def model_requested(provider):
    if provider not in ("opencode", "codex", "claude", "deepseek"):
        return
    with _lock:
        if not _config["follow_working"]:
            return
        # Move this provider to the end so snapshots list requests in arrival order.
        _model_requests.pop(provider, None)
        _model_requests[provider] = (uuid.uuid4().hex, time.monotonic())


def validate(data):
    if not isinstance(data, dict):
        raise ValueError("显示设置格式无效。")
    pages = data.get("pages")
    if not isinstance(pages, list) or len(pages) != len(PAGE_IDS):
        raise ValueError("页面列表不完整。")
    normalized, seen = [], set()
    for page in pages:
        if not isinstance(page, dict):
            raise ValueError("页面配置无效。")
        key, enabled, dwell = page.get("id"), page.get("enabled"), page.get("dwell")
        if key not in PAGE_IDS or key in seen:
            raise ValueError("页面重复或无效。")
        if type(dwell) is not int or not 5 <= dwell <= 1800:
            raise ValueError("每页停留时间须为 5–1800 秒。")
        visibility = page.get("visibility")
        if visibility is None:
            if type(enabled) is not bool:
                raise ValueError("页面显示方式无效。")
            visibility = "off" if not enabled else "on" if key == "sys" else "auto"
        if visibility not in ("auto", "on", "off") or (key == "sys" and visibility == "auto"):
            raise ValueError("页面显示方式无效。")
        normalized.append({"id": key, "visibility": visibility, "dwell": dwell})
        seen.add(key)
    if all(page["visibility"] == "off" for page in normalized):
        raise ValueError("请至少保留一个自动或手动显示的页面。")
    rotate, follow, hold = data.get("rotate"), data.get("follow_working"), data.get("pin_seconds")
    auto_return = data.get("auto_return_system", DEFAULTS["auto_return_system"])
    if type(rotate) is not bool or type(follow) is not bool or type(auto_return) is not bool:
        raise ValueError("轮播开关无效。")
    if type(hold) is not int or not 0 <= hold <= 3600:
        raise ValueError("手动切页停留时间须为 0–3600 秒。")
    return {"pages": normalized, "rotate": rotate, "follow_working": follow,
            "auto_return_system": auto_return, "pin_seconds": hold}


def load():
    global _config
    try:
        data = json.loads(DISPLAY_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("pages"), list):
            pages = data["pages"]
            ids = [p.get("id") for p in pages if isinstance(p, dict)]
            if "media" not in ids:
                pages.append(copy.deepcopy(DEFAULTS["pages"][-1]))
            if "opencode" not in ids and "codex" in ids:
                pages.insert(ids.index("codex"), copy.deepcopy(DEFAULTS["pages"][0]))
        saved = validate(data)
    except (OSError, ValueError):
        return
    with _lock:
        _config = saved


def save(data, availability):
    global _config
    updated = validate(data)
    with _lock:
        DISPLAY_FILE.parent.mkdir(parents=True, exist_ok=True)
        temp = DISPLAY_FILE.with_suffix(".next")
        temp.write_text(json.dumps(updated, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temp.replace(DISPLAY_FILE)
        _config = updated
    return snapshot(availability)


def focus(page, availability):
    global _focus
    with _lock:
        availability = {**availability, **dict.fromkeys(active_model_requests(time.monotonic()), True)}
        if not any(item["id"] == page and is_enabled(item, availability) for item in _config["pages"]):
            raise ValueError("此页当前未显示。可设为「始终显示」并保存。")
        _focus = (page, uuid.uuid4().hex, time.monotonic() + _config["pin_seconds"])
    return snapshot(availability)


def is_enabled(page, availability):
    return page["visibility"] == "on" or (
        page["visibility"] == "auto" and availability.get(page["id"], False)
    )


def active_model_requests(now):
    if not _config["follow_working"]:
        return {}
    return {page: token for page, (token, started) in _model_requests.items()
            if now - started < MODEL_REQUEST_TTL}


def snapshot(availability):
    with _lock:
        result = copy.deepcopy(_config)
        now = time.monotonic()
        requests = active_model_requests(now)
        availability = {**availability, **dict.fromkeys(requests, True)}
        for item in result["pages"]:
            item["has_data"] = availability.get(item["id"], False)
            item["enabled"] = is_enabled(item, availability)
        if result["follow_working"]:
            enabled = {item["id"] for item in result["pages"] if item["enabled"]}
            result["model_requests"] = [{"page": page, "token": token}
                                        for page, token in requests.items() if page in enabled]
        if _focus:
            page, token, until = _focus
            remaining = until - now
            if remaining > -8 and any(item["id"] == page and item["enabled"] for item in result["pages"]):
                result["focus"] = {"page": page, "token": token, "remaining": max(0, round(remaining, 1))}
        return result
