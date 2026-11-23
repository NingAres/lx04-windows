#!/usr/bin/env python3
"""Read CPU temperatures on Windows through LibreHardwareMonitor or its WMI export."""

import argparse
import ctypes
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path


DLL_NAME = "LibreHardwareMonitorLib.dll"
APP_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "LX04-Windows"
DEFAULT_OUTPUT = APP_DIR / "cpu-temperature.json"
WATCH_TASK = "LX04 CPU Temperature"
PREFERRED = {"cpu package": 0, "core max": 1, "core average": 2}
CORE = re.compile(r"(?:^|\b)core(?:\s+|\s*#\s*)(\d+)", re.IGNORECASE)


class MonitorError(Exception):
    pass


def is_admin():
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except (AttributeError, OSError):
        return False


def resolve_dll(configured):
    path = configured or os.environ.get("LHM_DLL")
    if path:
        candidate = Path(os.path.expandvars(path)).expanduser()
        if candidate.is_dir():
            candidate /= DLL_NAME
        if candidate.is_file():
            return candidate.resolve()
        raise MonitorError(f"找不到 DLL：{candidate}。请传入 --dll，或将 LHM_DLL 指向 DLL 或解压目录。")

    here = Path(__file__).resolve().parent
    folders = [here, here / "lib", here / "LibreHardwareMonitor"]
    folders.extend(Path(os.environ[key]) / "LibreHardwareMonitor"
                   for key in ("ProgramFiles", "ProgramFiles(x86)") if key in os.environ)
    for folder in folders:
        candidate = folder / DLL_NAME
        if candidate.is_file():
            return candidate.resolve()
    release_root = APP_DIR / "LibreHardwareMonitor"
    releases = sorted(release_root.glob("v*/dist/" + DLL_NAME), reverse=True)
    if releases:
        return releases[0].resolve()
    raise MonitorError(
        f"找不到 {DLL_NAME}。到 LibreHardwareMonitor 官方 Releases 下载并完整解压 "
        "LibreHardwareMonitor.zip，再运行 --dll <解压目录>。"
    )


