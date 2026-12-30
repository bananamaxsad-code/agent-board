const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopBoard', {
  pickProject: () => ipcRenderer.invoke('pick-project'),
  setTheme: (theme) => ipcRenderer.send('titlebar-theme', theme),
});
