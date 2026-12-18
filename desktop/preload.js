const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('omnidesk', {
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (partial) => ipcRenderer.invoke('save-config', partial),
  setUnattendedPassword: (password) => ipcRenderer.invoke('set-unattended-password', password),
  clearUnattendedPassword: () => ipcRenderer.invoke('clear-unattended-password'),
  verifyChallenge: (payload) => ipcRenderer.invoke('verify-challenge', payload),
  sha256: (text) => ipcRenderer.invoke('sha256', text),

  getDisplays: () => ipcRenderer.invoke('get-displays'),
  setActiveDisplay: (displayId) => ipcRenderer.invoke('set-active-display', displayId),
  injectInput: (ev) => ipcRenderer.send('inject-input', ev),
  releaseAllInputs: () => ipcRenderer.send('release-all-inputs'),
  setSessionActive: (active) => ipcRenderer.send('set-session-active', Boolean(active)),

  getMacPermissions: () => ipcRenderer.invoke('get-mac-permissions'),
  openMacSettings: (pane) => ipcRenderer.invoke('open-mac-settings', pane),

  readClipboard: () => ipcRenderer.invoke('clipboard-read'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard-write', text),

  saveIncomingFileChunk: (chunk) => ipcRenderer.invoke('save-incoming-file-chunk', chunk),
  openDownloadsFolder: () => ipcRenderer.invoke('open-downloads-folder'),
  showNotification: (title, body) => ipcRenderer.send('show-notification', { title, body })
});
