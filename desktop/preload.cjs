const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orionDesktop', {
  quit: () => ipcRenderer.send('quit'),
  fullscreen: () => ipcRenderer.send('fullscreen'),
});
