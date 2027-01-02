// A única ponte entre as páginas e o app. O main.mjs confere de que página vem cada chamada.
const { contextBridge, ipcRenderer } = require('electron');

// A página da nuvem também abre nesta janela e não comanda o computador.
if (location.protocol === 'file:' || location.hostname === '127.0.0.1') contextBridge.exposeInMainWorld('matilha', {
  getInfo: () => ipcRenderer.invoke('app:info'),
  setAutostart: (enabled) => ipcRenderer.invoke('autostart:set', enabled),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openCloud: (url) => ipcRenderer.invoke('cloud:open', url),
  configure: (input) => ipcRenderer.invoke('setup:configure', input),
  finishSetup: (options) => ipcRenderer.invoke('setup:finish', options),
});
