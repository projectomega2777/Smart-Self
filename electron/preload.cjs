const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kiranaDesktop', {
  isDesktop: true,
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke('kirana:get-info'),
  printReceipt: () => ipcRenderer.invoke('kirana:print-receipt'),
  listenVoice: (lang) => ipcRenderer.invoke('kirana:voice-listen', lang),
  stopVoice: () => ipcRenderer.invoke('kirana:voice-stop'),
  onShortcut: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('kirana:shortcut', handler);
    return () => ipcRenderer.removeListener('kirana:shortcut', handler);
  },
  checkForUpdates: () => ipcRenderer.invoke('kirana:check-for-updates'),
  getUpdateStatus: () => ipcRenderer.invoke('kirana:get-update-status'),
  installUpdate: () => ipcRenderer.invoke('kirana:install-update'),
  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('kirana:update-status', handler);
    return () => ipcRenderer.removeListener('kirana:update-status', handler);
  },
});
