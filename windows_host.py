"""Serve the LX04 display locally and optionally to a paired LAN device."""

import base64
import csv
import hmac
import ipaddress
import json
import math
import os
import queue
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import webbrowser
from collections import deque
from contextlib import ExitStack, closing
from datetime import datetime, timedelta, timezone
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

import psutil
from bridge import claude
from read_cpu_temperature import DEFAULT_OUTPUT as CPU_TEMPERATURE_SNAPSHOT
from read_cpu_temperature import start_scheduled_watch
import windows_display_settings as display_settings
import windows_opencode
from windows_media import ACTIONS as MEDIA_ACTIONS, WindowsMedia
from windows_voice_history import VoiceHistory


ROOT = Path(__file__).resolve().parent
DISPLAY_DIR = ROOT / "display"
DISPLAY_SCRIPTS = ("windows-panel.js", "time-motion.js", "windows-media.js")
DISPLAY_REVISION_FILES = ("index.html", "windows-panel.html", "windows-panel.js", "time-motion.js",
                          "windows-media.html", "windows-media.js")
PORT = 8477
SETTINGS_PORT = 8478
HOST = f"127.0.0.1:{PORT}"
PREFERENCES_FILE = Path(os.environ["LOCALAPPDATA"]) / "LX04-Windows" / "voice-settings.dpapi"
LAN_CONFIG = PREFERENCES_FILE.parent / "status-screen" / "lan.json"
CODEX_HOME = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
CODEX_SESSIONS = CODEX_HOME / "sessions"
POWERSHELL = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
media = WindowsMedia()
PROVIDERS = {
    "deepseek": ("https://api.deepseek.com/chat/completions", os.getenv("DEEPSEEK_MODEL", "deepseek-flash")),
    "doubao": ("https://ark.cn-beijing.volces.com/api/v3/chat/completions", os.getenv("ARK_MODEL", "")),
    "claude": ("https://api.anthropic.com/v1/messages", os.getenv("ANTHROPIC_MODEL", "")),
}
credentials = {
    "deepseek": (os.getenv("DEEPSEEK_API_KEY", ""), PROVIDERS["deepseek"][1]),
    "doubao": (os.getenv("ARK_API_KEY", ""), PROVIDERS["doubao"][1]),
    "claude": (os.getenv("ANTHROPIC_API_KEY", ""), PROVIDERS["claude"][1]),
}
voice_preferences = {"provider": "deepseek", "speak": True}
binding_status = {}
binding_history = []
BINDING_HISTORY_DAYS = 3
BINDING_HISTORY_SECONDS = BINDING_HISTORY_DAYS * 24 * 60 * 60
config_lock = threading.Lock()
microphone_lock = threading.Lock()
metrics = {}
cpu_hardware = {}
gpu_hardware = None
agent = {"tasks": [], "usage": None}
codex_account_usage = None
claude_usage = None
claude_tasks = []
deepseek_balance = {"state": "unconfigured"}
deepseek_checked_key = ""
deepseek_tokens = 0
deepseek_cost_units = 0
deepseek_unpriced_requests = 0
deepseek_tasks = []


def powershell(*args, timeout=15, data=None):
    return subprocess.run(
        [str(POWERSHELL), "-NoProfile", "-NonInteractive", *args],
        input=data, capture_output=True, timeout=timeout, check=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
    ).stdout


def protect_settings(mode, data):
    return powershell("-File", str(ROOT / "windows_credentials.ps1"), mode, data=data)


voice_history = VoiceHistory(PREFERENCES_FILE.with_name("voice-history.dpapi"), protect_settings)



def load_voice_settings():
    try:
        saved = json.loads(protect_settings("Unprotect", PREFERENCES_FILE.read_bytes()))
    except FileNotFoundError:
        return
    except (OSError, ValueError, subprocess.SubprocessError):
        print("LX04: could not read saved Windows voice settings.", file=sys.stderr)
        return
    for name, pair in saved.get("credentials", {}).items():
        if name in credentials and isinstance(pair, list) and len(pair) == 2 and all(isinstance(v, str) for v in pair):
            credentials[name] = tuple(pair)
    saved_preferences = saved.get("preferences", {})
    if saved_preferences.get("provider") in PROVIDERS and isinstance(saved_preferences.get("speak"), bool):
        voice_preferences.update(saved_preferences)
    for provider, record in saved.get("binding_status", {}).items():
        if provider not in PROVIDERS or not isinstance(record, dict):
            continue
        stamp = {key: record[key] for key in ("saved_at", "tested_at")
                 if type(record.get(key)) in (int, float) and math.isfinite(record[key])}
        if record.get("test") in ("verified", "failed"):
            stamp["test"] = record["test"]
        if record.get("error_code") in BINDING_ERRORS:
            stamp["error_code"] = record["error_code"]
        binding_status[provider] = stamp
    for event in saved.get("binding_history", []):
        if (isinstance(event, dict) and event.get("provider") in PROVIDERS and
                event.get("action") in ("saved", "verified", "failed") and
                type(event.get("at")) in (int, float) and math.isfinite(event["at"])):
            binding_history.append({key: event[key] for key in ("provider", "action", "at")})


BINDING_ERRORS = {
    "auth": "接口拒绝了请求。请检查 API Key 是否有效，以及账号或模型权限。",
    "model": "找不到模型或接入点。请核对模型 ID。",
    "quota": "服务商提示余额不足或请求过于频繁。请检查账号用量后再试。",
    "network": "未能连接到服务商。请检查网络后再试。",
    "service": "服务商未返回可用回复。请检查模型配置或稍后再试。",
}


class ModelError(RuntimeError):
    def __init__(self, code, status=None):
        self.code = code
        message = BINDING_ERRORS[code]
        super().__init__(f"HTTP {status}。{message}" if status else message)


def model_error_code(status):
    if status in (401, 403):
        return "auth"
    if status == 404:
        return "model"
    if status in (402, 429):
        return "quota"
    return "service"


