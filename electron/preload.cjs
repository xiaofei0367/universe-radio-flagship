const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('desktopEnv', {
  isElectron: true,
  platform: process.platform,
  version: '3.0.0',
});
