// The only bridge between the screen and the computer. Keep it small.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dj', {
  chooseFolder: () => ipcRenderer.invoke('library:chooseFolder'),
  scanFolder: (folder) => ipcRenderer.invoke('library:scan', folder),
  readFile: (file) => ipcRenderer.invoke('library:read', file),
  getTrackInfo: (key) => ipcRenderer.invoke('cache:get', key),
  setTrackInfo: (key, value) => ipcRenderer.invoke('cache:set', key, value),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  onAutomation: (handler) => ipcRenderer.on('automation:command', (_e, msg) => handler(msg)),
  automationResult: (msg) => ipcRenderer.send('automation:result', msg),
  isSmokeTest: process.argv.includes('--smoke-test'),
  smokeDone: (report) => ipcRenderer.send('smoke:done', report),
});