def persist_bindings(updated, preferences, records, history):
    history = recent_bindings(history)
    saved = json.dumps({"credentials": updated, "preferences": preferences,
                        "binding_status": records, "binding_history": history}).encode("utf-8")
    encrypted = protect_settings("Protect", saved)
    PREFERENCES_FILE.parent.mkdir(parents=True, exist_ok=True)
    pending = PREFERENCES_FILE.with_suffix(".next")
    pending.write_bytes(encrypted)
    pending.replace(PREFERENCES_FILE)
    credentials.update(updated)
    voice_preferences.update(preferences)
    binding_status.update(records)
    binding_history[:] = history


def recent_bindings(history):
    cutoff = time.time() - BINDING_HISTORY_SECONDS
    return [event for event in history if event["at"] >= cutoff]


def prune_binding_history():
    with config_lock:
        recent = recent_bindings(binding_history)
        if len(recent) < len(binding_history):
            try:
                persist_bindings(dict(credentials), dict(voice_preferences), dict(binding_status), recent)
            except (OSError, subprocess.SubprocessError):
                print("LX04: could not prune expired binding history.", file=sys.stderr)


def binding_snapshot():
    with config_lock:
        providers = {}
        for name, (key, model) in credentials.items():
            providers[name] = {"ready": bool(key and model), "has_key": bool(key), "model": model,
                               **binding_status.get(name, {})}
        balance = current_deepseek_balance()
        if balance.get("state") in ("ready", "unavailable"):
            providers["deepseek"]["balance_check"] = {
                field: balance.get(field) for field in ("state", "checked_at", "error_code")
            }
        codex = agent
        return {"preferences": dict(voice_preferences), "providers": providers,
                "codex": {"usage_source": codex.get("usage_source"), "session_provider": codex.get("session_provider"),
                          "has_data": bool(codex["usage"] or codex["tasks"])},
                "history": recent_bindings(binding_history), "history_days": BINDING_HISTORY_DAYS}


def add_binding_event(name, action, at):
    return [{"provider": name, "action": action, "at": at}, *binding_history]


def apply_voice_settings(name, key, model, speak):
    with config_lock:
        old_key, old_model = credentials[name]
        pair = (key or old_key, model or old_model or PROVIDERS[name][1])
        updated = {**credentials, name: pair}
        preferences = {"provider": name, "speak": speak}
        records, history = dict(binding_status), list(binding_history)
        if pair[0] and (pair != (old_key, old_model) or "saved_at" not in records.get(name, {})):
            at = time.time()
            records[name] = {"saved_at": at}
            history = add_binding_event(name, "saved", at)
        persist_bindings(updated, preferences, records, history)


def record_binding_test(name, pair, error_code):
    with config_lock:
        if credentials[name] != pair:
            return False
        action = "failed" if error_code else "verified"
        at = time.time()
        record = {**binding_status.get(name, {}), "tested_at": at, "test": action}
        if error_code:
            record["error_code"] = error_code
        else:
            record.pop("error_code", None)
        persist_bindings(dict(credentials), dict(voice_preferences), {**binding_status, name: record},
                         add_binding_event(name, action, at))
        return True


def sample_ai_usage():
    global claude_usage, claude_tasks, deepseek_balance, deepseek_checked_key
    last_key, next_balance_poll, next_prune = "", 0, 0
    while True:
        if time.monotonic() >= next_prune:
            prune_binding_history()
            next_prune = time.monotonic() + 60
        claude_usage = claude.read_hud_snapshot() or claude.read_hud_usage()
        try:
            now = time.time()
            claude_tasks = [
                {"project": name, "state": row["state"], "total_ms": row["total_ms"],
                 "age_seconds": max(0, int(now - row["updated_at"]))}
                for name, row in claude.read_tasks().items()
            ]
        except (OSError, ValueError, TypeError, AttributeError):
            claude_tasks = []
        key, _ = credentials["deepseek"]
        if key and (key != last_key or time.monotonic() >= next_balance_poll):
            request = Request("https://api.deepseek.com/user/balance", headers={"Authorization": "Bearer " + key})
            try:
                with urlopen(request, timeout=9) as response:
                    balances = json.load(response)["balance_infos"]
                shown = []
                for balance in balances:
                    currency, amount = balance.get("currency"), balance.get("total_balance")
                    if currency in ("CNY", "USD") and isinstance(amount, str) and numeric_field(amount) is not None:
                        shown.append({"currency": currency, "amount": amount})
                result = {"state": "ready", "accounts": shown} if shown else {"state": "unavailable", "error_code": "service"}
            except HTTPError as exc:
                result = {"state": "unavailable", "error_code": model_error_code(exc.code)}
            except OSError:
                result = {"state": "unavailable", "error_code": "network"}
            except (ValueError, KeyError, TypeError, AttributeError):
                result = {"state": "unavailable", "error_code": "service"}
            with config_lock:
                if credentials["deepseek"][0] == key:
                    deepseek_checked_key = key
                    deepseek_balance = {**result, "checked_at": time.time()}
            next_balance_poll = time.monotonic() + 90
        last_key = key
        time.sleep(4)


def read_package_snapshot(path=CPU_TEMPERATURE_SNAPSHOT):
    try:
        snapshot = json.loads(path.read_text(encoding="utf-8"))
        age = time.time() - snapshot["sampled_at"]
        package = snapshot["package_c"]
        backend = snapshot["backend"]
        if (0 <= age <= 15 and type(package) in (int, float) and
                -50 <= package <= 150 and backend in ("dll", "wmi")):
            source = "LibreHardwareMonitor DLL" if backend == "dll" else "硬件监控 WMI"
            return {"temp_c": package, "temp_source": f"{source} · CPU Package"}
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {}


def sample_cpu_hardware():
    global cpu_hardware
    next_watch_request = 0
    while True:
        try:
            output = powershell("-File", str(ROOT / "windows_sensors.ps1"), timeout=10)
            readings = json.loads(output)
        except (subprocess.SubprocessError, ValueError, OSError):
            readings = {}
        package = read_package_snapshot()
        cpu_hardware = {**readings, **package}
        if not package and time.monotonic() >= next_watch_request:
            next_watch_request = time.monotonic() + 30
            start_scheduled_watch()
        time.sleep(3)


