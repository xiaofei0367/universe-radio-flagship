const { app, BrowserWindow, Menu, Tray, nativeImage, screen, shell, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_NAME = '宇宙电台旗舰店';
app.setName(APP_NAME);
app.setPath('userData', path.join(app.getPath('appData'), '阿蔡复古收音机'));

// Allow live internet radio streams to play smoothly without Chromium autoplay stalls
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('no-sandbox');

// Single-instance lock: double-clicking the app focuses the existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let serverHandle = null;
let isQuitting = false;
let cleanupDone = false;
let isCleaningUp = false;

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  const defaults = { width: 1320, height: 820 };
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf8');
    const saved = JSON.parse(raw);
    const width = Math.max(400, Math.min(2600, Number(saved.width) || defaults.width));
    const height = Math.max(520, Math.min(1800, Number(saved.height) || defaults.height));

    if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      const displays = screen.getAllDisplays();
      const visibleOnSomeDisplay = displays.some((d) => {
        const b = d.workArea;
        return (
          saved.x + 80 > b.x &&
          saved.x < b.x + b.width - 80 &&
          saved.y + 80 > b.y &&
          saved.y < b.y + b.height - 80
        );
      });
      if (visibleOnSomeDisplay) {
        return { width, height, x: saved.x, y: saved.y };
      }
    }
    return { width, height };
  } catch {
    return defaults;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getWindowStatePath(), JSON.stringify(bounds), 'utf8');
  } catch {
    // ignore
  }
}

function getIconPath() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(__dirname, '..', 'dist', 'favicon.png'),
    path.join(__dirname, '..', 'public', 'favicon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function buildAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: 'about', label: `关于 ${APP_NAME}` },
              { type: 'separator' },
              { role: 'hide', label: `隐藏 ${APP_NAME}` },
              { role: 'hideOthers', label: '隐藏其他' },
              { role: 'unhide', label: '全部显示' },
              { type: 'separator' },
              {
                label: `退出 ${APP_NAME}`,
                accelerator: 'Command+Q',
                click: () => {
                  isQuitting = true;
                  app.quit();
                },
              },
            ],
          },
        ]
      : []),
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '显示',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '进入/退出全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        ...(isMac
          ? [{ type: 'separator' }, { role: 'front', label: '前置全部窗口' }]
          : [{ role: 'close', label: '关闭' }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function setupTray(iconPath) {
  if (!iconPath) return;
  try {
    const img = nativeImage.createFromPath(iconPath);
    if (img.isEmpty()) return;
    const trayIcon = img.resize({ width: 18, height: 18 });
    tray = new Tray(trayIcon);
    tray.setToolTip(APP_NAME);
    const contextMenu = Menu.buildFromTemplate([
      {
        label: '显示主窗口',
        click: () => showMainWindow(),
      },
      { type: 'separator' },
      {
        label: `退出 ${APP_NAME}`,
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isVisible() && mainWindow.isFocused()) {
        mainWindow.hide();
      } else {
        showMainWindow();
      }
    });
  } catch {
    // Tray is optional; do not block app startup
  }
}

async function startEmbeddedBackend() {
  const serverBundlePath = path.join(__dirname, '..', 'dist-server', 'app.cjs');
  if (!fs.existsSync(serverBundlePath)) {
    throw new Error(
      `找不到后端构建产物：${serverBundlePath}\n请先运行 npm run build:electron`
    );
  }
  const { startRadioServer } = require(serverBundlePath);
  const dataDir = path.join(app.getPath('userData'), 'data');
  const distDir = path.join(__dirname, '..', 'dist');

  // Bind strictly to 127.0.0.1 with ephemeral port 0 to prevent port conflicts
  return startRadioServer({
    port: 0,
    host: '127.0.0.1',
    isProd: true,
    distDir,
    dataDir,
  });
}

async function createWindow() {
  const iconPath = getIconPath();
  if (process.platform === 'darwin' && iconPath && app.dock) {
    try {
      app.dock.setIcon(nativeImage.createFromPath(iconPath));
    } catch {
      // ignore
    }
  }

  serverHandle = await startEmbeddedBackend();
  const state = loadWindowState();

  mainWindow = new BrowserWindow({
    title: APP_NAME,
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 380,
    minHeight: 540,
    show: false,
    backgroundColor: '#060b18',
    icon: iconPath || undefined,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false, // Keep audio stream & reconnect timers smooth when hidden
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  // Save bounds on resize/move (debounced)
  let saveTimer = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowState(mainWindow), 400);
  };
  mainWindow.on('resize', scheduleSave);
  mainWindow.on('move', scheduleSave);

  // macOS native UX: clicking red close button hides window while audio keeps playing in background
  mainWindow.on('close', (event) => {
    saveWindowState(mainWindow);
    if (process.platform === 'darwin' && !isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url || url === 'about:blank' || url.startsWith(serverHandle.url)) {
      return { action: 'allow' };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(serverHandle.url);
  setupTray(iconPath);
}

app.on('second-instance', () => {
  showMainWindow();
});

app.on('activate', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    void createWindow();
  } else {
    showMainWindow();
  }
});

app.on('before-quit', async (event) => {
  if (cleanupDone) return;
  isQuitting = true;
  if (isCleaningUp) {
    event.preventDefault();
    return;
  }
  if (!serverHandle) {
    cleanupDone = true;
    return;
  }
  event.preventDefault();
  isCleaningUp = true;
  const handle = serverHandle;
  serverHandle = null;
  let closeTimer = null;
  const timeoutPromise = new Promise((resolve) => {
    closeTimer = setTimeout(resolve, 2500);
  });
  try {
    await Promise.race([handle.close().catch(() => {}), timeoutPromise]);
  } catch {
    // ignore
  } finally {
    if (closeTimer) clearTimeout(closeTimer);
    isCleaningUp = false;
    cleanupDone = true;
    saveWindowState(mainWindow);
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    isQuitting = true;
    app.quit();
  }
});

app.whenReady().then(async () => {
  buildAppMenu();
  try {
    await createWindow();
  } catch (err) {
    dialog.showErrorBox(
      `${APP_NAME} 启动失败`,
      err instanceof Error ? err.message : String(err)
    );
    isQuitting = true;
    app.quit();
  }
});
