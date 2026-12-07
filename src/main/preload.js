const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('disk', {
  getSystemFreeSpace: () => ipcRenderer.invoke('volume:system-free'),
  chooseFile: () => ipcRenderer.invoke('scan:choose', 'file'),
  chooseFolder: () => ipcRenderer.invoke('scan:choose', 'folder'),
  cancel: () => ipcRenderer.invoke('scan:cancel'),
  onUpdate: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('scan:update', listener);
    return () => ipcRenderer.removeListener('scan:update', listener);
  },
});
