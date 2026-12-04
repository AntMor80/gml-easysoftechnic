// Puente seguro entre la web (ventana) y el proceso principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gmlDesktop', {
  getLicense: () => ipcRenderer.invoke('license:get'),
  activate: (key) => ipcRenderer.invoke('license:activate', key),
  deactivate: () => ipcRenderer.invoke('license:deactivate'),
  refresh: () => ipcRenderer.invoke('license:refresh'),
  openShop: () => ipcRenderer.invoke('shop:open'),
  fetchCatastro: (url) => ipcRenderer.invoke('catastro:fetch', url),
  fetchCatastroImage: (url) => ipcRenderer.invoke('catastro:image', url),
  fetchWms: (url, asImage) => ipcRenderer.invoke('wms:fetch', url, asImage),
  onLicenseChanged: (cb) => ipcRenderer.on('license:changed', (_e, lic) => cb(lic)),
  onShowLicense: (cb) => ipcRenderer.on('license:show', () => cb()),
  onShowHelp: (cb) => ipcRenderer.on('help:show', () => cb()),
});
