const { contextBridge, ipcRenderer } = require('electron');
const path = require('path');

contextBridge.exposeInMainWorld('cuttlefish', {
  // path the renderer attaches as each webview's guest preload (must be a file:// URL)
  guestPreload: 'file://' + path.join(__dirname, 'notify-preload.js'),

  getState: () => ipcRenderer.invoke('get-state'),
  saveState: (state) => ipcRenderer.invoke('save-state', state),
  getCatalog: () => ipcRenderer.invoke('get-catalog'),
  setBadge: (count) => ipcRenderer.invoke('set-badge', count),

  syncSettings: (policy) => ipcRenderer.send('settings:sync', policy),
  registerView: (webContentsId, appId) => ipcRenderer.send('view:register', { webContentsId, appId }),
  setLoginItem: (open) => ipcRenderer.send('login-item:set', open),

  onShortcut: (cb) => ipcRenderer.on('shortcut', (_e, name, arg) => cb(name, arg)),
  onNotifLog: (cb) => ipcRenderer.on('notif:log', (_e, entry) => cb(entry)),
  onNotifActivate: (cb) => ipcRenderer.on('notif:activate', (_e, appId) => cb(appId))
});
