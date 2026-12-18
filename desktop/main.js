const {
  app,
  BrowserWindow,
  ipcMain,
  desktopCapturer,
  screen,
  clipboard,
  shell,
  systemPreferences,
  powerSaveBlocker,
  Tray,
  Menu,
  Notification,
  nativeImage
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { NativeInputEngine } = require('./input/native-input');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

process.on('uncaughtException', (err) => {
  console.error('[OmniDesk] Uncaught exception:', err);
});

let mainWindow = null;
let tray = null;
let isQuitting = false;
let sleepBlockerId = null;
const inputEngine = new NativeInputEngine();
const incomingFiles = new Map(); // transferId -> { filePath, fd, received, total, updatedAt }

let activeDisplayId = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'omnidesk-config.json');
}

function loadConfig() {
  const configPath = getConfigPath();
  let cfg = {};
  try {
    if (fs.existsSync(configPath)) {
      cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch {
    cfg = {};
  }

  let changed = false;
  if (!cfg.deviceId || !/^\d{9}$/.test(cfg.deviceId)) {
    cfg.deviceId = String(crypto.randomInt(100000000, 999999999));
    changed = true;
  }
  if (!cfg.hostSecret) {
    cfg.hostSecret = crypto.randomBytes(24).toString('hex');
    changed = true;
  }
  if (!cfg.serverUrl) {
    cfg.serverUrl = process.env.OMNIDESK_SERVER || 'http://localhost:3080';
    changed = true;
  }
  if (typeof cfg.requireApproval !== 'boolean') {
    cfg.requireApproval = false;
    changed = true;
  }
  if (!Array.isArray(cfg.recents)) {
    cfg.recents = [];
    changed = true;
  }

  if (changed) saveConfig(cfg);
  return cfg;
}

function saveConfig(cfg) {
  const configPath = getConfigPath();
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function getActiveDisplayBounds() {
  const allDisplays = screen.getAllDisplays();
  const target = allDisplays.find((d) => String(d.id) === String(activeDisplayId)) || screen.getPrimaryDisplay();
  if (!target) {
    return { x: 0, y: 0, width: 1920, height: 1080 };
  }
  if (process.platform === 'darwin') {
    return target.bounds;
  }
  return screen.dipToScreenRect(null, target.bounds);
}

function cleanupStaleFileHandles(maxAgeMs = 10 * 60 * 1000) {
  const now = Date.now();
  for (const [id, entry] of incomingFiles.entries()) {
    if (maxAgeMs === 0 || now - entry.updatedAt > maxAgeMs) {
      try { fs.closeSync(entry.fd); } catch {}
      incomingFiles.delete(id);
    }
  }
}

setInterval(() => cleanupStaleFileHandles(), 120_000).unref();

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 920,
    minHeight: 640,
    title: 'OmniDesk — Remote PC Control',
    backgroundColor: '#0b0f17',
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false // Keep WebRTC + relay frames smooth even when minimized/unfocused!
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[OmniDesk] Renderer process gone:', details.reason);
    inputEngine.releaseAll(getActiveDisplayBounds());
    if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    }
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  if (!fs.existsSync(iconPath)) return;
  try {
    const img = nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 });
    tray = new Tray(img);
    tray.setToolTip('OmniDesk Remote Control');
    const menu = Menu.buildFromTemplate([
      { label: 'Open OmniDesk', click: () => { mainWindow?.show(); mainWindow?.focus(); } },
      { type: 'separator' },
      {
        label: 'Quit OmniDesk',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ]);
    tray.setContextMenu(menu);
    tray.on('double-click', () => {
      mainWindow?.show();
      mainWindow?.focus();
    });
  } catch {
    tray = null;
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  loadConfig();
  createWindow();
  createTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else mainWindow?.show();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  inputEngine.releaseAll(getActiveDisplayBounds());
  cleanupStaleFileHandles(0);
  if (sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId)) {
    powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC Handlers
ipcMain.handle('get-app-info', () => ({
  hostname: os.hostname(),
  platform: process.platform,
  arch: process.arch,
  version: app.getVersion(),
  inputStatus: inputEngine.getStatus()
}));

ipcMain.handle('get-config', () => {
  const cfg = loadConfig();
  return {
    deviceId: cfg.deviceId,
    hostSecret: cfg.hostSecret,
    serverUrl: cfg.serverUrl,
    requireApproval: cfg.requireApproval,
    hasUnattendedPassword: Boolean(cfg.unattendedHash && cfg.unattendedSalt),
    unattendedSalt: cfg.unattendedSalt || null,
    recents: cfg.recents || []
  };
});

ipcMain.handle('save-config', (_e, partial) => {
  const cfg = loadConfig();
  const next = { ...cfg };
  if (typeof partial.serverUrl === 'string' && partial.serverUrl.trim()) {
    next.serverUrl = partial.serverUrl.trim().replace(/\/+$/, '');
  }
  if (typeof partial.requireApproval === 'boolean') {
    next.requireApproval = partial.requireApproval;
  }
  if (Array.isArray(partial.recents)) {
    next.recents = partial.recents.slice(0, 10);
  }
  if (typeof partial.deviceId === 'string' && /^\d{9}$/.test(partial.deviceId)) {
    next.deviceId = partial.deviceId;
  }
  saveConfig(next);
  return { ok: true };
});

ipcMain.handle('set-unattended-password', (_e, password) => {
  const clean = String(password || '');
  if (clean.length < 4) {
    return { ok: false, error: 'Password must be at least 4 characters.' };
  }
  const cfg = loadConfig();
  const salt = crypto.randomBytes(16).toString('hex');
  cfg.unattendedSalt = salt;
  cfg.unattendedHash = sha256Hex(`${salt}:${clean}`);
  saveConfig(cfg);
  return { ok: true, unattendedSalt: salt };
});

ipcMain.handle('clear-unattended-password', () => {
  const cfg = loadConfig();
  delete cfg.unattendedSalt;
  delete cfg.unattendedHash;
  saveConfig(cfg);
  return { ok: true };
});

ipcMain.handle('sha256', (_e, text) => sha256Hex(text));

ipcMain.handle('verify-challenge', (_e, { nonce, currentPin, pinProof, unattendedProof }) => {
  const cfg = loadConfig();
  if (currentPin) {
    const expectedPinProof = sha256Hex(`${nonce}:${currentPin}`);
    if (pinProof && pinProof === expectedPinProof) {
      return { ok: true, method: 'pin' };
    }
  }
  if (cfg.unattendedHash && unattendedProof) {
    const expectedUnattendedProof = sha256Hex(`${nonce}:${cfg.unattendedHash}`);
    if (unattendedProof === expectedUnattendedProof) {
      return { ok: true, method: 'unattended' };
    }
  }
  return { ok: false };
});

ipcMain.handle('get-displays', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 240, height: 135 }
  });
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();

  const mapped = sources.map((src, idx) => {
    const matched = displays.find((d) => String(d.id) === String(src.display_id)) || displays[idx] || primary;
    return {
      sourceId: src.id,
      displayId: String(matched?.id ?? idx),
      name: src.name || `Display ${idx + 1}`,
      bounds: matched?.bounds || { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor: matched?.scaleFactor || 1,
      isPrimary: matched?.id === primary.id
    };
  });

  if (!activeDisplayId && mapped.length) {
    const prim = mapped.find((m) => m.isPrimary) || mapped[0];
    activeDisplayId = prim.displayId;
  }

  return { displays: mapped, activeDisplayId };
});

