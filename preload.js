'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const api = {
  pickFolder: () => ipcRenderer.invoke('dlg:pickFolder'),
  scanFolder: (folderPath) => ipcRenderer.invoke('scan:folder', { folderPath }),
  clearCache: (folderPath) => ipcRenderer.invoke('cache:clear', { folderPath }),
  runAnalysis: (payload) => ipcRenderer.invoke('analyze:run', payload),
  compareDocs: (payload) => ipcRenderer.invoke('compare:run', payload),
  readDocument: (path) => ipcRenderer.invoke('read:document', { path }),
  openFolder: (path) => ipcRenderer.invoke('open:folder', { path }),
  openDocument: (path) => ipcRenderer.invoke('open:document', { path }),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', { url }),
  getAppInfo: () => ipcRenderer.invoke('info:get'),
  navigate: (page) => ipcRenderer.invoke('win:navigate', { page }),
  licenseStatus: () => ipcRenderer.invoke('license:status'),
  licenseVerify: (code) => ipcRenderer.invoke('license:verify', { code }),
  onProgress: (callback) => ipcRenderer.on('status:progress', (_event, payload) => {
    if (typeof callback === 'function') callback(payload);
  }),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  exportPdf: (payload) => ipcRenderer.invoke('pdf:export', payload),
  onUpdateEvent: (callback) => ipcRenderer.on('update:event', (_event, payload) => {
    if (typeof callback === 'function') callback(payload);
  })
};

contextBridge.exposeInMainWorld('api', api);
