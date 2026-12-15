# 2026-12-15

- [Changed] `display/windows-panel.js:319`：OpenCode 共用的周重置时间与倒计时仅显示在右栏。

- [Fixed] `windows_opencode.py:21`、`display/windows-panel.js:316`、`display/windows-panel.html:78`：空闲 30 分钟后保留本周最后一次同步额度，重置后不沿用旧值。

- [Added] `windows_opencode.py:1`、`windows_host.py:716`：接入本机 OpenAI 任务和 weekly-quota 共享快照。
- [Changed] `windows_display_settings.py:13`、`windows-display-settings.js:9`：独立控制 OpenCode 页面，兼容旧设置。
- [Added] `display/windows-panel.html:174`、`display/windows-panel.js:312`：沿用 Codex 布局展示 OpenCode 可用和账号周剩余，跟随任务切页。
