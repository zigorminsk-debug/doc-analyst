'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const api = {
  pickFolder: () => ipcRenderer.invoke('dlg:pickFolder'),
  scanFolder: (folderPath) => ipcRenderer.invoke('scan:folder', { folderPath }),
  runAnalysis: (payload) => ipcRenderer.invoke('analyze:run', payload),
  compareDocs: (payload) => ipcRenderer.invoke('compare:run', payload),
  readDocument: (path) => ipcRenderer.invoke('read:document', { path }),
  openFolder: (path) => ipcRenderer.invoke('open:folder', { path }),
  openDocument: (path) => ipcRenderer.invoke('open:document', { path }),
  getAppInfo: () => ipcRenderer.invoke('info:get')
};

contextBridge.exposeInMainWorld('api', api);
