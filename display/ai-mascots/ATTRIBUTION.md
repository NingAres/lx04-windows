# AI 用量页角色素材署名

本项目的裁边、缩放、转码及发布整理由 AI agent 完成。DeepSeek 和 Claude 的加工版随分享目录按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 分发。Codex 动作的上游声明限于个人非商业同人用途，再分发权限尚未确认。公开检出的 Codex 页使用 CrossPet 的白龙娘静态立绘 [gpt.webp](gpt.webp)，适用 CC BY-NC-SA 4.0。下表同时记录原工作版本使用过的素材路径。

原工作版本使用了三张 [CrossPet 的原始立绘](https://github.com/lokicorvus/crosspet/tree/2ea982ac9eb8c5ba4ecd1d41eaf960fe9c61f4f5/characters)，采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)。Codex 在本机已有动作资源时使用 `codex-actions/idle.webp`，公开检出时使用 `gpt.webp`。DeepSeek 和 Claude 使用各动作目录下的 `idle.webp`。

| 文件 | 绘制与人设来源 |
| --- | --- |
| `gpt.webp` | CrossPet 的 GPT 白龙娘。人设来自 B 站 ZipZipPipe 的「御姐白龙」。 |
| `claude.webp` | CrossPet 根据社区流传的铜橙色长发、橙花饰和书本元素绘制的 Claude 娘。 |
| `deepseek.webp` | CrossPet 的蓝色大肥鱼。原型「溟月」由上善无形创作，深蓝白女仆鲸鱼娘设定来自 B 站 ZipZipPipe。 |

原始文件均为各角色目录下的 `idle.webp`。[CrossPet 原授权与完整来源](https://github.com/lokicorvus/crosspet/blob/2ea982ac9eb8c5ba4ecd1d41eaf960fe9c61f4f5/characters/LICENSE.md)

这些图像是社区同人作品。

## 面板待机图与点击动画

各套 `idle.webp` 取自同一动作包的 `待机呼吸休闲` 首帧。面板版对素材做了裁边、缩放和重新编码，并保留透明通道及源帧率。Claude 动作按原图集的 12 fps 帧序转为 WebM，Codex 和 DeepSeek 动作为 24 fps。Claude 的书页动作保留至约 9.25 秒，收在接近待机的姿势。

- **DeepSeek** 使用 PC2005-cloud 的 DSH Pet。角色原型「溟月」由上善无形创作，女仆鲸鱼娘设定由 ZipZipPipe 创作。动作是元气挥手、开心跃动、害羞惊讶、挠痒咯咯笑、打瞌睡被惊醒、原地专心玩魔方。素材采用 CC BY-NC-SA 4.0。 [动作文件](https://github.com/PC2005-cloud/dsh-pet/tree/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm) · [许可和出处](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/README.md)
- **Codex** 使用 Zheng-baiting 的 GPT 白龙娘桌宠素材。动作是元气挥手、龙娘屈膝礼仪、思考冒泡、轻快摇摆舞、雀跃庆祝。上游声明仅限个人非商业同人用途。 [动作文件](https://github.com/Zheng-baiting/gpt-dragon-pet/tree/83798d3759b44e967e3d9e66902302b20732c55c/assets/webm) · [媒体声明](https://github.com/Zheng-baiting/gpt-dragon-pet/blob/83798d3759b44e967e3d9e66902302b20732c55c/THIRD_PARTY_NOTICES.md)
- **Claude** 使用 hunmer 基于 CrossPet 橙发娘设计制作、由 kirito1207 的 Claudia Pet 分发的动作图集。动作是书页拍打节奏、超大伸懒腰、东张西望、悠闲哼歌、小提琴演奏。素材采用 CC BY-NC-SA 4.0。 [动作来源及帧序](https://github.com/kirito1207/claudia-pet/blob/e111c2c450a4987190d377f8354187a7a05a0bb9/characters/claude/anim/SOURCE.md) · [授权说明](https://github.com/hunmer/aboutme-pets/issues/1)

## 本地播放

Windows 服务从本机 `display/` 提供已收录的 DeepSeek 和 Claude 文件。面板用 HTML `<video>` 预加载一段、点击后静音播放，结束时淡回待机图。下方链接用于核对来源和更新素材，运行时无需访问这些上游地址。

## 可选素材路径与上游地址

| 角色 | 本地文件 | 固定版本的上游文件 |
| --- | --- | --- |
| Codex | `codex-actions/idle.webp` | [待机呼吸休闲.webm](https://github.com/Zheng-baiting/gpt-dragon-pet/blob/83798d3759b44e967e3d9e66902302b20732c55c/assets/webm/%E5%BE%85%E6%9C%BA%E5%91%BC%E5%90%B8%E4%BC%91%E9%97%B2.webm) |
| Codex | `codex-actions/wave.webm` | [点击回应-元气挥手.webm](https://github.com/Zheng-baiting/gpt-dragon-pet/blob/83798d3759b44e967e3d9e66902302b20732c55c/assets/webm/%E7%82%B9%E5%87%BB%E5%9B%9E%E5%BA%94-%E5%85%83%E6%B0%94%E6%8C%A5%E6%89%8B.webm) |
| Codex | `codex-actions/curtsy.webm` | [龙娘屈膝礼仪.webm](https://github.com/Zheng-baiting/gpt-dragon-pet/blob/83798d3759b44e967e3d9e66902302b20732c55c/assets/webm/%E9%BE%99%E5%A8%98%E5%B1%88%E8%86%9D%E7%A4%BC%E4%BB%AA.webm) |
| Codex | `codex-actions/think.webm` | [工作状态-思考冒泡.webm](https://github.com/Zheng-baiting/gpt-dragon-pet/blob/83798d3759b44e967e3d9e66902302b20732c55c/assets/webm/%E5%B7%A5%E4%BD%9C%E7%8A%B6%E6%80%81-%E6%80%9D%E8%80%83%E5%86%92%E6%B3%A1.webm) |
| Codex | `codex-actions/dance.webm` | [轻快摇摆舞.webm](https://github.com/Zheng-baiting/gpt-dragon-pet/blob/83798d3759b44e967e3d9e66902302b20732c55c/assets/webm/%E8%BD%BB%E5%BF%AB%E6%91%87%E6%91%86%E8%88%9E.webm) |
| Codex | `codex-actions/celebrate.webm` | [工作状态-雀跃庆祝.webm](https://github.com/Zheng-baiting/gpt-dragon-pet/blob/83798d3759b44e967e3d9e66902302b20732c55c/assets/webm/%E5%B7%A5%E4%BD%9C%E7%8A%B6%E6%80%81-%E9%9B%80%E8%B7%83%E5%BA%86%E7%A5%9D.webm) |
| Claude | `claude-actions/idle.webp` | [待机呼吸休闲.webp](https://github.com/kirito1207/claudia-pet/blob/e111c2c450a4987190d377f8354187a7a05a0bb9/characters/claude/anim/%E5%BE%85%E6%9C%BA%E5%91%BC%E5%90%B8%E4%BC%91%E9%97%B2.webp) |
| Claude | `claude-actions/book.webm` | [书页拍打节奏.webp](https://github.com/kirito1207/claudia-pet/blob/e111c2c450a4987190d377f8354187a7a05a0bb9/characters/claude/anim/%E4%B9%A6%E9%A1%B5%E6%8B%8D%E6%89%93%E8%8A%82%E5%A5%8F.webp) |
| Claude | `claude-actions/stretch.webm` | [超大伸懒腰.webp](https://github.com/kirito1207/claudia-pet/blob/e111c2c450a4987190d377f8354187a7a05a0bb9/characters/claude/anim/%E8%B6%85%E5%A4%A7%E4%BC%B8%E6%87%92%E8%85%B0.webp) |
| Claude | `claude-actions/peek.webm` | [东张西望.webp](https://github.com/kirito1207/claudia-pet/blob/e111c2c450a4987190d377f8354187a7a05a0bb9/characters/claude/anim/%E4%B8%9C%E5%BC%A0%E8%A5%BF%E6%9C%9B.webp) |
| Claude | `claude-actions/hum.webm` | [悠闲哼歌.webp](https://github.com/kirito1207/claudia-pet/blob/e111c2c450a4987190d377f8354187a7a05a0bb9/characters/claude/anim/%E6%82%A0%E9%97%B2%E5%93%BC%E6%AD%8C.webp) |
| Claude | `claude-actions/violin.webm` | [小提琴演奏.webp](https://github.com/kirito1207/claudia-pet/blob/e111c2c450a4987190d377f8354187a7a05a0bb9/characters/claude/anim/%E5%B0%8F%E6%8F%90%E7%90%B4%E6%BC%94%E5%A5%8F.webp) |
| DeepSeek | `deepseek-actions/idle.webp` | [待机呼吸休闲.webm](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm/%E5%BE%85%E6%9C%BA%E5%91%BC%E5%90%B8%E4%BC%91%E9%97%B2.webm) |
| DeepSeek | `deepseek-actions/wave.webm` | [点击回应-元气挥手.webm](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm/%E7%82%B9%E5%87%BB%E5%9B%9E%E5%BA%94-%E5%85%83%E6%B0%94%E6%8C%A5%E6%89%8B.webm) |
| DeepSeek | `deepseek-actions/bounce.webm` | [点击回应-开心跃动.webm](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm/%E7%82%B9%E5%87%BB%E5%9B%9E%E5%BA%94-%E5%BC%80%E5%BF%83%E8%B7%83%E5%8A%A8.webm) |
| DeepSeek | `deepseek-actions/shy.webm` | [点击回应-害羞惊讶.webm](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm/%E7%82%B9%E5%87%BB%E5%9B%9E%E5%BA%94-%E5%AE%B3%E7%BE%9E%E6%83%8A%E8%AE%B6.webm) |
| DeepSeek | `deepseek-actions/giggle.webm` | [点击回应-挠痒咯咯笑.webm](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm/%E7%82%B9%E5%87%BB%E5%9B%9E%E5%BA%94-%E6%8C%A0%E7%97%92%E5%92%AF%E5%92%AF%E7%AC%91.webm) |
| DeepSeek | `deepseek-actions/nap.webm` | [打瞌睡被惊醒.webm](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm/%E6%89%93%E7%9E%8C%E7%9D%A1%E8%A2%AB%E6%83%8A%E9%86%92.webm) |
| DeepSeek | `deepseek-actions/cube.webm` | [原地专心玩魔方.webm](https://github.com/PC2005-cloud/dsh-pet/blob/fb38ce620576f5ed3735a99536d2b1a4a9eb313f/dsh-pet/assets/webm/%E5%8E%9F%E5%9C%B0%E4%B8%93%E5%BF%83%E7%8E%A9%E9%AD%94%E6%96%B9.webm) |
