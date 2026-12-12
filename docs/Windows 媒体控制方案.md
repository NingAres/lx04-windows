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
- **同步歌词**。Apple Music 优先查找本机 `%LOCALAPPDATA%\LX04-Windows\lyrics\歌手 - 歌名.lrc`，支持普通和增强 LRC。在线按酷狗 KRC、QQ QRC、QQ LRC、LRCLIB、网易云 YRC/LRC、汽水音乐 KRC/LRC 的顺序查找。酷狗先匹配曲目再按歌曲哈希取词。匹配会比较歌名变体、歌手、时长和演唱版本。逐字歌词按真实时间戳平滑扫过，普通 LRC 按行高亮。Apple Music 关闭歌词面板或最小化时也能同步。[参考项目歌词提供器](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/lyric/lyric_provider.cpp#L579-L712)
- **验证范围**。实际联网验证了酷狗 KRC、QQ QRC 与网易云 YRC。汽水音乐回退已通过模拟响应和顺序验证，仍待在线命中验证。LRCLIB 的 YAML 逐字文件可使用 Windows 环境已安装的 PyYAML 解析。
- **选择歌词源**。在歌词页点右上角「选择歌词源」，从左侧查看当前歌曲实际匹配到的来源及逐字／逐行标记，右侧核对候选录音的歌名、歌手和时长。点「确认使用」按当前播放进度切换。选择「自动选择」并确认可恢复默认匹配，切歌也会恢复自动选择。
- **歌词微调**。每首歌的歌词默认提前 1 秒。歌词页左下角的弯箭头每次延后 0.5 秒，右下角每次提前 0.5 秒。实际偏移显示在播放状态旁，立即应用到当前歌曲，切歌恢复默认提前 1 秒。
- **拖动浏览与定位**。歌词页可上下拖动查看其他歌词，松手约 4.5 秒后恢复跟唱，也可点「回到当前歌词」。播放页可拖动进度条预览时间，松手后才定位，播放源需要支持定位。Windows 版 Apple Music 可通过应用的辅助功能进度滑块定位。
- **小爱语音**。可说「开始播放」「继续播放」「播放」「下一首」「这是什么歌」，也可说「停止」「结束播放」「暂停播放」「别放了」。停止类口令暂停并保留续播位置。点播歌名依赖已打开的 Windows Apple Music 客户端。Windows 或 Apple Music 无法处理时，音箱继续原生流程。[完整口令和使用条件](小爱同学语音.md)

## 兼容范围

| 来源 | 实测和边界 |
| --- | --- |
| Apple Music Windows 客户端 | 已读取歌名、封面、进度与时长，并验证真机下一首、播放与暂停。歌词随曲目和来源可用性变化。 |
| 哔哩哔哩 Windows 客户端 | 已识别视频标题和播放能力。实测的暂停会话提供恢复播放，未公开上一项和下一项。番剧和合集的控制取决于客户端。 |
| 哔哩哔哩网页、其他视频网站和播放器 | 取决于应用或浏览器公开的 Windows 媒体会话。常规 Chrome 标签页通常共用浏览器的媒体控制入口，切集能力待逐个验证。[Chromium 系统媒体控制](https://chromium.googlesource.com/chromium/src.git/+/refs/heads/main/content/browser/media/system_media_controls/) · [W3C Media Session](https://www.w3.org/TR/mediasession/) |

## 工作方式与验收

Windows 后台进程通过 GSMTC 采集会话。触屏命令带会话标识和曲目版本，旧会话的命令会被拒绝，显示页随后刷新状态。播放控制、封面和备用歌词查询由 Windows 处理，音箱通过 USB 或配对局域网读状态和发送触控命令。语音控制走配对局域网。[Microsoft GSMTC](https://learn.microsoft.com/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager)

### 接入第三方播放器

- 在播放进程所属的 Windows 用户会话注册可被 GSMTC 枚举的 SMTC 会话。LX04 按系统返回的 `SourceAppUserModelId` 识别来源，通用媒体页没有播放器进程白名单。Apple Music 专属规则只用于歌词和语音。
- 每次切歌更新 `MusicProperties.Title`、`Artist`、`AlbumTitle` 及可选封面，并提交显示属性。使用 WebView2 音频时，也可通过网页的 `navigator.mediaSession` 发布同样的信息。LX04 采集 Playing、Paused、Stopped 会话，播放页显示系统返回的标题和歌手。
- Windows 本机查询 `GET http://127.0.0.1:8477/api/status` 的 `media` 数组，核对 `source`、`title`、`artist`、`album`、`status`、`position`、`duration` 和 `actions`。诊断时可通过 `windows_media.ps1` 的 `status` 操作绕开主机快照。该接口从主机缓存读取数据，短暂延迟一两个轮询周期属正常。
- 音箱通过 `GET http://127.0.0.1:8478/api/device/connection` 的 `transport` 和 `display_revision` 验证连接和页面版本。要验收实际画面，在应用中连续播放两首有不同歌名、歌手的曲目，并核对状态接口和实体屏。

音乐整理原版实播时，Windows 将会话列为 `msedgewebview2.exe`，返回窗口标题「音乐整理 · 列表工作台」，歌手和专辑为空。新版测试实例通过 WebView2 Media Session 发布逐曲元数据后，LX04 主机先后收到「联调测试一 / 本地测试歌手」（45 秒）和「切歌验证 / 另一位测试歌手」（52 秒）。第二首的歌名、歌手和时长已在本机播放页确认。播放页暂停和恢复有效，主机控制接口可定位到 13 秒。WebView2 发布的专辑名在本次测试中未出现在 Windows GSMTC 元数据中。

多个 WebView2 播放器可以共用 `msedgewebview2.exe` 来源标识。旧版与新版测试实例同时播放时，自动模式跟随 Windows 当前会话；可在「播放来源」按曲目标题选中另一会话。联调期间音箱通过局域网在线，主机确认音箱正在请求状态且页面版本一致。实体屏画面和触控仍待现场验收。

### 验证记录

- **真机**。关闭 USB 转发后验证局域网播放控制。快速点两下或三下，分别发送一次命令。验证了播放页、歌词页与现有状态页的横滑切换。
- **语音路由**。在真机注入识别文本，验证 Apple Music 的停止、开始、结束状态切换，以及 Windows 停止时的原生回退。麦克风唤醒和其他固件需在复刻设备上验收。
- **自动切页与时间轴**。使用隔离播放样本验证状态屏自动进入播放页、手动离开时保持当前页，以及歌词跟到歌曲末段。

更多细节见[界面验收记录](../design-qa.md)。
