const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('smartSelfDesktop', {
  isDesktop: true,
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke('smartself:get-info'),
  printReceipt: () => ipcRenderer.invoke('smartself:print-receipt'),
  listenVoice: (lang, hints) => ipcRenderer.invoke('smartself:voice-listen', lang, hints),
  stopVoice: () => ipcRenderer.invoke('smartself:voice-stop'),
  openLiveCounterWindow: () => ipcRenderer.invoke('smartself:open-live-counter'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('smartself:set-always-on-top', enabled),
  onShortcut: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('smartself:shortcut', handler);
    return () => ipcRenderer.removeListener('smartself:shortcut', handler);
  },
  checkForUpdates: () => ipcRenderer.invoke('smartself:check-for-updates'),
  getUpdateStatus: () => ipcRenderer.invoke('smartself:get-update-status'),
  installUpdate: () => ipcRenderer.invoke('smartself:install-update'),
  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('smartself:update-status', handler);
    return () => ipcRenderer.removeListener('smartself:update-status', handler);
  },
});