def numeric_field(text):
    try:
        number = float(text)
        return number if math.isfinite(number) else None
    except ValueError:
        return None


def sample_gpu_hardware():
    global gpu_hardware
    nvidia_smi = Path(os.environ["SystemRoot"]) / "System32/nvidia-smi.exe"
    if not nvidia_smi.is_file():
        nvidia_smi = shutil.which("nvidia-smi.exe")
    if not nvidia_smi:
        return
    fields = "name,utilization.gpu,temperature.gpu,power.draw,clocks.current.graphics,memory.used,memory.total"
    while True:
        try:
            output = subprocess.run(
                [str(nvidia_smi), "-i", "0", f"--query-gpu={fields}", "--format=csv,noheader,nounits"],
                check=True, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=5,
                creationflags=subprocess.CREATE_NO_WINDOW,
            ).stdout
            name, *readings = next(csv.reader(output.splitlines(), skipinitialspace=True))
            keys = ("percent", "temp_c", "power_w", "clock_mhz", "vram_used_mib", "vram_total_mib")
            gpu_hardware = {"name": name.strip(), **dict(zip(keys, map(numeric_field, readings), strict=True))}
        except (subprocess.SubprocessError, OSError, ValueError, StopIteration):
            gpu_hardware = None
        time.sleep(2)


def sample_windows():
    global metrics
    history = {key: deque(maxlen=120) for key in ("cpu", "gpu", "mem", "rx", "tx")}
    previous_net = psutil.net_io_counters()
    previous_at = time.monotonic()
    model = os.getenv("COMPUTERNAME", "Windows")
    boot_time = psutil.boot_time()
    logical_cpus = psutil.cpu_count() or 1
    psutil.cpu_percent()
    time.sleep(1)
    while True:
        sensors = cpu_hardware
        now = time.monotonic()
        net = psutil.net_io_counters()
        elapsed = max(0.1, now - previous_at)
        net_rates = {
            "rx": round(max(0, net.bytes_recv - previous_net.bytes_recv) / elapsed),
            "tx": round(max(0, net.bytes_sent - previous_net.bytes_sent) / elapsed),
        } if net and previous_net else {"rx": 0, "tx": 0}
        previous_at, previous_net = now, net
        net_rates = sensors.get("network", net_rates)
        cpu_fallback = psutil.cpu_percent()
        cpu = sensors.get("cpu_percent", cpu_fallback)
        memory = psutil.virtual_memory()
        available = sensors.get("memory_available", memory.available)
        memory_used = memory.total - min(memory.total, available)
        memory_percent = round(100 * memory_used / memory.total, 1)
        disk = psutil.disk_usage(Path(os.environ["SystemRoot"]).anchor)
        processes = []
        for process in psutil.process_iter(["name", "pid"]):
            if process.pid == 0:
                continue
            try:
                percent = round(min(100, process.cpu_percent() / logical_cpus), 1)
                if percent and process.info["name"]:
                    processes.append({"name": process.info["name"], "cpu": percent})
            except (psutil.AccessDenied, psutil.NoSuchProcess):
                continue
        gpu = gpu_hardware
        if sensors.get("gpu"):
            gpu = {**(gpu or {}), **sensors["gpu"]}
        for key, value in {"cpu": cpu, "gpu": gpu.get("percent") if gpu else None,
                           "mem": memory_percent, "rx": net_rates["rx"], "tx": net_rates["tx"]}.items():
            history[key].append(value)
        metrics = {
            "model": model, "cpu": cpu, "cpu_hardware": sensors, "gpu": gpu,
            "boot_at": boot_time, "uptime": max(0, int(time.time() - boot_time)),
            "disk": {"total": disk.total, "used": disk.used, "percent": disk.percent,
                     **sensors.get("disk_activity", {})},
            "disks": sensors.get("disks", []),
            "mem": {"total": memory.total, "used": memory_used, "percent": memory_percent},
            "net": net_rates, "history": {key: list(values) for key, values in history.items()},
            "top": sorted(processes, key=lambda row: row["cpu"], reverse=True)[:4],
        }
        time.sleep(2)


def codex_windows(limits, used_key, reset_key, duration_key):
    windows = {}
    for key in ("primary", "secondary"):
        window = limits.get(key) or {}
        used = window.get(used_key)
        if type(used) in (float, int) and 0 <= used <= 100:
            windows[key] = {"remaining": round(100 - used), "resets_at": window.get(reset_key),
                            "window_minutes": window.get(duration_key)}
    return windows


