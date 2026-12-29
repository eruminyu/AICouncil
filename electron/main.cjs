const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  nativeImage,
  nativeTheme,
  shell,
} = require('electron');

// Ensure single instance so double-clicking the .exe focuses the running window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let serverHandle = null;
let isQuitting = false;

function enrichProcessPath() {
  const sep = process.platform === 'win32' ? ';' : ':';
  const home = os.homedir();
  const current = (process.env.PATH || '').split(sep).filter(Boolean);
  const existing = new Set(current.map((p) => p.toLowerCase()));

  const candidates =
    process.platform === 'win32'
      ? [
          path.join(home, '.local', 'bin'),
          path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'),
          path.join(home, '.cargo', 'bin'),
          'C:\\Program Files\\Tailscale',
          'C:\\Program Files\\Git\\cmd',
          'C:\\Program Files\\Git\\usr\\bin',
        ]
      : [
          path.join(home, '.local', 'bin'),
          path.join(home, '.cargo', 'bin'),
          '/usr/local/bin',
          '/opt/homebrew/bin',
        ];

  const extras = [];
  for (const dir of candidates) {
    if (dir && !existing.has(dir.toLowerCase()) && fs.existsSync(dir)) {
      extras.push(dir);
      existing.add(dir.toLowerCase());
    }
  }
  if (extras.length > 0) {
    process.env.PATH = [...current, ...extras].join(sep);
  }
}

function resolveIconPath() {
  const appPath = app.getAppPath();
  const candidates = [
    path.join(appPath, 'build', 'icon.png'),
    path.join(appPath, 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function showOrFocusWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function buildAppMenu() {
  const template = [
    {
      label: '파일',
      submenu: [
        {
          label: '트레이로 숨기기 (원격 서버 유지)',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.hide();
            }
          },
        },
        {
          label: '기본 브라우저에서 열기',
          click: () => {
            if (serverHandle?.url) {
              void shell.openExternal(serverHandle.url);
            }
          },
        },
        {
          label: '설정 폴더 열기',
          click: () => {
            void shell.openPath(app.getPath('userData'));
          },
        },
        { type: 'separator' },
        {
          label: '종료',
          accelerator: 'CmdOrCtrl+Q',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ],
    },
    {
      label: '편집',
      submenu: [
        { role: 'undo', label: '실행 취소' },
        { role: 'redo', label: '다시 실행' },
        { type: 'separator' },
        { role: 'cut', label: '잘라내기' },
        { role: 'copy', label: '복사' },
        { role: 'paste', label: '붙여넣기' },
        { role: 'selectAll', label: '모두 선택' },
      ],
    },
    {
      label: '보기',
      submenu: [
        { role: 'reload', label: '새로고침' },
        { role: 'forceReload', label: '강력 새로고침' },
        { type: 'separator' },
        { role: 'resetZoom', label: '기본 배율' },
        { role: 'zoomIn', label: '확대' },
        { role: 'zoomOut', label: '축소' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '전체 화면' },
        { role: 'toggleDevTools', label: '개발자 도구 (F12)' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupTray(iconPath, url) {
  if (!iconPath) return;
  try {
    const img = nativeImage.createFromPath(iconPath);
    const trayImg = process.platform === 'win32' ? img.resize({ width: 16, height: 16 }) : img;
    tray = new Tray(trayImg);
    tray.setToolTip(`AICouncil (${url})`);

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'AICouncil 열기',
        click: () => showOrFocusWindow(),
      },
      {
        label: `브라우저에서 열기 (${url})`,
        click: () => void shell.openExternal(url),
      },
      {
        label: '트레이로 숨기기 (백그라운드 유지)',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.hide();
          }
        },
      },
      { type: 'separator' },
      {
        label: '설정 폴더 열기',
        click: () => void shell.openPath(app.getPath('userData')),
      },
      { type: 'separator' },
      {
        label: 'AICouncil 종료',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);

    tray.setContextMenu(contextMenu);
    tray.on('double-click', () => showOrFocusWindow());
  } catch (err) {
    console.warn('[AICouncil Electron] Tray setup skipped:', err);
  }
}

async function createMainWindow(url, iconPath) {
  nativeTheme.themeSource = 'dark';

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 620,
    title: 'AICouncil',
    backgroundColor: '#0d1117',
    icon: iconPath || undefined,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Open external links (e.g. Tailscale peers, GitHub) in default OS browser
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}

app.on('second-instance', () => {
  showOrFocusWindow();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (serverHandle) {
    const handle = serverHandle;
    serverHandle = null;
    void handle.close().catch(() => {});
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || isQuitting) {
    app.quit();
  }
});

app.whenReady().then(async () => {
  try {
    enrichProcessPath();

    // Store user config in OS userData (%APPDATA%/ai-council) so app.asar stays read-only & clean
    process.env.AICOUNCIL_EMBEDDED = '1';
    process.env.AICOUNCIL_DATA_DIR = app.getPath('userData');

    const appPath = app.getAppPath();
    const serverEntry = path.join(appPath, 'dist', 'server', 'server', 'index.js');
    const webDistDir = path.join(appPath, 'dist', 'web');

    const serverMod = await import(pathToFileURL(serverEntry).href);

    // Use native Electron folder dialog instead of PowerShell COM picker
    if (typeof serverMod.setCustomFolderPicker === 'function') {
      serverMod.setCustomFolderPicker(async (initialDir) => {
        const res = await dialog.showOpenDialog(mainWindow || undefined, {
          title: 'AICouncil 작업 프로젝트 폴더 선택',
          defaultPath: initialDir && fs.existsSync(initialDir) ? initialDir : undefined,
          properties: ['openDirectory'],
        });
        if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
          return null;
        }
        return res.filePaths[0];
      });
    }

    serverHandle = await serverMod.startCouncilServer({
      allowPortFallback: true,
      webDistDir,
    });

    const iconPath = resolveIconPath();
    buildAppMenu();
    setupTray(iconPath, serverHandle.url);
    await createMainWindow(serverHandle.url, iconPath);
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    console.error('[AICouncil Electron] Failed to start:', msg);
    dialog.showErrorBox('AICouncil 시작 오류', `앱 서버를 시작하는 중 문제가 발생했습니다.\n\n${msg}`);
    app.quit();
  }
});