ipcMain.handle('set-active-display', (_e, displayId) => {
  activeDisplayId = String(displayId);
  return { ok: true, activeDisplayId };
});

ipcMain.on('inject-input', (_e, ev) => {
  const bounds = getActiveDisplayBounds();
  inputEngine.handleEvent(ev, bounds);
});

ipcMain.on('release-all-inputs', () => {
  inputEngine.releaseAll(getActiveDisplayBounds());
});

ipcMain.on('set-session-active', (_e, active) => {
  if (active) {
    if (sleepBlockerId === null || !powerSaveBlocker.isStarted(sleepBlockerId)) {
      sleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    }
  } else if (sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId)) {
    powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
});

ipcMain.handle('get-mac-permissions', () => {
  if (process.platform !== 'darwin') {
    return { isMac: false, screen: 'granted', accessibility: true };
  }
  let screenStatus = 'unknown';
  try {
    screenStatus = systemPreferences.getMediaAccessStatus('screen');
  } catch {
    screenStatus = 'unknown';
  }
  return {
    isMac: true,
    screen: screenStatus,
    accessibility: inputEngine.isAccessibilityGranted()
  };
});

ipcMain.handle('open-mac-settings', async (_e, pane) => {
  if (process.platform !== 'darwin') return false;
  if (pane === 'screen') {
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
    return true;
  }
  if (pane === 'accessibility') {
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
    return true;
  }
  return false;
});

ipcMain.handle('clipboard-read', () => clipboard.readText());
ipcMain.handle('clipboard-write', (_e, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

ipcMain.handle('save-incoming-file-chunk', (_e, chunk) => {
  const { transferId, name, index, total, data } = chunk;
  const downloadsDir = path.join(app.getPath('downloads'), 'OmniDesk');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const safeName = path.basename(String(name || 'received_file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  let entry = incomingFiles.get(transferId);

  if (!entry) {
    let targetPath = path.join(downloadsDir, safeName);
    if (fs.existsSync(targetPath)) {
      const ext = path.extname(safeName);
      const base = path.basename(safeName, ext);
      targetPath = path.join(downloadsDir, `${base}-${Date.now()}${ext}`);
    }
    const fd = fs.openSync(targetPath, 'w');
    entry = { filePath: targetPath, fd, received: 0, total, updatedAt: Date.now() };
    incomingFiles.set(transferId, entry);
  }

  const buf = Buffer.from(data, 'base64');
  fs.writeSync(entry.fd, buf);
  entry.received += 1;
  entry.updatedAt = Date.now();

  if (index + 1 >= total || entry.received >= total) {
    fs.closeSync(entry.fd);
    incomingFiles.delete(transferId);
    return { done: true, filePath: entry.filePath };
  }
  return { done: false, received: entry.received, total };
});

ipcMain.handle('open-downloads-folder', async () => {
  const downloadsDir = path.join(app.getPath('downloads'), 'OmniDesk');
  fs.mkdirSync(downloadsDir, { recursive: true });
  await shell.openPath(downloadsDir);
  return downloadsDir;
});

ipcMain.on('show-notification', (_e, { title, body }) => {
  if (Notification.isSupported()) {
    new Notification({ title, body }).show();
  }
});
