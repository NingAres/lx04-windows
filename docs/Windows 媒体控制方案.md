# LX04 的 Windows 媒体控制

LX04 可以显示和控制 Windows 上正在播放的音乐或视频。媒体区包含「播放来源」「正在播放」「歌词」，与现有状态页一起横滑循环。Windows 仍使用当前选定的音频输出设备。

## 界面

以下截图是项目界面在 800 × 480 视口下的演示，曲目、封面和歌词均为示例。

| 正在播放 | 播放来源 | 同步歌词 |
| --- | --- | --- |
| ![显示封面、进度和控制按钮](images/windows-media-player.png) | ![选择 Windows 播放来源](images/windows-media-sources.png) | ![按进度高亮当前歌词](images/windows-media-lyrics.png) |

## 启用和更新

1. 在已登录的 Windows 用户会话中启动项目，然后打开 Apple Music 或其他支持系统媒体控制的播放器并播放一首曲目。[Windows 启动指引](复刻指引.md#1-在-windows-本机预览)
2. 打开 [Windows 设置](http://127.0.0.1:8478/)，在分屏设置中启用「正在播放」。默认是有会话时自动显示。还可以设为始终显示，随时看到媒体页。
3. 已部署的 LX04 可用同一份局域网配对文件和签名重建、更新状态屏 APK。新版 APK 会避开播放按钮区域的双击回主页手势。拔掉 USB 后仍可通过配对 Wi-Fi 使用。[局域网与 APK 更新](复刻指引.md#3-配对局域网拔掉-usb-继续使用)
4. 需要小爱语音时，再按独立步骤更新设备端语音脚本和 DEX。音箱通过配对局域网访问 Windows Apple Music。[语音安装和口令](小爱同学语音.md)

## 播放与歌词

- **自动进入播放页**。Windows 开始播放、恢复播放或活动的播放来源切换时，LX04 会切到播放页。手动滑到其他分屏后，同一会话继续播放时会保留所选页面。
- **触屏控制**。上下首、播放和暂停按当前来源能力启用，点击后有回弹反馈。连续轻点会合并，在 Windows 确认最新状态后才接受下一次操作。多应用并行时，可通过「播放来源」指定一个会话，或选择「跟随 Windows」。
- **同步歌词**。Apple Music 优先查找本机 `%LOCALAPPDATA%\LX04-Windows\lyrics\歌手 - 歌名.lrc`，其次在 Windows 上用歌名、歌手和时长匹配 LRCLIB。取得时间轴后，LX04 根据播放进度平滑过渡到下一句。缺少时间轴时，会跟随 Apple Music 歌词面板的高亮行，取决于曲目支持和客户端窗口状态。[LRCLIB API](https://lrclib.net/docs)
- **小爱语音**。可说「开始播放」「继续播放」「播放」「下一首」「这是什么歌」，也可说「停止」「结束播放」「暂停播放」「别放了」。停止类口令暂停并保留续播位置。点播歌名依赖已打开的 Windows Apple Music 客户端。Windows 或 Apple Music 无法处理时，音箱继续原生流程。[完整口令和使用条件](小爱同学语音.md)

## 兼容范围

| 来源 | 实测和边界 |
| --- | --- |
| Apple Music Windows 客户端 | 已读取歌名、封面、进度与时长，并验证真机下一首、播放与暂停。歌词随曲目和来源可用性变化。 |
| 哔哩哔哩 Windows 客户端 | 已识别视频标题和播放能力。实测的暂停会话提供恢复播放，未公开上一项和下一项。番剧和合集的控制取决于客户端。 |
| 哔哩哔哩网页、其他视频网站和播放器 | 取决于应用或浏览器公开的 Windows 媒体会话。常规 Chrome 标签页通常共用浏览器的媒体控制入口，切集能力待逐个验证。[Chromium 系统媒体控制](https://chromium.googlesource.com/chromium/src.git/+/refs/heads/main/content/browser/media/system_media_controls/) · [W3C Media Session](https://www.w3.org/TR/mediasession/) |

## 工作方式与验收

Windows 后台进程通过 GSMTC 采集会话。触屏命令带会话标识和曲目版本，旧会话的命令会被拒绝，显示页随后刷新状态。播放控制、封面和备用歌词查询由 Windows 处理，音箱通过 USB 或配对局域网读状态和发送触控命令。语音控制走配对局域网。[Microsoft GSMTC](https://learn.microsoft.com/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager)

- **真机**。关闭 USB 转发后验证局域网播放控制。快速点两下或三下，分别发送一次命令。验证了播放页、歌词页与现有状态页的横滑切换。
- **语音路由**。在真机注入识别文本，验证 Apple Music 的停止、开始、结束状态切换，以及 Windows 停止时的原生回退。麦克风唤醒和其他固件需在复刻设备上验收。
- **自动切页与时间轴**。使用隔离播放样本验证状态屏自动进入播放页、手动离开时保持当前页，以及歌词跟到歌曲末段。

更多细节见[界面验收记录](../design-qa.md)。