def temperature(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return round(result, 2) if math.isfinite(result) and -50 <= result <= 150 else None


def read_cpu_tree(hardware, sensor_type):
    hardware.Update()
    rows = []
    for sensor in hardware.Sensors:
        if sensor.SensorType != sensor_type:
            continue
        value = temperature(sensor.Value)
        if value is not None:
            rows.append({"name": str(sensor.Name), "celsius": value, "id": str(sensor.Identifier)})
    for child in hardware.SubHardware:
        rows.extend(read_cpu_tree(child, sensor_type))
    return rows


@contextmanager
def dll_reader(args):
    dll = resolve_dll(args.dll)
    try:
        from pythonnet import load
    except ImportError as exc:
        raise MonitorError("未安装 pythonnet。请用同一个 Python 运行 python -m pip install pythonnet。") from exc

    config = Path(args.runtime_config).expanduser().resolve() if args.runtime_config else dll.with_name(
        "LibreHardwareMonitor.runtimeconfig.json"
    )
    if args.runtime_config and not config.is_file():
        raise MonitorError(f"找不到 .NET runtimeconfig 文件：{config}")
    runtime = args.runtime
    if runtime == "auto":
        runtime = "coreclr" if config.is_file() or re.fullmatch(r"net(?:[5-9]|\d{2,})\.\d+", dll.parent.name) else "netfx"

    try:
        kwargs = {"runtime_config": str(config)} if runtime == "coreclr" and config.is_file() else {}
        load(runtime, **kwargs)
        import clr

        sys.path.insert(0, str(dll.parent))
        clr.AddReference(str(dll))
        from LibreHardwareMonitor.Hardware import Computer, HardwareType, SensorType
    except Exception as exc:
        raise MonitorError(
            f"DLL 或 .NET 运行时加载失败（{runtime}）：{exc}\n"
            "请保留官方 ZIP 内所有文件。普通 ZIP 用 .NET Framework 4.7.2+；"
            ".NET.10 ZIP 需要 .NET 10 Desktop Runtime，必要时指定 --runtime coreclr。"
        ) from exc

    computer = Computer()
    computer.IsCpuEnabled = True
    try:
        computer.Open()
    except Exception as exc:
        computer.Close()
        raise MonitorError(f"LibreHardwareMonitor 初始化失败：{exc}\n"
                           "请确认已管理员运行，并按官方项目说明检查 PawnIO 驱动。") from exc
    try:
        def read():
            return [
                {"name": str(hardware.Name), "id": str(hardware.Identifier),
                 "readings": read_cpu_tree(hardware, SensorType.Temperature)}
                for hardware in computer.Hardware if hardware.HardwareType == HardwareType.Cpu
            ]
        yield read
    finally:
        computer.Close()


WMI_COMMAND = r"""
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$result = @()
foreach ($namespace in 'root/LibreHardwareMonitor', 'root/OpenHardwareMonitor') {
    try {
        $cpus = @(Get-CimInstance -Namespace $namespace -ClassName Hardware -ErrorAction Stop |
            Where-Object { $_.HardwareType -eq 'Cpu' })
        $sensors = @(Get-CimInstance -Namespace $namespace -ClassName Sensor -ErrorAction Stop |
            Where-Object { $_.SensorType -eq 'Temperature' -and $null -ne $_.Value })
        foreach ($cpu in $cpus) {
            $id = [string]$cpu.Identifier
            if (-not $id) { continue }
            $matches = @($sensors | Where-Object {
                $_.Parent -eq $id -or ([string]$_.Identifier).StartsWith($id + '/', [StringComparison]::OrdinalIgnoreCase)
            } | ForEach-Object { @{ name = $_.Name; celsius = $_.Value; id = $_.Identifier } })
            if ($matches.Count) { $result += @{ name = $cpu.Name; id = $id; readings = $matches } }
        }
        if ($result.Count) { break }
    } catch {}
}
ConvertTo-Json -InputObject $result -Depth 5 -Compress
"""


def wmi_read():
    powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    try:
        response = subprocess.run(
            [str(powershell), "-NoProfile", "-NonInteractive", "-Command", WMI_COMMAND],
            check=True, capture_output=True, encoding="utf-8", timeout=12,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        result = json.loads(response.stdout.lstrip("\ufeff"))
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise MonitorError(f"WMI 读取失败：{exc}。请管理员启动监控程序，并确认 Hardware/Sensor 类可读。") from exc
    for cpu in result:
        rows = cpu["readings"]
        cpu["readings"] = [{**row, "celsius": value} for row in rows
                           if (value := temperature(row["celsius"])) is not None]
    return result


def selected_rows(rows):
    preferred = sorted(
        (row for row in rows if row["name"].strip().casefold() in PREFERRED),
        key=lambda row: PREFERRED[row["name"].strip().casefold()],
    )
    cores = [(int(match[1]), row) for row in rows if (match := CORE.search(row["name"]))]
    return preferred + [row for _, row in sorted(cores, key=lambda pair: pair[0])] if preferred else rows


def capture(read, backend):
    cpus = [cpu for cpu in read() if cpu["readings"]]
    if not cpus:
        if backend == "wmi":
            raise MonitorError(
                "两个 WMI 命名空间都没有可读的 CPU 温度。请以管理员身份打开 "
                "LibreHardwareMonitor 或 OpenHardwareMonitor，保持窗口或托盘进程运行，"
                "先确认软件界面有 CPU 温度，再检查 WMI 命名空间。"
            )
        raise MonitorError(
            "LibreHardwareMonitor 未返回任何有效 CPU 温度。请确认管理员权限，"
            "检查该版本是否需要且已安装官方 PawnIO，并用同版本 GUI 验证 CPU Package。"
            "如有其他监控软件占用传感器，可退出后重试。也可改用 --backend wmi。"
        )
    package = [row["celsius"] for cpu in cpus for row in cpu["readings"]
               if row["name"].strip().casefold() == "cpu package"]
    return {"sampled_at": time.time(), "backend": backend, "cpus": cpus,
            "package_c": max(package) if package else None}


def write_snapshot(path, sample):
    path = path.expanduser().resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = None
    try:
        with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False, encoding="utf-8") as file:
            pending = Path(file.name)
            json.dump(sample, file, ensure_ascii=False, allow_nan=False)
        pending.replace(path)
    finally:
        if pending:
            pending.unlink(missing_ok=True)


def run(read, args):
    destination = args.output or (DEFAULT_OUTPUT if args.watch else None)
    last_failure = None
    while True:
        try:
            sample = capture(read, args.backend)
            if destination:
                write_snapshot(destination, sample)
        except (MonitorError, OSError) as exc:
            if not args.watch:
                raise
            failure = str(exc)
            if failure != last_failure:
                print(f"采集将重试：{failure}", file=sys.stderr, flush=True)
                last_failure = failure
            time.sleep(args.interval)
            continue
        last_failure = None
        if args.quiet:
            pass
        elif args.json:
            print(json.dumps(sample, ensure_ascii=False, allow_nan=False), flush=True)
        else:
            for cpu in sample["cpus"]:
                print(cpu["name"])
                for row in selected_rows(cpu["readings"]):
                    print(f"  {row['name']}: {row['celsius']:.1f} °C")
            if destination:
                print(f"  状态屏快照：{destination}")
        if not args.watch:
            return
        time.sleep(args.interval)


def start_scheduled_watch():
    scheduler = Path(os.environ["SystemRoot"]) / "System32" / "schtasks.exe"
    try:
        result = subprocess.run(
            [str(scheduler), "/run", "/tn", WATCH_TASK],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        return result.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def ensure_watch():
    try:
        snapshot = json.loads(DEFAULT_OUTPUT.read_text(encoding="utf-8"))
        age = time.time() - snapshot["sampled_at"]
        if 0 <= age < 15 and temperature(snapshot["package_c"]) is not None:
            return
    except (OSError, ValueError, TypeError, KeyError):
        pass
    if start_scheduled_watch():
        return
    try:
        resolve_dll(None)
    except MonitorError:
        return
    arguments = subprocess.list2cmdline([str(Path(__file__).resolve()), "--watch", "--quiet"])
    execute = ctypes.windll.shell32.ShellExecuteW
    execute.restype = ctypes.c_void_p
    result = execute(None, "open" if is_admin() else "runas", sys.executable, arguments, None, 0)
    if not result or result <= 32:
        print("CPU 温度采集未启动，请检查管理员授权。", file=sys.stderr)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dll", help="LibreHardwareMonitorLib.dll 文件或解压目录")
    parser.add_argument("--backend", choices=("dll", "wmi"), default="dll")
    parser.add_argument("--runtime", choices=("auto", "netfx", "coreclr"), default="auto")
    parser.add_argument("--runtime-config", help=".NET runtimeconfig.json 路径")
    parser.add_argument("--json", action="store_true", help="输出完整传感器 JSON")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--watch", action="store_true", help="持续读取并写入 Windows 状态屏的默认快照")
    mode.add_argument("--ensure-watch", action="store_true", help="需要时以管理员权限启动后台采集")
    parser.add_argument("--quiet", action="store_true", help="仅报告采集错误")
    parser.add_argument("--interval", type=float, default=3, help="持续读取间隔，秒")
    parser.add_argument("--output", type=Path, help="另外写入 JSON 快照的路径")
    args = parser.parse_args()
    if sys.platform != "win32":
        parser.exit(2, "错误：此脚本需要 Windows。\n")
    if args.ensure_watch:
        ensure_watch()
        return
    if not is_admin():
        parser.exit(2, "错误：当前没有管理员权限。请右键 Windows 终端或 PowerShell，选择「以管理员身份运行」，再执行脚本。\n")
    if not math.isfinite(args.interval) or args.interval < 1:
        parser.error("--interval 必须至少为 1 秒。")
    try:
        if args.backend == "wmi":
            run(wmi_read, args)
        else:
            with dll_reader(args) as read:
                run(read, args)
    except KeyboardInterrupt:
        return
    except MonitorError as exc:
        parser.exit(1, f"错误：{exc}\n")
    except Exception as exc:
        parser.exit(1, f"错误：采集或输出失败：{exc}\n请检查监控驱动、DLL 依赖和输出目录权限。\n")


if __name__ == "__main__":
    main()
