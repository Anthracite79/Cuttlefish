const { app, BrowserWindow, ipcMain, Menu, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const { mayNotify } = require('./notify-policy');

const STATE_FILE = path.join(app.getPath('userData'), 'kraken.json');

let mainWindow = null;

// Runtime mirror of renderer state that the main process needs for notification policy.
// Pushed from the renderer on every change via 'settings:sync'.
let policy = { dnd: false, dndSchedule: { enabled: false, from: '22:00', to: '08:00' }, apps: {} };
const viewToApp = new Map(); // guest webContents.id -> appId

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return null; }
}
function writeState(state) {
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE); // atomic: never leave a half-written state file
}

// --- Browser identity: present as real Google Chrome (string UA + client hints) ---
function cleanUA() {
  const me = app.getName().replace(/[^A-Za-z0-9]/g, ''); // strip our own token whatever the app is named
  return app.userAgentFallback
    .replace(new RegExp(' ' + me + '\\/[^ ]+', 'i'), '')
    .replace(/ Electron\/[^ ]+/i, '');
}
function chromeClientHints() {
  const major = (cleanUA().match(/Chrome\/(\d+)/) || [, '126'])[1];
  const full = (cleanUA().match(/Chrome\/([\d.]+)/) || [, '126.0.0.0'])[1];
  return {
    'sec-ch-ua': `"Not/A)Brand";v="8", "Chromium";v="${major}", "Google Chrome";v="${major}"`,
    'sec-ch-ua-full-version-list': `"Not/A)Brand";v="8.0.0.0", "Chromium";v="${full}", "Google Chrome";v="${full}"`,
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"macOS"'
  };
}

// --- IPC ---
ipcMain.handle('get-state', () => readState());
ipcMain.handle('save-state', (_e, state) => { writeState(state); return true; });
ipcMain.handle('get-catalog', () => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf8')); }
  catch { return []; }
});
ipcMain.handle('set-badge', (_e, count) => { app.setBadgeCount(count > 0 ? count : 0); return true; });
ipcMain.on('settings:sync', (_e, p) => { policy = p; });
ipcMain.on('view:register', (_e, { webContentsId, appId }) => { viewToApp.set(webContentsId, appId); });
ipcMain.on('login-item:set', (_e, open) => { app.setLoginItemSettings({ openAtLogin: !!open }); });

// Guest preload calls this for every web notification an app tries to fire.
ipcMain.handle('notif:show', (e, payload) => {
  const appId = viewToApp.get(e.sender.id) || null;
  const verdict = appId ? mayNotify(appId, policy) : { show: true, sound: true };
  if (mainWindow) mainWindow.webContents.send('notif:log', { ...payload, appId, shown: verdict.show, time: Date.now() });
  if (verdict.show && Notification.isSupported()) {
    const n = new Notification({ title: payload.title || '', body: payload.body || '', silent: !verdict.sound });
    n.on('click', () => {
      if (mainWindow) { mainWindow.show(); mainWindow.focus(); mainWindow.webContents.send('notif:activate', appId); }
    });
    n.show();
  }
  return { shown: verdict.show };
});

// --- Webview hardening + identity ---
app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() !== 'webview') return;
  contents.setUserAgent(cleanUA());
  const allow = new Set(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock']);
  contents.session.setPermissionRequestHandler((_wc, perm, cb) => cb(allow.has(perm)));
  const hints = chromeClientHints();
  contents.session.webRequest.onBeforeSendHeaders((details, cb) => {
    const h = details.requestHeaders;
    for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k];
    Object.assign(h, hints);
    cb({ requestHeaders: h });
  });
  contents.setWindowOpenHandler(() => ({ action: 'allow' })); // OAuth/compose popups stay in-app
});

// --- App menu: gives every shortcut an app-wide accelerator that reaches the renderer
//     even while a web app has keyboard focus. ---
function send(name, arg) { if (mainWindow) mainWindow.webContents.send('shortcut', name, arg); }
function buildMenu() {
  const switchItems = [];
  for (let i = 1; i <= 9; i++) switchItems.push({ label: `App ${i}`, accelerator: `CmdOrCtrl+${i}`, click: () => send('switch', i - 1) });
  const template = [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'Add App…', accelerator: 'CmdOrCtrl+T', click: () => send('add') },
        { label: 'Close App', accelerator: 'CmdOrCtrl+W', click: () => send('close-app') },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => send('settings') }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Command Palette…', accelerator: 'CmdOrCtrl+K', click: () => send('palette') },
        { label: 'Find in Page…', accelerator: 'CmdOrCtrl+F', click: () => send('find') },
        { label: 'Reload App', accelerator: 'CmdOrCtrl+R', click: () => send('reload') },
        { label: 'Notifications', accelerator: 'CmdOrCtrl+Shift+N', click: () => send('notif-center') },
        { label: 'Toggle Do Not Disturb', accelerator: 'CmdOrCtrl+Shift+D', click: () => send('toggle-dnd') },
        { label: 'Toggle Sidebar Labels', accelerator: 'CmdOrCtrl+Shift+L', click: () => send('toggle-labels') },
        { type: 'separator' },
        { label: 'Next App', accelerator: 'CmdOrCtrl+Alt+Down', click: () => send('next') },
        { label: 'Previous App', accelerator: 'CmdOrCtrl+Alt+Up', click: () => send('prev') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    { label: 'Apps', submenu: switchItems },
    { role: 'windowMenu' }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320, height: 860, minWidth: 800, minHeight: 520,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#16161a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,            // our own trusted UI; lets the host preload resolve the guest preload path
      spellcheck: true
    }
  });
  mainWindow.loadFile('index.html');
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  // One-time carry-over from the pre-rename Kraken data dir, so existing apps/settings survive.
  try {
    if (!fs.existsSync(STATE_FILE)) {
      const old = path.join(app.getPath('appData'), 'kraken', 'kraken.json');
      if (fs.existsSync(old)) { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.copyFileSync(old, STATE_FILE); }
    }
  } catch (_) { /* fresh start is fine */ }
  buildMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
