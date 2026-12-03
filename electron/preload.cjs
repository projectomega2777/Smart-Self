const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kiranaDesktop', {
  isDesktop: true,
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke('kirana:get-info'),
  printReceipt: () => ipcRenderer.invoke('kirana:print-receipt'),
  onShortcut: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('kirana:shortcut', handler);
    return () => ipcRenderer.removeListener('kirana:shortcut', handler);
  },
});
