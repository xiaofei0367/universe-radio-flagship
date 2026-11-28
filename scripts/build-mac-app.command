#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "================================================"
echo "  宇宙电台旗舰店 v3.0 · 一键构建独立 Mac App"
echo "================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未检测到 Node.js，请先安装 Node.js (https://nodejs.org)"
  exit 1
fi

echo "1/4 检查并安装依赖..."
npm install

if [ ! -d "node_modules/electron" ] || [ ! -d "node_modules/electron-builder" ]; then
  echo "2/4 安装 Electron 桌面打包工具（首次需下载，请稍候）..."
  npm install --no-save -D electron electron-builder
else
  echo "2/4 已检测到 Electron 打包工具，跳过下载"
fi

if [ ! -f "build/icon.png" ]; then
  if [ -f "public/favicon.png" ]; then
    mkdir -p build
    cp public/favicon.png build/icon.png
  else
    node scripts/generate-icon.mjs
  fi
fi

echo "3/4 编译前端界面与内嵌音频后端..."
npm run build:electron

echo "4/4 打包独立 macOS 应用（不依赖 Edge）..."
npx electron-builder --mac --config electron-builder.yml

APP_NAME="宇宙电台旗舰店.app"
APP_PATH="$(find release -maxdepth 3 -name "$APP_NAME" -type d | head -n 1 || true)"
if [ -n "$APP_PATH" ]; then
  echo ""
  echo "✅ 打包完成：$APP_PATH"
  read -r -p "是否立即安装到 /Applications/$APP_NAME 并启动？[Y/n] " ans
  if [[ -z "$ans" || "$ans" =~ ^[Yy]$ ]]; then
    pkill -f "$APP_NAME" >/dev/null 2>&1 || true
    rm -rf "/Applications/$APP_NAME"
    cp -R "$APP_PATH" "/Applications/$APP_NAME"
    echo "🚀 已安装到 /Applications/$APP_NAME，正在打开..."
    open "/Applications/$APP_NAME"
  fi
else
  echo "⚠️ 未在 release/ 找到 $APP_NAME，请检查上面的构建日志。"
  exit 1
fi
