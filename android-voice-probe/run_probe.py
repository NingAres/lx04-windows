"""Run a temporary speech probe on the USB-connected LX04."""

import argparse
import base64
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path


TOOLS = Path(os.environ["TEMP"]) / "lx04-device-voice-probe"
ADB = Path(os.environ["LOCALAPPDATA"]) / "LX04-Windows" / "platform-tools" / "adb.exe"
REMOTE_PORT = 27052
HERE = Path(__file__).resolve().parent


def adb(*args):
    return subprocess.check_output(
        [str(ADB), *args], text=True, encoding="utf-8", errors="replace", timeout=12
    ).strip()


def source():
    dex = base64.b64encode((TOOLS / "dex" / "classes.dex").read_bytes()).decode("ascii")
    hook = (HERE / "voice-probe.js").read_text(encoding="utf-8")
    return "const DEX_BYTES = " + json.dumps(dex) + ";\n" + hook


def attach(device, code, key, model, seconds):
    pid = int(adb("shell", "pidof", "com.xiaomi.micolauncher"))
    session = device.attach(pid)
    ready = threading.Event()
    detached = threading.Event()
    session.on("detached", lambda *_: detached.set())

    def receive(message, _):
        payload = message.get("payload")
        print(payload if message["type"] == "send" else message, flush=True)
        if isinstance(payload, dict) and payload.get("event") == "device_hook_ready":
            ready.set()

    try:
        script = session.create_script(code)
        script.on("message", receive)
        script.load()
        if not ready.wait(10):
            raise RuntimeError("The LX04 speech hook did not load")
        script.exports_sync.configure(key, model)
        print(f"LX04 device-side test is active in process {pid}", flush=True)
        return detached.wait(seconds)
    finally:
        if not session.is_detached:
            session.detach()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=300, help="Duration of the device-side test")
    options = parser.parse_args()
    if not 10 <= options.seconds <= 900:
        parser.error("--seconds must be between 10 and 900")

    sys.path.insert(0, str(TOOLS / "python"))
    sys.path.insert(0, str(HERE.parent))
    import frida
    import windows_host

    windows_host.load_voice_settings()
    key, model = windows_host.credentials["deepseek"]
    if not key or not model:
        raise SystemExit("DeepSeek is not configured")
    if model in ("deepseek-chat", "deepseek-reasoner"):
        model = "deepseek-flash"
    code = source()
    remote = "/data/local/tmp/lx04-voice-debug-" + uuid.uuid4().hex[:9]
    port = None
    server = None
    try:
        adb("push", str(TOOLS / "frida-server"), remote)
        adb("shell", "chmod", "700", remote)
        port = adb("forward", "tcp:0", f"tcp:{REMOTE_PORT}")
        server = subprocess.Popen(
            [str(ADB), "shell", f"exec {remote} -l 127.0.0.1:{REMOTE_PORT}"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        time.sleep(1.5)
        if server.poll() is not None:
            raise RuntimeError(server.stdout.read().decode("utf-8", "replace"))
        device = frida.get_device_manager().add_remote_device("127.0.0.1:" + port)
        deadline = time.monotonic() + options.seconds
        while time.monotonic() < deadline:
            try:
                if not attach(device, code, key, model, max(0, deadline - time.monotonic())):
                    break
                print("LX04 speech process disconnected. Waiting to reattach.", flush=True)
            except (frida.ProcessNotFoundError, frida.InvalidOperationError, subprocess.SubprocessError, ValueError):
                print("Waiting for the LX04 speech process.", flush=True)
            time.sleep(1)
    finally:
        if server is not None:
            server.terminate()
            subprocess.run(
                [str(ADB), "shell", f"pkill -f '^{remote} ' || true"], timeout=5, capture_output=True
            )
        if port:
            adb("forward", "--remove", "tcp:" + port)
        adb("shell", "rm", "-f", remote)


if __name__ == "__main__":
    main()
