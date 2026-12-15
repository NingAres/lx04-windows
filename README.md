# LX04 Windows 状态屏

当前维护：OpenCode · 历史维护：Codex

本 Windows 方案、适配代码和复刻文档由 AI agent 完成。上游项目及第三方素材的原作者见[来源与许可](THIRD_PARTY_NOTICES.md)。

这是小米小爱触屏音箱 LX04 的纯 Windows 方案。直接上游以 macOS 为运行环境，本项目从其状态页出发，使用独立的 Windows 服务和 LX04 端实现。[来源与许可](THIRD_PARTY_NOTICES.md)

## 功能

- **局域网与 USB**。LX04 连接 Wi-Fi，和 Windows 主机完成局域网配对后，拔掉 USB 也能显示状态屏。USB ADB reverse 可用于首次安装、日常连接和故障排查。两条链路都可用时优先 USB。
- **自动显示与原生回退**。音箱监测 Windows 状态页是否可达。服务在线时，待机出现原生锁屏或唤醒时显示自定义状态屏。两条链路都不可达时交回小米原生界面；如果恢复时音箱还在原生锁屏，会再次切到状态屏。单个 AI 分屏暂时无数据时，仍可显示 Windows 性能页。
- **LX04 锁屏和按键**。状态屏支持横滑循环切页、双击返回原生主页、可选圆圈键转接。两分钟无交互降低背光，熄屏跟随小米原生夜间模式。[设备端行为和恢复](android-lockscreen/README.md)
- **小爱同学语音增强**。保留原生唤醒、识别和播报，增加「问一下 DeepSeek」和「查一下」语音指令。匹配到小爱答不上来的回复时，可以询问用户是否交给 DeepSeek 或搜索。配对局域网可同步最近问答和通知 Windows 跟随切页。这是独立的设备端实验。[语音用法与复刻条件](docs/小爱同学语音.md)
- **Windows 预览与设置**。提供 Windows 性能、本机 Codex 状态和额度、DeepSeek 用量及近期对话。设置页可遥控切页、编排轮播、跟随新任务或模型请求，以及在 AI 页连续 1 分钟无变化时切回 Windows 性能页。[Windows 数据来源](docs/方案与数据来源.md)
- **Windows 媒体**。开始播放时可在 LX04 自动打开播放页。音箱可切换来源、触屏控制和查看同步歌词。小爱语音优先使用可用的 Windows Apple Music，Windows 不可达时交回原生音乐。[播放与歌词说明](docs/Windows%20媒体控制方案.md)
- **Q 版人物**使用本项目加工的待机图和点击动画。分享目录收录已有明确来源的素材及署名。[人物素材出处](display/ai-mascots/ATTRIBUTION.md)

## 兼容范围

| 项目 | 当前范围 |
| --- | --- |
| AI 服务 | DeepSeek 用于模型请求和用量显示。本机 Codex 与 OpenCode（OpenAI 模型）可独立显示任务与额度。OpenCode 的两栏周额度依赖本机 weekly-quota 插件快照，详见[数据来源](docs/方案与数据来源.md)。 |
| 主机与音箱 | 开发环境为 Windows 和小米小爱触屏音箱 LX04。其他 Windows 版本、硬件组合、LX04 固件版本、其他音箱型号及操作系统尚未测试。 |
| 预留与继承功能 | Claude、豆包、其他模型或 Agent、远程 Codex、macOS 流程均尚未在本 Windows 方案中测试。源码里的入口不代表兼容。 |

## 复刻教程

1. [在 Windows 启动服务并验证浏览器预览](docs/复刻指引.md#1-在-windows-本机预览)
2. [通过 USB 构建、安装并验证 LX04](docs/复刻指引.md#2-通过-usb-安装并验证)
3. [配对局域网，验证拔掉 USB 后能继续显示](docs/复刻指引.md#3-配对局域网拔掉-usb-继续使用)
4. [验收 USB、Wi-Fi 和原生界面回退](docs/复刻指引.md#4-验收连接与原生回退)
5. [可选安装小爱同学语音增强](docs/小爱同学语音.md)

用 AI agent 操作时，可直接提供[复刻任务指引](docs/复刻指引.md#6-交给-ai-agent-的复刻任务)。

## 分屏展示

Codex 展示图截自开发机正在运行的 Windows 状态页，保留当时显示的白龙娘造型。其余展示图来自同一套 Windows 页面。额度、任务、对话和硬件数值均为虚构演示数据。音箱分屏按 LX04 的 800 × 480 尺寸截图。公开检出的版本使用 Codex 静态立绘，两种素材的出处见[人物素材署名](display/ai-mascots/ATTRIBUTION.md)。

| Codex 本机任务、额度与白龙娘 | DeepSeek 用量与 Q 版人物 |
| --- | --- |
| ![Codex 分屏](docs/images/codex.png) | ![DeepSeek 分屏](docs/images/deepseek.png) |
| **Windows 性能** | **Claude 界面预览（接口尚未测试）** |
| ![Windows 性能分屏](docs/images/windows-performance.png) | ![Claude 界面预览](docs/images/claude-preview.png) |

### Windows 媒体

![LX04 正在播放分屏演示](docs/images/windows-media-player.png)

[播放来源、歌词截图与更新步骤](docs/Windows%20媒体控制方案.md)

### Windows 设置页

![Windows 设置页，包含分屏切换、轮播配置和语音设置](docs/images/windows-settings.png)

## 免责声明

本项目为独立实验，按现状提供。安装、刷机、设置修改、设备故障、数据丢失及 API 费用等风险由使用者自行评估。仅在自己拥有或已获明确授权的设备上操作，操作前备份并准备恢复方案。第三方代码、商标和素材归各自权利人所有。若有侵权，请联系 ning_1004@126.com 并附上相关文件或链接，经核实后将删除相关内容。

适用的代码许可见 [LICENSE](LICENSE)。第三方素材及依赖适用各自的许可条件。[来源与许可](THIRD_PARTY_NOTICES.md)
