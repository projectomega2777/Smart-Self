const { app, BrowserWindow, Menu, Tray, ipcMain, shell, nativeImage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');
const { autoUpdater } = require('electron-updater');
const sherpaVoice = require('./sherpa-voice.cjs');

const IS_DEV = Boolean(process.env.ELECTRON_DEV_URL);
const DEV_URL = process.env.ELECTRON_DEV_URL || 'http://localhost:3000';

let mainWindow = null;
let liveCounterWindow = null;
let tray = null;
let staticServer = null;
let serverPort = null;
let activeVoiceProc = null;
let updateStatus = { state: 'idle' };

function broadcastUpdateStatus(nextStatus) {
  updateStatus = nextStatus;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('smartself:update-status', updateStatus);
  }
}

function setupAutoUpdater() {
  if (!app.isPackaged) {
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    broadcastUpdateStatus({ state: 'checking' });
  });

  autoUpdater.on('update-available', (info) => {
    broadcastUpdateStatus({
      state: 'available',
      version: info?.version,
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    broadcastUpdateStatus({
      state: 'not-available',
      version: info?.version,
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    broadcastUpdateStatus({
      state: 'downloading',
      percent: Math.round(progress?.percent || 0),
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    broadcastUpdateStatus({
      state: 'downloaded',
      version: info?.version,
    });
  });

  autoUpdater.on('error', (err) => {
    broadcastUpdateStatus({
      state: 'error',
      message: err?.message || 'Update check failed',
    });
  });
}

async function checkForAppUpdates() {
  if (!app.isPackaged) {
    return { ok: false, reason: 'not-packaged' };
  }
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Update check failed';
    broadcastUpdateStatus({ state: 'error', message });
    return { ok: false, error: message };
  }
}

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
    mainWindow.webContents.send('smartself:shortcut', action);
  }
}

function registerKeyboardShortcuts(win) {
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;

    if (input.key === 'F1') {
      event.preventDefault();
      sendShortcut('new-bill');
    } else if (input.key === 'F3') {
      event.preventDefault();
      void openLiveCounterWindow();
    } else if (input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    } else if (ctrl && input.key.toLowerCase() === 'b') {
      event.preventDefault();
      sendShortcut('navigate:/scan');
    } else if (ctrl && input.key.toLowerCase() === 'p') {
      event.preventDefault();
      win.webContents.print({ silent: false, printBackground: true });
    } else if (ctrl && input.key.toLowerCase() === 'r') {
      event.preventDefault();
      win.webContents.reload();
    } else if (ctrl && input.key === '1') {
      event.preventDefault();
      sendShortcut('navigate:/');
    } else if (ctrl && input.key === '2') {
      event.preventDefault();
      sendShortcut('navigate:/inventory');
    } else if (ctrl && input.key === '3') {
      event.preventDefault();
      sendShortcut('navigate:/purchases');
    } else if (ctrl && input.key === '4') {
      event.preventDefault();
      sendShortcut('navigate:/portal');
    } else if (ctrl && input.key === '5') {
      event.preventDefault();
      sendShortcut('navigate:/deal-generator');
    } else if (ctrl && input.key === ',') {
      event.preventDefault();
      sendShortcut('navigate:/settings');
    }
  });
}

function createTray(iconPath) {
  try {
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) return;
    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip('Smart Self Desktop POS');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: 'Open Smart Self',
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
    title: 'Smart Self POS',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#1E3A8A',
      symbolColor: '#ffffff',
      height: 34,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  Menu.setApplicationMenu(null);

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

  registerKeyboardShortcuts(mainWindow);
  if (fs.existsSync(iconPath)) {
    createTray(iconPath);
  }
}