def read_codex_account_usage(executable):
    with subprocess.Popen(
        [executable, "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace",
        creationflags=subprocess.CREATE_NO_WINDOW,
    ) as process:
        replies = queue.Queue()

        def read_replies():
            for line in process.stdout:
                try:
                    message = json.loads(line)
                except ValueError:
                    continue
                if isinstance(message, dict) and message.get("id") in (1, 2):
                    replies.put(message)
            replies.put(None)

        def send(message):
            process.stdin.write(json.dumps(message) + "\n")
            process.stdin.flush()

        def receive(request_id):
            deadline = time.monotonic() + 10
            while True:
                reply = replies.get(timeout=max(0, deadline - time.monotonic()))
                if reply is None:
                    raise ValueError("Codex app-server closed its output.")
                if reply.get("id") == request_id:
                    return reply["result"]

        threading.Thread(target=read_replies, daemon=True).start()
        try:
            send({"id": 1, "method": "initialize", "params": {
                "clientInfo": {"name": "lx04", "title": "LX04", "version": "1"}}})
            receive(1)
            send({"method": "initialized"})
            send({"id": 2, "method": "account/rateLimits/read"})
            result = receive(2)
            limits = (result.get("rateLimitsByLimitId") or {}).get("codex") or result.get("rateLimits")
            if not isinstance(limits, dict) or limits.get("limitId") not in (None, "codex"):
                return {}
            return codex_windows(limits, "usedPercent", "resetsAt", "windowDurationMins")
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()


def find_codex_executable():
    executable = shutil.which("codex.exe")
    if executable:
        return executable
    # Background launches may not inherit the desktop app's PATH.
    command = (
        "[Console]::OutputEncoding = [Text.UTF8Encoding]::new(); "
        "Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | "
        "Select-Object -ExpandProperty InstallLocation"
    )
    try:
        locations = powershell("-Command", command, timeout=5).decode("utf-8").splitlines()
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    for location in locations:
        if location.strip():
            candidate = Path(location.strip()) / "app" / "resources" / "codex.exe"
            if candidate.is_file():
                return str(candidate)
    return None


def sample_codex_account():
    global codex_account_usage
    executable = None
    while True:
        if not executable or not Path(executable).is_file():
            executable = find_codex_executable()
        if executable:
            try:
                windows = read_codex_account_usage(executable)
                if windows:
                    codex_account_usage = (time.time(), windows)
            except (OSError, ValueError, KeyError, TypeError, AttributeError, queue.Empty):
                pass
        time.sleep(30)


def fresh_codex_usage(snapshot, now, max_age):
    if not snapshot:
        return None
    updated, windows = snapshot
    if not 0 <= now - updated <= max_age:
        return None
    return {key: window for key, window in windows.items()
            if window["resets_at"] is None or window["resets_at"] > now} or None


def codex_session(path, modified, now):
    with path.open("rb") as file:
        metadata = json.loads(file.readline()).get("payload", {})
        file.seek(max(0, file.seek(0, 2) - 2_000_000))
        if file.tell():
            file.readline()
        state, duration, started, usage = "Ready", None, None, None
        for raw in file:
            try:
                event = json.loads(raw)
            except (UnicodeError, ValueError):
                continue
            if event.get("type") != "event_msg":
                continue
            payload = event.get("payload", {})
            kind = payload.get("type")
            if kind == "task_started":
                state, started = "Working", payload.get("started_at")
            elif kind == "task_complete":
                state, duration = "Done", payload.get("duration_ms")
            elif kind == "turn_aborted":
                state, duration = "Stopped", payload.get("duration_ms")
            elif kind == "token_count":
                limits = payload.get("rate_limits") or {}
                if limits.get("limit_id") in (None, "codex"):
                    windows = codex_windows(limits, "used_percent", "resets_at", "window_minutes")
                    if windows:
                        try:
                            updated = datetime.fromisoformat(event["timestamp"].replace("Z", "+00:00")).timestamp()
                        except (AttributeError, KeyError, ValueError):
                            continue
                        if usage is None or updated >= usage[0]:
                            usage = (updated, windows)
    age = max(0, int(now - modified))
    if state == "Working" and age > 900:
        state = "Stopped"
    project = Path(metadata.get("cwd") or "").name or "Codex"
    return {"project": project, "state": state, "duration_ms": duration, "started_at": started,
            "provider": metadata.get("model_provider")}, usage


def codex_task(row, modified, now):
    age = max(0, int(now - modified))
    task = {**row, "age_seconds": age}
    started = task.pop("started_at")
    task.pop("provider")
    if task["state"] == "Working" and age > 900:
        task["state"] = "Stopped"
    if task["state"] == "Working" and isinstance(started, (int, float)):
        task["total_ms"] = max(0, int((now - started) * 1000))
    else:
        task["total_ms"] = task["duration_ms"]
    return task


def desktop_codex_tasks(cache, now):
    databases = [path for path in CODEX_HOME.glob("state_*.sqlite")
                 if path.stem.removeprefix("state_").isdigit()]
    if not databases:
        return []
    database = max(databases, key=lambda path: int(path.stem.removeprefix("state_")))
    try:
        with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.2)) as db:
            rows = db.execute("""
                SELECT id, name, cwd, rollout_path, project_id,
                       COALESCE(updated_at_ms, updated_at * 1000)
                FROM threads
                WHERE archived = 0 AND attached_thread_parent_id IS NULL
                  AND COALESCE(thread_source, 'user') = 'user'
                  AND source NOT LIKE '%subagent%'
                  AND LOWER(COALESCE(model_provider, '')) <> 'deepseek'
                ORDER BY COALESCE(recency_at_ms, updated_at_ms, updated_at * 1000) DESC, id DESC
                LIMIT 6
            """).fetchall()
    except (OSError, sqlite3.Error):
        return []
    try:
        state = json.loads((CODEX_HOME / ".codex-global-state.json").read_text(encoding="utf-8"))
        projects = state.get("local-projects") or {}
        assignments = state.get("thread-project-assignments") or {}
    except (OSError, ValueError, AttributeError):
        projects, assignments = {}, {}
    project_roots = {
        os.path.normcase(os.path.normpath(root)): project["name"]
        for project in projects.values() if isinstance(project.get("name"), str)
        for root in project.get("rootPaths", []) if isinstance(root, str)
    }
    tasks = []
    for thread_id, name, cwd, rollout_path, project_id, updated_ms in rows:
        project = projects.get((assignments.get(thread_id) or {}).get("projectId") or project_id, {})
        normalized = os.path.normcase(os.path.normpath(cwd or ""))
        project_name = project.get("name") or project_roots.get(normalized) or Path(cwd or "").name or "Codex"
        task = {"state": "Ready", "total_ms": None, "age_seconds": max(0, int(now - updated_ms / 1000))}
        if rollout_path:
            path = Path(rollout_path)
            try:
                modified = path.stat().st_mtime
                if cache.get(path, (None,))[0] != modified:
                    cache[path] = (modified, *codex_session(path, modified, now))
                task = codex_task(cache[path][1], modified, now)
            except (OSError, ValueError, TypeError):
                pass
        tasks.append({**task, "id": thread_id, "title": name or "未命名聊天", "project": project_name})
    return tasks


