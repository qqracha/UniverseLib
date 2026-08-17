const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('universe', {
  getLibrary: () => ipcRenderer.invoke('library:get'),
  scan: () => ipcRenderer.invoke('library:scan'),
  onScanProgress: (callback) => {
    const handler = (_event, message) => callback(message);
    ipcRenderer.on('scan:progress', handler);
    return () => ipcRenderer.removeListener('scan:progress', handler);
  },
  chooseExe: () => ipcRenderer.invoke('dialog:choose-exe'),
  chooseFolder: () => ipcRenderer.invoke('dialog:choose-folder'),
  inspectGame: (executablePath) => ipcRenderer.invoke('game:inspect', executablePath),
  addManual: (data) => ipcRenderer.invoke('game:add-manual', data),
  acceptCandidate: (id) => ipcRenderer.invoke('candidate:accept', id),
  ignoreCandidate: (id) => ipcRenderer.invoke('candidate:ignore', id),
  addRoot: (root) => ipcRenderer.invoke('root:add', root),
  updateGame: (id, updates) => ipcRenderer.invoke('game:update', id, updates),
  removeGame: (id) => ipcRenderer.invoke('game:remove', id),
  openFolder: (id) => ipcRenderer.invoke('game:open-folder', id),
  launch: (id) => ipcRenderer.invoke('game:launch', id),
});
