# 阿蔡复古收音机 v2.5 — 独立 Mac App（Electron 版）打包说明

本版本已彻底摆脱 Microsoft Edge 启动壳，变成真正的独立 macOS 桌面应用：
- **独立窗口与独立 Dock 图标**：不再打开 Edge，Dock 与 `Cmd+Tab` 里显示专属复古收音机图标；
- **内嵌 Node 音频代理服务端**：不再需要 AppleScript 壳和锁文件，自动分配空闲本地端口，退出即彻底清理，不留僵尸进程；
- **原生 Mac 体验**：点红叉最小化到后台继续听歌（点击 Dock 图标或顶部菜单栏小图标随时唤回），`Cmd+Q` 彻底退出；
- **防卡顿优化**：
  - 本地电台全量目录自动存放到 `~/Library/Application Support/阿蔡复古收音机/data/`（脱离 OneDrive 同步目录）；
  - 窗口退到后台时自动暂停 60fps 频谱与黑胶动画渲染，音频继续流畅播放；
  - 去掉了空闲状态下每 3 秒一次的目录全树轮询重渲染。

## 一键在 Mac 上生成独立 `.app`

1. 将项目下载/同步到你的 Mac（建议放到 **OneDrive 之外** 的本地目录，例如 `~/Projects/winamp-radio`）。
2. （可选）如果你想沿用你之前 v2.4 自定义的图标，把原来的 `favicon.png` 复制覆盖到 `build/icon.png` 和 `public/favicon.png`。
3. 在终端进入项目目录，执行：
   ```bash
   chmod +x scripts/build-mac-app.command
   ./scripts/build-mac-app.command
   ```
4. 脚本会自动构建前端、打包内嵌后端、生成 `release/mac*/阿蔡复古收音机.app`，并询问是否直接安装到 `/Applications/阿蔡复古收音机.app`。

## 迁移旧版收藏（可选）

如果旧版 Edge 壳里有收藏的电台：
1. 在旧版里切到「收藏」页签 → 点击「导出」保存 JSON；
2. 打开新的独立 `阿蔡复古收音机.app` → 切到「收藏」页签 → 点击「导入」选择刚才的 JSON 即可。
