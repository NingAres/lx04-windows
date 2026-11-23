> 本 Windows 适配文档由 AI agent 整理。

# 在 Windows 读取 CPU 温度

使用 [read_cpu_temperature.py](read_cpu_temperature.py)。主方案通过 pythonnet 加载官方 LibreHardwareMonitor 的 DLL，只枚举 `HardwareType.Cpu` 下的 `SensorType.Temperature`。有 `CPU Package`、`Core Max`、`Core Average` 时优先列出，并列出各核心。有些 CPU 或驱动只暴露其他名称，此时列出全部 CPU 温度传感器。脚本不会把 ACPI 温区或主板插座温度填进 `CPU Package`。

## DLL 方案

1. 从 [LibreHardwareMonitor 官方 Releases](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases) 下载普通版 `LibreHardwareMonitor.zip` 并完整解压。普通版使用 .NET Framework 4.7.2 或更高版本。如果选择 `.NET.10.zip`，请安装同架构的 [.NET 10 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0)。可将普通版解压到本机目录。
2. 右键 Windows 终端或 PowerShell，选择「以管理员身份运行」。用同一个 Python 安装依赖和运行脚本。
3. 如果读取失败，以管理员身份启动同一解压目录里的 `LibreHardwareMonitor.exe`，查看 CPU 节点下是否出现 `CPU Package`。当前普通版 GUI 在缺少 PawnIO 时会提示安装。使用官方提供的驱动与安装提示。

```powershell
python -m pip install pythonnet
python .\read_cpu_temperature.py
```

自动查找不到时，可明确传入 DLL 或解压目录，也可设置 `$env:LHM_DLL`。

```powershell
python .\read_cpu_temperature.py --dll 'C:\Tools\LibreHardwareMonitor\LibreHardwareMonitorLib.dll'
python .\read_cpu_temperature.py --dll 'C:\Tools\LibreHardwareMonitor' --json
```

通过 `Start-LX04.cmd` 启动时，如果已配置 LibreHardwareMonitor 且没有新鲜的温度快照，Windows 会提示授权启动后台采集。默认每 3 秒采样一次，遇到临时读写失败会继续重试。状态屏以普通权限读取快照。也可在管理员终端手动运行采集：

```powershell
python .\read_cpu_temperature.py --watch
```

## WMI 备用方案

以管理员身份启动**支持 WMI 导出**的 OpenHardwareMonitor 或 LibreHardwareMonitor GUI，确认其界面有 CPU 读数后保持程序运行。OpenHardwareMonitor 会在程序运行时注册 `root\OpenHardwareMonitor`。较旧、仍包含 WMI 提供程序的 LibreHardwareMonitor 版本（例如 v0.9.4）会注册 `root\LibreHardwareMonitor`。v0.9.6 GUI已没有这个提供程序；如果命名空间不存在，优先走上面的 DLL 方案。

```powershell
Get-CimInstance -Namespace root/OpenHardwareMonitor -ClassName Sensor -Filter "SensorType='Temperature'"
# 若运行的是支持 WMI 导出的 LibreHardwareMonitor，则检查这个命名空间
Get-CimInstance -Namespace root/LibreHardwareMonitor -ClassName Sensor -Filter "SensorType='Temperature'"
python .\read_cpu_temperature.py --backend wmi
```

WMI 模式使用 Windows 自带的 PowerShell，无需额外 Python 库。也可加 `--watch` 让状态屏持续使用 WMI 采集到的 `CPU Package`。如果两个命名空间都无效，先确认 GUI 仍在运行、该版本会注册 WMI，以及同权限终端能查询 `Hardware` 和 `Sensor` 类。