async function openLiveCounterWindow() {
  if (liveCounterWindow && !liveCounterWindow.isDestroyed()) {
    if (liveCounterWindow.isMinimized()) liveCounterWindow.restore();
    liveCounterWindow.show();
    liveCounterWindow.focus();
    return { ok: true };
  }

  const iconPath = path.join(__dirname, 'icon.png');
  const baseUrl = IS_DEV
    ? DEV_URL
    : serverPort
      ? `http://127.0.0.1:${serverPort}`
      : await startStaticServer(path.join(__dirname, '..', 'out'));

  liveCounterWindow = new BrowserWindow({
    width: 980,
    height: 740,
    minWidth: 520,
    minHeight: 480,
    title: 'Smart Self — Live Counter',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  liveCounterWindow.on('closed', () => {
    liveCounterWindow = null;
  });

  await liveCounterWindow.loadURL(`${baseUrl}/counter?popout=1`);
  return { ok: true };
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
    // Grant microphone, camera, and notification permissions for POS scanner & voice input
    if (session.defaultSession) {
      session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
        callback(permission === 'media' || permission === 'notifications');
      });
      session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
        return permission === 'media' || permission === 'notifications';
      });
    }

    ipcMain.handle('smartself:get-info', () => ({
      version: app.getVersion(),
      platform: process.platform,
      isPackaged: app.isPackaged,
    }));

    ipcMain.handle('smartself:check-for-updates', () => checkForAppUpdates());

    ipcMain.handle('smartself:get-update-status', () => updateStatus);

    ipcMain.handle('smartself:install-update', () => {
      if (!app.isPackaged || updateStatus.state !== 'downloaded') {
        return { ok: false };
      }
      setImmediate(() => autoUpdater.quitAndInstall());
      return { ok: true };
    });

    ipcMain.handle('smartself:open-live-counter', () => openLiveCounterWindow());

    ipcMain.handle('smartself:set-always-on-top', (event, enabled) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) {
        win.setAlwaysOnTop(Boolean(enabled));
        return { ok: true };
      }
      return { ok: false };
    });

    ipcMain.handle('smartself:voice-stop', () => {
      if (activeVoiceProc) {
        try {
          activeVoiceProc.kill();
        } catch {
          // Ignore kill errors
        }
        activeVoiceProc = null;
      }
      return { ok: true };
    });

    ipcMain.handle('smartself:voice-listen', async (_event, lang, rawHints) => {
      if (sherpaVoice.hasBundledModel()) {
        const sherpaRes = await sherpaVoice.recognizeWithSherpa(4500);
        if (sherpaRes && (sherpaRes.ok || sherpaRes.error === 'no-speech')) {
          return sherpaRes;
        }
      }

      if (process.platform !== 'win32') {
        return { ok: false, error: 'unsupported' };
      }

      if (activeVoiceProc) {
        try {
          activeVoiceProc.kill();
        } catch {
          // Ignore
        }
        activeVoiceProc = null;
      }

      const requestedLang = typeof lang === 'string' && lang.trim() ? lang.trim() : 'en-IN';
      const sanitizedHints = Array.isArray(rawHints)
        ? Array.from(
            new Set(
              rawHints
                .flatMap((h) => {
                  const clean = String(h || '')
                    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
                    .trim();
                  if (!clean) return [];
                  const words = clean.split(/\s+/).filter((w) => w.length >= 2);
                  return [clean, ...words];
                })
                .slice(0, 120)
            )
          )
        : [];

      const defaultKiranaWords = [
        'milk', 'dudh', 'atta', 'flour', 'rice', 'chawal', 'sugar', 'chini',
        'salt', 'namak', 'oil', 'tel', 'tea', 'chai', 'coffee', 'biscuit',
        'soap', 'maggi', 'noodles', 'butter', 'bread', 'dal', 'paneer',
        'curd', 'dahi', 'ghee', 'chips', 'masala', 'shampoo', 'toothpaste',
        'water', 'juice', 'chocolate', 'parle', 'amul', 'tata', 'fortune',
      ];
      const productList = Array.from(new Set([...sanitizedHints, ...defaultKiranaWords]));
      const psProductArray = productList
        .map((w) => `'${w.replace(/'/g, "''")}'`)
        .join(',');

      const psScript = [
        'Add-Type -AssemblyName System.Speech;',
        '$OutputEncoding = [System.Text.Encoding]::UTF8;',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
        'try {',
        '  $installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers();',
        '  $match = $installed | Where-Object { $_.Culture.Name -eq "' + requestedLang.replace(/[^a-zA-Z0-9-]/g, '') + '" } | Select-Object -First 1;',
        '  if (-not $match) { $match = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq "en" } | Select-Object -First 1; }',
        '  $rec = if ($match) { New-Object System.Speech.Recognition.SpeechRecognitionEngine($match) } else { New-Object System.Speech.Recognition.SpeechRecognitionEngine };',
        '  $rec.SetInputToDefaultAudioDevice();',
        '  $nums = New-Object System.Speech.Recognition.Choices;',
        '  $nums.Add([string[]]@("half","quarter","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve","fifteen","twenty","twenty five","thirty","forty","fifty","hundred","1","2","3","4","5","6","7","8","9","10","12","15","20","25","30","50","100","200","500"));',
        '  $units = New-Object System.Speech.Recognition.Choices;',
        '  $units.Add([string[]]@("kg","kilo","kilogram","gram","grams","g","litre","liter","lit","ml","pack","packet","packets","piece","pieces","pcs","bottle","box","dozen","rupees","rs"));',
        '  $prods = New-Object System.Speech.Recognition.Choices;',
        `  $prods.Add([string[]]@(${psProductArray}));`,
        '  $cmds = New-Object System.Speech.Recognition.Choices;',
        '  $cmds.Add([string[]]@("clear","undo","checkout","done","cancel","cash","upi","pay"));',
        '  $gb1 = New-Object System.Speech.Recognition.GrammarBuilder; $gb1.Append($nums); $gb1.Append($units); $gb1.Append($prods);',
        '  $gb2 = New-Object System.Speech.Recognition.GrammarBuilder; $gb2.Append($nums); $gb2.Append($prods);',
        '  $gb3 = New-Object System.Speech.Recognition.GrammarBuilder; $gb3.Append($prods); $gb3.Append($nums);',
        '  $gb4 = New-Object System.Speech.Recognition.GrammarBuilder($prods);',
        '  $gb5 = New-Object System.Speech.Recognition.GrammarBuilder($cmds);',
        '  $root = New-Object System.Speech.Recognition.Choices($gb1, $gb2, $gb3, $gb4, $gb5);',
        '  $gram = New-Object System.Speech.Recognition.Grammar($root);',
        '  $gram.Weight = 1.0;',
        '  $rec.LoadGrammar($gram);',
        '  $rec.InitialSilenceTimeout = [TimeSpan]::FromSeconds(6);',
        '  $rec.EndSilenceTimeout = [TimeSpan]::FromSeconds(1.0);',
        '  $res = $rec.Recognize([TimeSpan]::FromSeconds(10));',
        '  if ($res -and $res.Text -and $res.Confidence -ge 0.42) {',
        '    @{ ok = $true; transcript = $res.Text; confidence = [Math]::Round($res.Confidence, 3) } | ConvertTo-Json -Compress',
        '  } else {',
        '    @{ ok = $false; error = "no-speech" } | ConvertTo-Json -Compress',
        '  }',
        '  $rec.Dispose()',
        '} catch {',
        '  @{ ok = $false; error = "audio-capture"; message = $_.Exception.Message } | ConvertTo-Json -Compress',
        '}',
      ].join(' ');

      return new Promise((resolve) => {
        const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
          windowsHide: true,
        });
        activeVoiceProc = proc;

        let stdout = '';
        let settled = false;

        const finish = (result) => {
          if (settled) return;
          settled = true;
          if (activeVoiceProc === proc) activeVoiceProc = null;
          resolve(result);
        };

        proc.stdout.on('data', (chunk) => {
          stdout += chunk.toString('utf8');
        });

        proc.on('error', () => {
          finish({ ok: false, error: 'audio-capture' });
        });

        proc.on('close', (code) => {
          if (code === null) {
            finish({ ok: false, error: 'aborted' });
            return;
          }
          try {
            const parsed = JSON.parse(stdout.trim());
            finish(parsed);
          } catch {
            finish({ ok: false, error: 'no-speech' });
          }
        });
      });
    });

    ipcMain.handle('smartself:print-receipt', async () => {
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

    setupAutoUpdater();

    createWindow()
      .then(() => {
        if (app.isPackaged) {
          setTimeout(() => {
            checkForAppUpdates();
          }, 5000);
        }
      })
      .catch((err) => {
        console.error('Failed to start Smart Self Desktop:', err);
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