def sample_codex():
    global agent, deepseek_tasks
    cache = {}
    while True:
        now = time.time()
        files = []
        for path in CODEX_SESSIONS.rglob("*.jsonl"):
            try:
                files.append((path.stat().st_mtime, path))
            except OSError:
                continue
        newest = sorted(files, key=lambda pair: pair[0], reverse=True)[:18]
        tasks, local_deepseek, usage, seen = [], [], None, set()
        session_provider = None
        for modified, path in newest:
            try:
                if cache.get(path, (None,))[0] != modified:
                    cache[path] = (modified, *codex_session(path, modified, now))
                _, row, quota = cache[path]
            except (ValueError, OSError, TypeError):
                continue
            provider = row["provider"]
            is_deepseek = isinstance(provider, str) and provider.casefold() == "deepseek"
            if not is_deepseek and not tasks and isinstance(provider, str):
                session_provider = provider[:80]
            if not is_deepseek and quota and (usage is None or quota[0] > usage[0]):
                usage = quota
            group_key = (True, row["project"]) if is_deepseek else (False, path)
            if group_key not in seen:
                seen.add(group_key)
                (local_deepseek if is_deepseek else tasks).append(codex_task(row, modified, now))
        cache = {path: cache[path] for _, path in newest if path in cache}
        tasks = desktop_codex_tasks(cache, now) or tasks
        account_windows = fresh_codex_usage(codex_account_usage, now, 120)
        windows = account_windows or fresh_codex_usage(usage, now, 300)
        usage_source = "account" if account_windows else "session" if windows else None
        agent = {"name": "Codex", "tasks": tasks[:6], "usage": windows, "usage_source": usage_source,
                 "session_provider": session_provider, **(tasks[0] if tasks else {"state": "Ready"})}
        deepseek_tasks = local_deepseek[:3]
        time.sleep(3)


