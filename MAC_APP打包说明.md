# 宇宙电台旗舰店 v3.0 — 独立 Mac App（Electron 版）打包说明

本版本为全新宇宙电子管 Hi-Fi 界面 v3.0，独立 macOS 桌面应用：
- **独立窗口与独立 Dock 图标**：不再依赖外部浏览器，Dock 与 `Cmd+Tab` 里显示专属宇宙电台旗舰店图标；
- **内嵌 Node 音频代理服务端**：自动分配空闲本地端口，退出即彻底清理，不留僵尸进程；
- **原生 Mac 体验**：点红叉最小化到后台继续听歌（点击 Dock 图标或顶部菜单栏小图标随时唤回），`Cmd+Q` 彻底退出；
- **防卡顿与频谱保障**：
  - 沿用 `~/Library/Application Support/阿蔡复古收音机/data/` 保留旧版收藏与本地全量目录；
  - 窗口退到后台时自动暂停 60fps 频谱与黑胶动画渲染，音频继续流畅播放；
  - 实时 19 柱频谱与示波器支持本地 Web Audio `AnalyserNode` 及服务端解码兜底。

## 一键在 Mac 上生成独立 `.app`

1. 将项目下载/同步到你的 Mac（建议放到 **OneDrive 之外** 的本地目录，例如 `~/Projects/universe-radio-flagship`）。
2. 在终端进入项目目录，执行：
   ```bash
   chmod +x scripts/build-mac-app.command
   ./scripts/build-mac-app.command
   ```
3. 脚本会自动构建前端、打包内嵌后端、生成 `release/mac*/宇宙电台旗舰店.app`，并询问是否直接安装到 `/Applications/宇宙电台旗舰店.app`。

## 迁移旧版收藏（可选）

如果旧版里有收藏的电台：
1. 在旧版里切到「收藏」页签 → 点击「导出」保存 JSON；
2. 打开新的独立 `宇宙电台旗舰店.app` → 切到「收藏」页签 → 点击「导入」选择刚才的 JSON 即可。
