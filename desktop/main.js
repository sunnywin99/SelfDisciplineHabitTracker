// 自律打卡本 桌面版（Electron）
// 直接載入與網頁版相同的介面（../web），資料存在本機，登入後與伺服器同步。
'use strict';
const { app, BrowserWindow, Menu, shell, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const WEB_DIR = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'web');
const STATE_FILE = path.join(app.getPath('userData'), 'window-state.json');

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return { width: 1320, height: 840 }; }
}
function saveState(win) {
  if (win.isMinimized()) return;
  const b = win.getNormalBounds();
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({ ...b, maximized: win.isMaximized() })); } catch { /* 忽略 */ }
}

let win = null;

function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    x: st.x, y: st.y, width: st.width || 1320, height: st.height || 840,
    minWidth: 420, minHeight: 500,
    title: '31天自律打卡本',
    backgroundColor: '#f7c6d3',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (st.maximized) win.maximize();
  win.loadFile(path.join(WEB_DIR, 'index.html'));

  // 外部連結用系統瀏覽器開啟
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); }
  });

  let t;
  const save = () => { clearTimeout(t); t = setTimeout(() => saveState(win), 400); };
  win.on('resize', save);
  win.on('move', save);
  win.on('close', () => saveState(win));
  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '檔案',
      submenu: [isMac ? { role: 'close', label: '關閉視窗' } : { role: 'quit', label: '結束' }],
    },
    {
      label: '編輯',
      submenu: [
        { role: 'undo', label: '復原' }, { role: 'redo', label: '重做' }, { type: 'separator' },
        { role: 'cut', label: '剪下' }, { role: 'copy', label: '複製' }, { role: 'paste', label: '貼上' },
        { role: 'selectAll', label: '全選' },
      ],
    },
    {
      label: '檢視',
      submenu: [
        { role: 'reload', label: '重新載入' },
        { role: 'toggleDevTools', label: '開發者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '實際大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '縮小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全螢幕' },
      ],
    },
    { role: 'windowMenu', label: '視窗' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    nativeTheme.themeSource = 'light';
    buildMenu();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
