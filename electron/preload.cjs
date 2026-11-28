const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('desktopEnv', {
  isElectron: true,
  platform: process.platform,
  version: '2.5.0',
});
