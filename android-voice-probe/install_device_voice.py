"""Install, start or stop the independent LX04 speech service over USB."""

import argparse
import base64
import json
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path


TOOLS = Path(os.environ["TEMP"]) / "lx04-device-voice-probe"
ADB = Path(os.environ["LOCALAPPDATA"]) / "LX04-Windows" / "platform-tools" / "adb.exe"
HERE = Path(__file__).resolve().parent
HOME = "/data/local/tmp/lx04-ai"


def adb(*args, data=None):
    result = subprocess.run([str(ADB), *args], input=data, capture_output=True, check=True, timeout=25)
    return result.stdout.decode("utf-8", errors="replace").strip()


def stop():
    adb("shell", f'rm -f {HOME}/enabled; '
        f'if [ -s {HOME}/supervisor.pid ]; then '
        f'pid=$(cat {HOME}/supervisor.pid); '
        f'if grep -a -q \'{HOME}/device-voice.sh\' "/proc/$pid/cmdline" 2>/dev/null; then '
        f'kill "$pid"; else rm -f {HOME}/supervisor.pid; fi; fi')


def supervisor_running():
    return adb("shell", f'if [ -s {HOME}/supervisor.pid ]; then '
               f'pid=$(cat {HOME}/supervisor.pid); '
               f'if grep -a -q \'{HOME}/device-voice.sh\' "/proc/$pid/cmdline" 2>/dev/null; '
               'then echo active; fi; fi') == "active"


def last_ready(installation=None):
    log = adb("shell", f"tail -n 25 {HOME}/route.log 2>/dev/null || true")
    return next((line for line in reversed(log.splitlines())
                 if "device_hook_ready" in line and (installation is None or installation in line)), None)


def start(installation=None):
    if supervisor_running():
        if last_ready(installation):
            print("LX04 speech service is already running on the device")
            return
        raise SystemExit("LX04 speech supervisor is running without a ready speech hook")
    if adb("shell", f"[ -s {HOME}/program.js ] && [ -x {HOME}/frida-inject ] "
           f"&& [ -s {HOME}/device-voice.sh ] && echo installed || true") != "installed":
        raise SystemExit("LX04 does not have a complete device voice installation")

    previous = last_ready(installation)
    adb("shell", f"umask 077; rm -f {HOME}/supervisor.pid; touch {HOME}/enabled; "
        f"setsid /system/bin/sh {HOME}/device-voice.sh </dev/null >/dev/null 2>&1 &")
    for _ in range(45):
        ready = last_ready(installation)
        if ready and ready != previous:
            print("LX04 speech service is running on the device")
            return
        time.sleep(1)
    raise SystemExit("The LX04 speech service did not report readiness")


def install():
    sys.path.insert(0, str(HERE.parent))
    import windows_host

    windows_host.load_voice_settings()
    key, model = windows_host.credentials["deepseek"]
    if not key or not model:
        raise SystemExit("DeepSeek is not configured")
    if model in ("deepseek-chat", "deepseek-reasoner"):
        model = "deepseek-flash"

    injector = TOOLS / "frida-inject"
    dex = base64.b64encode((TOOLS / "dex" / "classes.dex").read_bytes()).decode("ascii")
    hook = (HERE / "voice-probe.js").read_text(encoding="utf-8")
    supervisor = (HERE / "device-voice.sh").read_text(encoding="utf-8")
    bootstrap = (HERE / "start-device-voice.sh").read_text(encoding="utf-8")
    installation = uuid.uuid4().hex[:12]
    configuration = {"key": key, "model": model, "installation": installation}
    pairing = windows_host.read_lan_config()
    if pairing:
        configuration["lan"] = {"host": pairing[0], "token": pairing[2]}
    program = (
        "const DEVICE_CONFIGURATION = " + json.dumps(configuration) + ";\n"
        "const DEX_BYTES = " + json.dumps(dex) + ";\n" + hook
    )
    if adb("shell", "id -u") != "0":
        raise SystemExit("Use the already-authorized root ADB connection to the LX04")

    adb("shell", f"umask 077; mkdir -p {HOME}; chmod 700 {HOME}")
    stop()
    for _ in range(20):
        if not supervisor_running():
            break
        time.sleep(0.25)
    else:
        raise SystemExit("The earlier device service is still stopping")
    adb("push", str(injector), HOME + "/frida-inject")
    adb("shell", f"chmod 700 {HOME}/frida-inject")
    adb("shell", "-T", f"umask 077; cat > {HOME}/device-voice.sh", data=supervisor.encode("utf-8"))
    adb("shell", "-T", f"umask 077; cat > {HOME}/start-device-voice.sh", data=bootstrap.encode("utf-8"))
    adb("shell", "-T", f"umask 077; cat > {HOME}/program.new && mv {HOME}/program.new {HOME}/program.js",
        data=program.encode("utf-8"))
    start(installation)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("install", "start", "stop"))
    action = parser.parse_args().action
    if action == "install":
        install()
    elif action == "start":
        start()
    else:
        stop()


if __name__ == "__main__":
    main()
