const { app, BrowserWindow, Menu, Tray, ipcMain, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');

const IS_DEV = Boolean(process.env.ELECTRON_DEV_URL);
const DEV_URL = process.env.ELECTRON_DEV_URL || 'http://localhost:3000';

let mainWindow = null;
let tray = null;
let staticServer = null;
let serverPort = null;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    if (
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number' &&
      parsed.width >= 800 &&
      parsed.height >= 600
    ) {
      return parsed;
    }
  } catch {
    // Ignore missing/invalid state
  }
  return { width: 1360, height: 860, isMaximized: false };
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      getWindowStatePath(),
      JSON.stringify({ ...bounds, isMaximized }, null, 2),
      'utf-8'
    );
  } catch {
    // Best-effort persistence
  }
}

function resolveOutPath(outDir, reqUrl) {
  const urlPath = decodeURIComponent((reqUrl || '/').split('?')[0]);
  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let candidate = path.join(outDir, safePath === '/' ? 'index.html' : safePath);

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }

  // Next.js static export creates <route>.html or <route>/index.html
  const htmlCandidate = `${candidate}.html`;
  if (fs.existsSync(htmlCandidate) && fs.statSync(htmlCandidate).isFile()) {
    return htmlCandidate;
  }

  const indexCandidate = path.join(candidate, 'index.html');
  if (fs.existsSync(indexCandidate) && fs.statSync(indexCandidate).isFile()) {
    return indexCandidate;
  }

  // Fallback to root index.html for client-side routing
  return path.join(outDir, 'index.html');
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const outDir = path.join(__dirname, '..', 'out');
    if (!fs.existsSync(outDir)) {
      reject(new Error(`Static build directory not found at ${outDir}. Run "npm run build" first.`));
      return;
    }

    const server = http.createServer((req, res) => {
      try {
        const filePath = resolveOutPath(outDir, req.url);
        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';

        fs.readFile(filePath, (err, data) => {
          if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
          }
          res.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
          });
          res.end(data);
        });
      } catch {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal server error');
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      serverPort = typeof addr === 'object' && addr ? addr.port : 0;
      staticServer = server;
      resolve(`http://127.0.0.1:${serverPort}`);
    });
  });
}

function sendShortcut(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('kirana:shortcut', action);
  }
}

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'New Bill (POS)',
          accelerator: 'F1',
          click: () => sendShortcut('new-bill'),
        },
        {
          label: 'Scan Barcode',
          accelerator: 'CmdOrCtrl+B',
          click: () => sendShortcut('navigate:/scan'),
        },
        {
          label: 'Print Receipt / Page',
          accelerator: 'CmdOrCtrl+P',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.print({ silent: false, printBackground: true });
            }
          },
        },
        { type: 'separator' },
        { role: 'quit', label: 'Exit KiranaAssist' },
      ],
    },
    {
      label: 'Navigate',
      submenu: [
        {
          label: 'Dashboard',
          accelerator: 'CmdOrCtrl+1',
          click: () => sendShortcut('navigate:/'),
        },
        {
          label: 'Inventory Ledger',
          accelerator: 'CmdOrCtrl+2',
          click: () => sendShortcut('navigate:/inventory'),
        },
        {
          label: 'Purchases & Suppliers',
          accelerator: 'CmdOrCtrl+3',
          click: () => sendShortcut('navigate:/purchases'),
        },
        {
          label: 'Executive Portal',
          accelerator: 'CmdOrCtrl+4',
          click: () => sendShortcut('navigate:/portal'),
        },
        {
          label: 'WhatsApp Deals',
          accelerator: 'CmdOrCtrl+5',
          click: () => sendShortcut('navigate:/deal-generator'),
        },
        {
          label: 'Settings',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendShortcut('navigate:/settings'),
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(IS_DEV ? [{ role: 'toggleDevTools' }] : []),
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray(iconPath) {
  try {
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) return;
    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip('KiranaAssist Desktop POS');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: 'Open KiranaAssist',
          click: () => {
            if (mainWindow) {
              if (mainWindow.isMinimized()) mainWindow.restore();
              mainWindow.show();
              mainWindow.focus();
            }
          },
        },
        {
          label: 'New Bill (F1)',
          click: () => {
            if (mainWindow) {
              mainWindow.show();
              mainWindow.focus();
              sendShortcut('new-bill');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Quit',
          click: () => app.quit(),
        },
      ])
    );
    tray.on('double-click', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch {
    // Tray is optional
  }
}

async function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  const state = loadWindowState();

  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1024,
    minHeight: 680,
    title: 'KiranaAssist — Smart Store POS & Inventory',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0f172a',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (state.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.on('close', () => saveWindowState(mainWindow));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Open external URLs (WhatsApp, docs, etc.) in default OS browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:') || url.startsWith(DEV_URL)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  const targetUrl = IS_DEV ? DEV_URL : await startStaticServer();
  await mainWindow.loadURL(targetUrl);

  buildMenu();
  if (fs.existsSync(iconPath)) {
    createTray(iconPath);
  }
}

// Single-instance lock so shopkeepers don't open duplicate POS windows
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    ipcMain.handle('kirana:get-info', () => ({
      version: app.getVersion(),
      platform: process.platform,
    }));

    ipcMain.handle('kirana:print-receipt', async () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: 'Window unavailable' };
      }
      return new Promise((resolve) => {
        mainWindow.webContents.print(
          { silent: false, printBackground: true },
          (success, failureReason) => {
            resolve(success ? { ok: true } : { ok: false, error: failureReason || 'Cancelled' });
          }
        );
      });
    });

    createWindow().catch((err) => {
      console.error('Failed to start KiranaAssist Desktop:', err);
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (staticServer) {
      staticServer.close();
      staticServer = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}
