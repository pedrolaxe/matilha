// A única ponte entre as páginas e o app. O main.mjs confere de que página vem cada chamada.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('matilha', {
  getInfo: () => ipcRenderer.invoke('app:info'),
  setAutostart: (enabled) => ipcRenderer.invoke('autostart:set', enabled),
  configure: (input) => ipcRenderer.invoke('setup:configure', input),
  finishSetup: (options) => ipcRenderer.invoke('setup:finish', options),
});