DEEPSEEK_FLASH_NAMES = {"deepseek-flash", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp"}
DEEPSEEK_USAGE_FIELDS = ("prompt_tokens", "completion_tokens", "prompt_cache_hit_tokens",
                         "prompt_cache_miss_tokens", "total_tokens")
BEIJING = timezone(timedelta(hours=8))


def deepseek_usage(result, model, requested_at):
    usage = result.get("usage")
    counts = {}
    if isinstance(usage, dict):
        counts = {name: usage[name] for name in DEEPSEEK_USAGE_FIELDS
                  if type(usage.get(name)) is int and usage[name] >= 0}
    if "total_tokens" not in counts and all(key in counts for key in DEEPSEEK_USAGE_FIELDS[:2]):
        counts["total_tokens"] = counts["prompt_tokens"] + counts["completion_tokens"]

    # Prices in cents per million tokens, in cache-hit / cache-miss / output order.
    # https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
    billed_model = result.get("model") or model
    if billed_model in DEEPSEEK_FLASH_NAMES:
        rates = (4, 200, 800)
    elif billed_model == "deepseek-v4-pro":
        rates = (30, 900, 2700)
    else:
        return counts, None
    hit = counts.get("prompt_cache_hit_tokens")
    miss = counts.get("prompt_cache_miss_tokens")
    output = counts.get("completion_tokens")
    if hit is None or miss is None or output is None:
        return counts, None
    if "prompt_tokens" in counts and hit + miss != counts["prompt_tokens"]:
        return counts, None
    local = datetime.fromtimestamp(requested_at, BEIJING)
    peak = local.weekday() < 5 and (9 <= local.hour < 12 or 14 <= local.hour < 18)
    cost_units = sum(count * rate for count, rate in zip((hit, miss, output), rates, strict=True))
    return counts, cost_units if peak else cost_units // 2


def current_deepseek_balance():
    key = credentials["deepseek"][0]
    if not key:
        return {"state": "unconfigured"}
    if key != deepseek_checked_key:
        return {"state": "pending"}
    return deepseek_balance


def deepseek_status():
    with config_lock:
        summary = {**current_deepseek_balance(), "local_tokens": deepseek_tokens,
                   "local_cost_cny": deepseek_cost_units / 100_000_000,
                   "unpriced_requests": deepseek_unpriced_requests, "tasks": deepseek_tasks}
    return {**summary, "last_exchange": voice_history.latest("deepseek")}


def model_usage():
    return {"claude": claude_usage, "claude_tasks": claude_tasks, "deepseek": deepseek_status(),
            "opencode": windows_opencode.snapshot}


def page_availability(codex, usage):
    deepseek = usage["deepseek"]
    return {"codex": bool(codex["usage"] or codex["tasks"]),
            "opencode": bool(usage["opencode"]["tasks"]),
            "claude": bool(usage["claude"] or usage["claude_tasks"]),
            "deepseek": bool(deepseek.get("accounts") or deepseek["tasks"] or deepseek["last_exchange"]),
            "sys": bool(metrics), "media": bool(media.sessions())}


def ask_model(provider, messages, pair=None, usage_out=None):
    global deepseek_tokens, deepseek_cost_units, deepseek_unpriced_requests
    key, model = pair if pair is not None else credentials[provider]
    if not key or not model:
        raise ValueError("请先填写此模型的 API Key 和模型 ID。")
    legacy_deepseek_model = model if provider == "deepseek" and model in ("deepseek-chat", "deepseek-reasoner") else None
    if legacy_deepseek_model:
        model = "deepseek-flash"
    endpoint, _ = PROVIDERS[provider]
    system = "你是桌面语音助手。用用户的语言回答，优先用适合朗读的简洁自然表达。"
    payload = {"model": model, "max_tokens": 600, "messages": messages}
    if legacy_deepseek_model:
        payload["thinking"] = {"type": "disabled" if legacy_deepseek_model == "deepseek-chat" else "enabled"}
    headers = {"Content-Type": "application/json"}
    if provider == "claude":
        payload["system"] = system
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
    else:
        payload["messages"] = [{"role": "system", "content": system}] + messages
        headers["Authorization"] = "Bearer " + key
    request = Request(endpoint, json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                      headers)
    requested_at = time.time()
    if usage_out is not None:
        display_settings.model_requested(provider)
    try:
        with urlopen(request, timeout=35) as response:
            result = json.load(response)
        if provider == "deepseek":
            counts, cost_units = deepseek_usage(result, model, requested_at)
            with config_lock:
                deepseek_tokens += counts.get("total_tokens", 0)
                if cost_units is None:
                    deepseek_unpriced_requests += 1
                else:
                    deepseek_cost_units += cost_units
            if usage_out is not None:
                usage_out.update(counts)
        if provider == "claude":
            reply = "\n".join(item["text"] for item in result["content"] if item.get("type") == "text")
        else:
            reply = result["choices"][0]["message"]["content"]
    except HTTPError as exc:
        raise ModelError(model_error_code(exc.code), exc.code) from None
    except OSError:
        raise ModelError("network") from None
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        raise ModelError("service") from None
    if not isinstance(reply, str) or not reply.strip():
        raise ModelError("service")
    return reply.strip()


def read_lan_config():
    try:
        config = json.loads(LAN_CONFIG.read_text(encoding="utf-8"))
        addresses = [ipaddress.IPv4Address(config[name]) for name in ("host", "peer")]
        token = config["token"]
        if (not all(address.is_private and not address.is_loopback and not address.is_unspecified
                    for address in addresses) or not isinstance(token, str)
                or len(token) != 64 or any(char not in "0123456789abcdef" for char in token)):
            raise ValueError("Invalid LAN pairing settings")
        return str(addresses[0]), str(addresses[1]), token
    except FileNotFoundError:
        return None
    except (OSError, ValueError, KeyError, TypeError):
        print("LX04: LAN pairing settings could not be loaded.", file=sys.stderr)
        return None


class StatusServer(ThreadingHTTPServer):
    request_queue_size = 32
    lan_pairing = None


DEVICE_ONLINE_SECONDS = 18
device_connection_lock = threading.Lock()
device_last_seen = None
device_last_data_at = None
device_transport = None
device_display_revision = None


def record_device_connection(transport, *, data=False, revision=None):
    """Record the paired display's activity and the revision it actually loaded."""
    global device_last_seen, device_last_data_at, device_transport, device_display_revision
    if not transport:
        return
    with device_connection_lock:
        device_last_seen = time.monotonic()
        device_transport = transport
        if data:
            device_last_data_at = time.time()
            device_display_revision = revision if revision and re.fullmatch(r"[0-9a-f.\-]{1,240}", revision) else None


def device_connection_snapshot():
    with device_connection_lock:
        online = (device_last_seen is not None
                  and time.monotonic() - device_last_seen <= DEVICE_ONLINE_SECONDS)
        return {"online": online, "transport": device_transport if online else None,
                "last_data_at": device_last_data_at,
                "display_revision": device_display_revision if online else None}


def display_revision():
    try:
        stamps = [(DISPLAY_DIR / name).stat() for name in DISPLAY_REVISION_FILES]
    except OSError:
        return ""
    return "-".join(f"{stamp.st_mtime_ns:x}.{stamp.st_size:x}" for stamp in stamps)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "display"), **kwargs)

    def send_json(self, data, status=200):
        self.send_data(json.dumps(data, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", status)

    def send_data(self, data, mime, status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def list_directory(self, path):
        self.send_error(404)

    def local_host(self):
        port = self.server.server_port
        return (self.server.server_address[0] == "127.0.0.1"
                and self.client_address[0] == "127.0.0.1"
                and self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}"))

    def paired_lan_device(self):
        pairing = self.server.lan_pairing
        if not pairing:
            return False
        host, peer, token = pairing
        if self.client_address[0] != peer or self.headers.get("Host") != f"{host}:{PORT}":
            return False
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get("lx04_pair")
            return bool(cookie and hmac.compare_digest(cookie.value.encode("utf-8"), token.encode("ascii")))
        except CookieError:
            return False

    def display_access(self):
        return self.local_host() or self.paired_lan_device()

    def settings_port(self):
        return self.server.server_port == SETTINGS_PORT

    def lx04_transport(self, *, probe=False):
        if self.paired_lan_device():
            return "lan"
        agent = self.headers.get("User-Agent", "")
        if ("Android 8.1" in agent and self.local_host()
                and (agent.startswith("Dalvik/") if probe else "; wv)" in agent)):
            return "usb"
        return None

    def do_GET(self):
        if not self.display_access():
            return self.send_error(403)
        route = urlsplit(self.path).path
        if self.settings_port():
            if route in ("/", "/setting"):
                return self.send_data((ROOT / "windows-settings.html").read_bytes(), "text/html; charset=utf-8")
            if route in ("/windows-display-settings.js", "/windows-voice-settings.js"):
                return self.send_data((ROOT / route[1:]).read_bytes(), "text/javascript; charset=utf-8")
            if route == "/time-motion.js":
                return self.send_data((DISPLAY_DIR / "time-motion.js").read_bytes(), "text/javascript; charset=utf-8")
            if route == "/api/display":
                return self.send_json(display_settings.snapshot(page_availability(agent, model_usage())))
            if route == "/api/device/connection":
                return self.send_json(device_connection_snapshot())
            if route == "/api/voice":
                return self.send_json(binding_snapshot())
            if route == "/api/voice/history":
                return self.send_json(voice_history.snapshot())
            if route == "/favicon.ico":
                return self.send_data(b"", "image/x-icon", 204)
            return self.send_error(404)
        if route == "/api/status":
            voice_provider = voice_preferences["provider"]
            codex, usage = agent, model_usage()
            self.send_json({
                "active": "codex", "agents": {"codex": codex},
                "system": metrics, "speaking": None,
                "media": media.sessions(),
                "model_usage": usage,
                "display_revision": display_revision(),
                "voice": {"ready": all(credentials[voice_provider]), "provider": voice_provider,
                          "speak": voice_preferences["speak"]},
                "display": display_settings.snapshot(page_availability(codex, usage)),
                "settings": {"pages": [{"id": "codex", "enabled": True}, {"id": "sys", "enabled": True}],
                             "idle_photo": False, "follow_working": False, "follow_urgent": False},
            })
            record_device_connection(self.lx04_transport(), data=True,
                                     revision=self.headers.get("X-LX04-Display-Revision"))
            return
        if route == "/api/media/cover":
            params = parse_qs(urlsplit(self.path).query)
            cover = media.request("cover", id=params.get("id", [None])[0],
                                  revision=params.get("revision", [None])[0]).get("cover")
            if not cover:
                return self.send_error(404)
            return self.send_data(base64.b64decode(cover["data"]), cover["type"])
        if route == "/api/media/apple-icon":
            icon = media.request("apple-icon").get("icon")
            if not icon:
                return self.send_error(404)
            return self.send_data(base64.b64decode(icon), "image/png")
        if route == "/api/media/lyrics":
            params = parse_qs(urlsplit(self.path).query)
            return self.send_json(media.lyrics(id=params.get("id", [None])[0],
                                              revision=params.get("revision", [None])[0],
                                              source=params.get("source", [""])[0],
                                              list_sources=params.get("list", [""])[0] == "1"))
        if route == "/api/photos":
            return self.send_json([])
        if route == "/api/voice":
            return self.send_json({"settings_port": SETTINGS_PORT})
        if route in ("/", "/index.html"):
            revision = display_revision()
            html = (DISPLAY_DIR / "index.html").read_text(encoding="utf-8")
            panel = (DISPLAY_DIR / "windows-panel.html").read_text(encoding="utf-8")
            player = (DISPLAY_DIR / "windows-media.html").read_text(encoding="utf-8")
            html = html.replace("<title>Codex</title>", "<title>LX04 Windows 状态屏</title>")
            html = html.replace("</head>", f'<meta name="lx04-display-revision" content="{revision}">\n</head>', 1)
            html = html.replace('id="sysModel">Mac', 'id="sysModel">Windows')
            html = html.replace('>Top processes<', '>CPU 占用最高的进程<')
            html = html.replace("<!-- windows-media -->", player, 1)
            html = html.replace("</body>", '<script src="/windows-media.js"></script>\n' + panel + "\n</body>")
            for script in DISPLAY_SCRIPTS:
                html = html.replace(f'src="/{script}"', f'src="/{script}?v={revision}"')
            return self.send_data(html.encode("utf-8"), "text/html; charset=utf-8")
        if route[1:] in DISPLAY_SCRIPTS:
            return self.send_data((DISPLAY_DIR / route[1:]).read_bytes(), "text/javascript; charset=utf-8")
        if route == "/favicon.ico" or route.startswith("/icons/"):
            return self.send_data(b"", "image/x-icon", 204)
        return super().do_GET()

    def do_HEAD(self):
        if not self.display_access():
            return self.send_error(403)
        if not self.settings_port() and urlsplit(self.path).path == "/index.html":
            file = self.send_head()
            if file is not None:
                file.close()
                record_device_connection(self.lx04_transport(probe=True))
            return
        return super().do_HEAD()

    def do_POST(self):
        device_route = urlsplit(self.path).path
        if device_route == "/api/device/model-request":
            if not self.authorized_device_post():
                return self.send_error(403)
            # The paired LX04 currently sends direct model calls only to DeepSeek.
            display_settings.model_requested("deepseek")
            return self.send_data(b"", "text/plain", 204)
        if device_route == "/api/device/voice-history":
            return self.receive_device_voice_history()
        if device_route in ("/api/media/action", "/api/device/media"):
            return self.receive_media_action(voice=device_route == "/api/device/media")
        origin = self.headers.get("Origin")
        if (not self.local_host() or self.headers.get("X-LX04-Action") != "1"
                or (origin and origin != f"http://{self.headers.get('Host')}")):
            return self.send_error(403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 140_000:
                raise ValueError("请求长度无效。")
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError("请求格式无效。")
            route = urlsplit(self.path).path
            if route in ("/api/display", "/api/display/focus"):
                if not self.settings_port():
                    return self.send_json({"error": "请打开 Windows 设置页。"}, 403)
                try:
                    availability = page_availability(agent, model_usage())
                    settings = (display_settings.save(body, availability) if route == "/api/display"
                                else display_settings.focus(body.get("page"), availability))
                    return self.send_json(settings)
                except OSError:
                    return self.send_json({"error": "显示设置写入失败，请检查本地目录权限。"}, 503)
            return self.voice_request(route, body)
        except (ValueError, TypeError) as exc:
            return self.send_json({"error": str(exc) if type(exc) is ValueError else "请求格式无效。"}, 400)
        except RuntimeError as exc:
            return self.send_json({"error": str(exc)}, 502)
        except (OSError, subprocess.SubprocessError):
            return self.send_json({"error": "Windows 语音服务暂不可用，请检查默认麦克风、中文语音包或系统权限。"}, 503)

    def authorized_device_post(self):
        return (self.paired_lan_device() and self.headers.get("X-LX04-Action") == "1"
                and not self.headers.get("Origin"))

    def receive_media_action(self, *, voice):
        """Accept targeted controls and route device voice to Apple Music."""
        origin = self.headers.get("Origin")
        trusted = self.authorized_device_post() if voice else (
            self.display_access() and self.headers.get("X-LX04-Action") == "1"
            and (not origin or origin == f"http://{self.headers.get('Host')}"))
        if not trusted or self.settings_port():
            return self.send_error(403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                return self.send_error(400)
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict) or not isinstance(body.get("action"), str):
                return self.send_error(400)
            action = body["action"]
        except (OSError, ValueError):
            return self.send_error(400)
        if voice:
            if action == "search":
                query = body.get("query")
                if not isinstance(query, str) or not 1 <= len(query.strip()) <= 80:
                    return self.send_error(400)
                result = {"ok": media.play_song(query.strip())}
            elif action in MEDIA_ACTIONS or action == "identify":
                result = media.request(action, apple=True, timeout=1)
            else:
                return self.send_error(400)
        else:
            target = {key: body.get(key) for key in ("id", "revision")}
            if not all(isinstance(value, str) for value in target.values()):
                return self.send_error(400)
            if action == "seek":
                position = body.get("position")
                if type(position) not in (int, float) or not 0 <= position <= 86400:
                    return self.send_error(400)
                target["position"] = position
            elif action not in MEDIA_ACTIONS:
                return self.send_error(400)
            result = media.request(action, **target)
        if not result.get("ok"):
            return self.send_json({"ok": False}, 409)
        if voice and action in ("play", "search", "next", "previous"):
            try:
                display_settings.focus("media", {"media": True})
            except ValueError:
                pass  # The user disabled the media page.
        title = result.get("session", {}).get("title") if voice and action == "identify" else None
        return self.send_json({"ok": True, "title": title})

    def receive_device_voice_history(self):
        if not self.authorized_device_post():
            return self.send_error(403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 800_000:
                return self.send_error(413)
            rows = json.loads(self.rfile.read(length))
        except (OSError, ValueError):
            return self.send_error(400)
        if not isinstance(rows, list) or len(rows) > voice_history.limit or not all(
            VoiceHistory._valid_entry(row) and row["id"].startswith("lx04-") and row["provider"] == "deepseek"
            and len(row["id"]) <= 60 and len(row["question"]) <= 3000 and len(row["reply"]) <= 6000
            for row in rows
        ):
            return self.send_error(400)
        saved = voice_history.merge(rows)
        return self.send_json({"saved": saved}, 200 if saved else 503)

    def voice_request(self, route, body):
        if route in ("/api/voice/config", "/api/voice/test") and not self.settings_port():
            return self.send_json({"error": "请在 Windows 设置页配置模型。"}, 403)
        if route == "/api/voice/listen":
            if not microphone_lock.acquire(blocking=False):
                return self.send_json({"error": "麦克风正在使用，请稍后再试。"}, 409)
            try:
                result = powershell("-File", str(ROOT / "windows_speech.ps1"), "Listen", timeout=19)
            finally:
                microphone_lock.release()
            return self.send_json(json.loads(result))
        if route == "/api/voice/speak":
            answer = body.get("text")
            if not isinstance(answer, str) or not 0 < len(answer) <= 3000:
                raise ValueError("朗读文本长度无效。")
            wav = powershell("-File", str(ROOT / "windows_speech.ps1"), "Speak",
                             timeout=25, data=answer.encode("utf-8"))
            return self.send_data(wav, "audio/wav")
        provider = body.get("provider") if self.settings_port() else voice_preferences["provider"]
        if provider not in PROVIDERS:
            raise ValueError("请选择 DeepSeek、Claude 或豆包。")
        if route == "/api/voice/config":
            key, model, speak = body.get("key"), body.get("model"), body.get("speak")
            if not isinstance(key, str) or len(key) > 512 or any(ord(c) < 33 or ord(c) > 126 for c in key.strip()):
                raise ValueError("请填写有效的 API Key。")
            if not isinstance(model, str) or len(model) > 160 or not isinstance(speak, bool):
                raise ValueError("模型 ID 无效。")
            try:
                apply_voice_settings(provider, key.strip(), model.strip(), speak)
            except (OSError, subprocess.SubprocessError):
                return self.send_json({"error": "凭据未保存。请检查本机账户和配置目录权限。"}, 503)
            return self.send_json(binding_snapshot())
        if route == "/api/voice/test":
            pair = credentials[provider]
            if not all(pair):
                raise ValueError("请先保存 API Key 和模型 ID。")
            error = None
            reply = None
            try:
                reply = ask_model(provider, [{"role": "user", "content": "请用一句中文确认语音助手已连接。"}], pair)
            except ModelError as exc:
                error = exc
            try:
                recorded = record_binding_test(provider, pair, error.code if error else None)
            except (OSError, subprocess.SubprocessError):
                return self.send_json({"error": "测试结果未能写入记录，请检查本机配置目录权限。"}, 503)
            if not recorded:
                return self.send_json({"error": "测试期间凭据已更新，请重新测试。"}, 409)
            return self.send_json({**binding_snapshot(), "reply": reply, "error": str(error) if error else None})
        if route == "/api/voice/chat":
            history = body.get("messages")
            if not isinstance(history, list) or not 1 <= len(history) <= 11 or len(history) % 2 != 1:
                raise ValueError("对话格式无效。")
            messages = []
            for index, message in enumerate(history):
                role = "assistant" if index % 2 else "user"
                if not isinstance(message, dict) or message.get("role") != role:
                    raise ValueError("对话顺序无效。")
                content = message.get("content")
                if not isinstance(content, str) or not 0 < len(content.strip()) <= 3000:
                    raise ValueError("每条消息须为 1–3000 字。")
                messages.append({"role": role, "content": content})
            pair = credentials[provider]
            usage = {}
            asked_at = time.time()
            reply = ask_model(provider, messages, pair, usage_out=usage)
            recorded = voice_history.record(provider, pair[1], messages[-1]["content"], reply,
                                            usage=usage, at=asked_at)
            return self.send_json({"reply": reply, "history_saved": recorded})
        return self.send_error(404)


if __name__ == "__main__":
    url = f"http://{HOST}/"
    if "--open" in sys.argv:
        try:
            with urlopen(url + "api/voice", timeout=1) as response:
                config = json.load(response)
            if isinstance(config, dict) and config.get("settings_port") == SETTINGS_PORT:
                webbrowser.open(url)
                sys.exit(0)
        except (OSError, ValueError):
            pass
    load_voice_settings()
    voice_history.load()
    display_settings.load()
    with ExitStack() as servers:
        server = servers.enter_context(StatusServer(("127.0.0.1", PORT), Handler))
        settings_server = servers.enter_context(StatusServer(("127.0.0.1", SETTINGS_PORT), Handler))
        threading.Thread(target=settings_server.serve_forever, daemon=True).start()
        lan_pairing = read_lan_config()
        if lan_pairing:
            try:
                lan_server = servers.enter_context(StatusServer((lan_pairing[0], PORT), Handler))
            except OSError as exc:
                print(f"LX04: LAN display listener unavailable: {exc}", file=sys.stderr)
            else:
                lan_server.lan_pairing = lan_pairing
                threading.Thread(target=lan_server.serve_forever, daemon=True).start()
        threading.Thread(target=windows_opencode.sample, args=(display_settings.model_requested,), daemon=True).start()
        for worker in (sample_windows, sample_cpu_hardware, sample_gpu_hardware, sample_codex,
                       sample_codex_account, sample_ai_usage, media.sample):
            threading.Thread(target=worker, daemon=True).start()
        if "--open" in sys.argv:
            timer = threading.Timer(0.1, webbrowser.open, args=(url,))
            timer.daemon = True
            timer.start()
        print(f"LX04 Windows: {url}", flush=True)
        print(f"LX04 settings: http://127.0.0.1:{SETTINGS_PORT}/", flush=True)
        server.serve_forever()
