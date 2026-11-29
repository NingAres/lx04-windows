# LX04 待机状态屏

面向连接 Windows 的小米小爱触屏音箱 LX04，支持配对后的局域网连接和 USB ADB 转发。Windows 服务可用时，原生锁屏相册出现或熄屏唤醒后，应用会全屏打开状态页。横滑可翻页，双击回小米原生主页。按一下系统 Home 键可在状态屏与小米原生主页之间切换。

机身的圆圈键在原固件中是电源键。启用下方的按键转接后，亮屏时短按圆圈会切换界面，熄屏时短按仍可唤醒。长按仍交给 Android 的电源键处理，触发时间会多约 0.65 秒。切换时保留状态页及当前页内状态。

状态屏连续两分钟没有交互时，背光在约 1.8 秒内降到 15%。触摸或小米原生交互界面出现时恢复系统亮度。熄屏跟随小米原生夜间模式，手动开启或原生定时开启都会熄屏，退出夜间模式时恢复显示。夜间可以临时唤醒，停止操作两分钟后再次熄屏。夜间程序在音箱上运行，USB 断开后仍继续工作。音箱重启后通过 Windows 的 USB 连接监视恢复夜间程序。

应用通过无障碍服务监听前台窗口切换，识别小米锁屏相册是否还在前台。服务无需读取窗口内容。音箱约每 4 秒检查 Windows 状态页的 HTTP 响应，优先使用 USB，USB 不可用时尝试已配对的局域网。连续三次检查两条连接均不可用时，由小米原生主页和锁屏相册接管。连续两次确认同一条连接恢复后，音箱如果还在原生锁屏就会切回状态页。切换 USB 与局域网也需要连续两次确认。

## 构建与连接

用 JDK、Android SDK Build Tools 和 Android API 27 平台包构建。在项目根目录运行，替换示例中的 SDK 路径。

```powershell
.\android-lockscreen\Build-StatusScreen.ps1 -BuildTools 'C:\Android\Sdk\build-tools\35.0.0' -AndroidJar 'C:\Android\Sdk\platforms\android-27\android.jar'
.\android-lockscreen\Connect-StatusScreen.ps1
```

圆圈键转接需要有 root 权限的 USB ADB 和 Zig 0.14.1。转接程序运行在音箱上，退出时原电源键行为立即恢复。Windows 侧的 USB 连接监视会在音箱重启后重新启动已启用的转接程序。

```powershell
.\android-lockscreen\Build-CircleKey.ps1 -Zig 'C:\Tools\zig\zig.exe'
.\android-lockscreen\Connect-CircleKey.ps1
```

保持 Windows 上的 `windows_host.py` 运行。局域网配对保存在 `%LOCALAPPDATA%\LX04-Windows\status-screen\lan.json`，包含 Windows 网卡 IPv4（`host`）、Windows 看到的 LX04 来源 IPv4（`peer`）和 64 位十六进制配对密钥（`token`）。多级路由下，`peer` 可能是上游路由器的地址。Windows 防火墙的专用网络入站规则允许这个来源访问 TCP 8477。APK 在构建时读取同一份配对文件，平时使用局域网，USB 转发可用时切换到 USB。Windows 设置页仍由本机监听器提供。已配对的音箱可通过局域网提交模型请求通知和近期语音记录。[局域网配对、防火墙和断连验收](../docs/复刻指引.md#3-配对局域网拔掉-usb-继续使用) · [小爱语音增强](../docs/小爱同学语音.md)

`Start-LX04-Background.ps1` 可放入 Windows 登录启动项，在后台启动服务和 USB 连接监视。

安装脚本和 `Start-LX04.cmd` 会启动 USB 连接监视，音箱重启或 USB 重新连接后会恢复转发。也可以手动恢复：

```powershell
.\android-lockscreen\Connect-StatusScreen.ps1 -Reconnect
```

恢复原生 Home 键和待机体验时，先移除 Windows 侧的启用标记，再把系统主页设回小米启动器并卸载状态屏。

```powershell
$adb = "$env:LOCALAPPDATA\LX04-Windows\platform-tools\adb.exe"
.\android-lockscreen\Connect-CircleKey.ps1 -Disable
Remove-Item -LiteralPath "$env:LOCALAPPDATA\LX04-Windows\status-screen\enabled"
& $adb -d shell 'pkill -f "^/system/bin/sh /data/local/tmp/lx04-night[.]sh$"; rm -f /data/local/tmp/lx04-night.sh /data/local/tmp/lx04-night-active'
& $adb -d shell cmd package set-home-activity com.xiaomi.micolauncher/.Launcher
& $adb -d uninstall local.lx04.statusscreen
```
