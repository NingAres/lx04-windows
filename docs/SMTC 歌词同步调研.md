# 任务栏歌词的 SMTC 时间线调研

2026-11-29 核对 H0308/taskbar-lyrics-displayer 的 `main`，源码快照为 `be1571ce01c6056afe5830dc9ea50d9d0af93bfc`。LX04 对照本地运行实现。此前在一首 Apple Music 播放样本中，Windows 进度与 Apple Music 进度条一致。同一歌词源有匹配句比 Apple Music 高亮晚约 1.5–2.2 秒，也有偏早的句子。这个样本说明歌词时间轴和播放时钟应分别检查。[上游源码](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/README.md#L81-L97)

## 上游如何从 SMTC 找到当前歌词

1. **会话和进度**。C++/WinRT 读取系统 GSMTC 的播放状态、`Position`、`EndTime`、`LastUpdatedTime`。会话、播放状态、媒体属性和当前源时间线事件唤醒后台线程，线程还有约 100 毫秒的等待超时用于兜底刷新。这个频率是同一台 Windows 电脑的采样行为。通用适配默认关闭，启用后可用名单控制。Apple Music 在该提交没有专属识别项，可尝试走通用适配，效果取决于会话输出。[样本读取与插值](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/media/smtc/smtc_common.h#L65-L101) · [事件订阅](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/media/smtc_monitor.cpp#L1017-L1044) · [后台循环](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/media/smtc_monitor.cpp#L1490-L1533) · [专属播放器表](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/media/player_source.cpp#L11-L29) · [通用适配](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/media/smtc/sampled_smtc_adapter.cpp#L11-L32)
2. **时钟状态**。通用适配在播放时用位置锚点加经过时间估算进度。暂停时冻结位置，恢复时重新锚定，期间经过的时间不计入播放。拒绝时间戳倒退的样本，暂停时仅刷新时间戳也不改变进度。小幅校时保持显示连续，倒退或超过 250 毫秒的跳变允许重新定位。该实现按 1× 推进，用 `EndTime` 作上界，未读取播放速率。[通用时间线](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/media/smtc/sampled_timeline.h#L10-L74) · [测试样本](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/tests/soda_logic_tests.cpp#L20-L108)
3. **歌词来源**。SMTC 提供媒体信息与播放时钟。歌词由手动选词、本地文件和独立在线来源提供。通用来源在线按酷狗 KRC、QQ QRC／LRC、LRCLIB、网易云、汽水音乐依次尝试。LRCLIB 用标题、歌手、可用的专辑和时长请求同步歌词。LRC 的 `[offset:]` 会应用到时间轴。手动选词可按 0.5 秒调整并持久化到对应曲目。[在线来源切换](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/lyric/lyric_provider.cpp#L579-L712) · [LRCLIB 请求](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/lyric/sources/lrclib_lyric_source.cpp#L63-L107) · [LRC 偏移](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/lyric/lrc_parser.cpp#L164-L173) · [手动微调按钮](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/ui/manual_search_dialog.cpp#L787-L798) · [保存选择](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/lyric/lyric_provider.cpp#L1507-L1529)
4. **换行和高亮**。二分查最后一个不晚于当前选行位置的时间戳。用于滚动换行的选行位置通常提前 100 毫秒，逐字高亮仍使用真实播放位置。有前奏提示的播放器在首句开始前使用真实位置。[二分查行](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/lyric/lyric_provider.cpp#L1093-L1108) · [换行提前量](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/app/presentation_model.cpp#L6-L15) · [显示更新模型](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/src/app/presentation_model.cpp#L181-L195)

## 对 LX04 的借鉴顺序

| 优先级 | 建议 | 验证方式 |
| --- | --- | --- |
| 1 | 记录同一个曲目的 SMTC 原始进度、采样时间、估算进度、歌词来源或版本和当前行的时间戳。先把错歌词、播放时钟滞后及渲染延迟区分开。 | 对照 Apple Music 播放位置和高亮，测同首歌不同段落。不同句有早有晚时，优先比较歌词版本；整首方向一致时可按曲目微调。 |
| 2 | 借鉴可回归的状态规则。保留现有 Windows 桥接，先把锚点、有效采样、暂停与 seek 显式管理。对会话或曲目变化发出刷新信号，继续保留兜底采样。音箱按时间轴本地推进，事件用于缩短状态变化时的同步延迟。 | 覆盖旧样本重放、暂停恢复、暂停中拖动、连续切歌与局域网数据延迟。上游 250 毫秒是本地样本规则，LX04 阈值应按网络与播放器数据实测。 |
| 3 | 给动画单独的提前量。把滚动选行和真实高亮时刻分开，先试约 100 毫秒的滚动预备。多源歌词优先把可诊断的来源选择做清楚，再考虑引入更多供应商。 | 单独计算换行准备、歌词亮起和真实唱词边界的时间。官方高亮能匹配时用来核对，无法匹配时仍可按已取得的歌词时间轴播放。 |

LX04 已用 `Position + LastUpdatedTime` 外推，Windows 主机约每秒更新状态，常规状态页约每两秒取快照，歌词页按下一句时间戳单独调度。2026-11-29 用户确认歌词应独立于 Apple Music 窗口，后续实现依靠 SMTC 和时间轴歌词。滚动预备与高亮已分离，逐曲版本匹配和 SMTC 样本状态管理仍是可单独验证的改进方向。[Windows SMTC 桥接](../windows_media.ps1) · [状态采样与歌词](../windows_media.py) · [音箱歌词时间轴](../display/windows-media.js)

上游源码以 Apache-2.0 发布。本次比较依据源码与既有 LX04 观测，实际曲目仍需通过 Apple Music 和 LX04 复测。[上游许可证](https://github.com/H0308/taskbar-lyrics-displayer/blob/be1571ce01c6056afe5830dc9ea50d9d0af93bfc/LICENSE)
