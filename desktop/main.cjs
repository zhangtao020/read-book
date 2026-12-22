/**
 * 藏卷 · Windows 桌面版入口（Electron）
 *   1. 内置静态服务器托管 resources/app/dist 的 Web 构建，固定端口 17888（localStorage 才能持久保存书架与偏好）
 *   2. /api/* 反代到默认桥接 http://127.0.0.1:7788（可用环境变量 CANGJUAN_BRIDGE 覆盖）
 *   3. /api/sync* 转发到云端（云端地址通过环境变量 CANGJUAN_SYNC_BASE 指定）
 *   4. 单实例锁；外部链接用系统浏览器打开
 */
const { app, BrowserWindow, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { createDesktopServer } = require('./server.cjs');

const BASE_PORT = Number(process.env.CANGJUAN_DESKTOP_PORT || 17888);
// 仅当显式设置 CANGJUAN_BRIDGE 时才走外部 Python 桥接；默认使用随包的 zlib.exe
const BRIDGE = (process.env.CANGJUAN_BRIDGE || '').trim();
const distDir = path.join(__dirname, 'dist');
const bundledZlib = path.join(__dirname, 'zlib', process.platform === 'win32' ? 'zlib.exe' : 'zlib');
const zlibBin = process.env.CANGJUAN_ZLIB || (fs.existsSync(bundledZlib) ? bundledZlib : 'zlib');

let win = null;
let server = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const s = createDesktopServer({
      distDir,
      bridgeBase: BRIDGE || undefined,
      zlibBin: BRIDGE ? undefined : zlibBin,
      libraryDir: process.env.CANGJUAN_LIBRARY || path.join(app.getPath('userData'), 'library'),
      syncBase: process.env.CANGJUAN_SYNC_BASE || undefined,
      onApiLog: (line) => console.log(line),
    });
    s.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE' && port < BASE_PORT + 20) {
        listen(port + 1).then(resolve, reject);
      } else {
        reject(err);
      }
    });
    s.listen(port, '127.0.0.1', () => resolve({ s, port }));
  });
}

async function createWindow() {
  const picked = await listen(BASE_PORT);
  server = picked.s;
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    center: true,
    title: '藏卷',
    icon: path.join(__dirname, 'icon.ico'), // 窗口/任务栏图标（由 scripts/build-icons.py 生成）
    backgroundColor: '#F6F6F4',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  await win.loadURL(`http://127.0.0.1:${picked.port}/`);
  win.on('closed', () => {
    win = null;
  });
}

app.whenReady().then(async () => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  try {
    await createWindow();
  } catch (e) {
    console.error('藏卷桌面版启动失败：', e);
    app.quit();
  }
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('window-all-closed', () => {
  if (server) {
    try {
      server.close();
    } catch {
      // 忽略
    }
  }
  app.quit();
});