# 来源与许可

本 Windows 适配与发布资料由 AI agent 完成。上游作者与第三方项目保留各自署名及许可。

- 本项目直接基于 **syu-lk4b/xiaoai-lx04-agent-screen** 修改。直接上游的主机方案面向 macOS，并使用 LaunchAgent 部署。本项目继承状态页设计和相关代码，Windows 主机、LX04 锁屏与设备连接走本项目的独立实现。本地基线为 `10b4b7226ae6e9e5e4fb4bdd0c4a9a9ca4f49db9`，保留 MIT 许可及原版权声明。 [直接上游](https://github.com/syu-lk4b/xiaoai-lx04-agent-screen) · [本包 LICENSE](LICENSE)
- 直接上游基于 **cenzihao1987-svg/lx04-status-display** 的 Codex / Claude 状态页开发。历史 macOS 和固件文档可从直接上游查阅。 [原始状态页项目](https://github.com/cenzihao1987-svg/lx04-status-display)
- **yihong0618/mibe** 是 macOS 上游读取 Codex 事件的依赖。Windows 版从自己的本机数据入口读取 Codex 状态。 [mibe](https://github.com/yihong0618/mibe)
- **LibreHardwareMonitor**、**OpenHardwareMonitor**、AIDA64 和 NVIDIA 工具是可选的本机数据提供程序。请按各自许可取得程序及驱动。 [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) · [OpenHardwareMonitor](https://github.com/openhardwaremonitor/openhardwaremonitor)
- 播放操作图标来自 Microsoft Fluent UI System Icons，采用 MIT 许可。Apple Music 应用图标运行时从本机已安装的应用读取。 [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons) · [图标许可](display/media-icons/LICENSE.txt)
- QQ QRC 解码器由 H0308/taskbar-lyrics-displayer 的实现改写为 Python，采用 Apache-2.0。在线歌词来源顺序参照该项目的通用 SMTC 模式。 [上游实现](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/lyric/qrc_des.cpp) · [Apache-2.0 许可](docs/taskbar-lyrics-displayer-LICENSE.txt)
- 分享目录收录本项目加工的 DeepSeek 和 Claude 角色待机图与点击动画，按各自来源的 CC BY-NC-SA 4.0 条件分发。Codex 页面使用 CrossPet 按 CC BY-NC-SA 4.0 发布的白龙娘静态立绘。再分发权限尚未确认的 Codex 动作、其他第三方原图、下载的仓库和 macOS 上游的背景媒体及截图不进入公开仓库。开发机可在被 Git 忽略的本地资源目录里继续使用已有文件。 [角色来源、许可与对应路径](display/ai-mascots/ATTRIBUTION.md)
