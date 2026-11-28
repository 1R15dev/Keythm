import { contextBridge, ipcRenderer } from 'electron';
import type { KeythmAPI } from '../shared/api';
const api: KeythmAPI = {
  getState: () => ipcRenderer.invoke('keythm:state'),
  subscribe: listener => {
    const handler = (_event: unknown, state: Parameters<typeof listener>[0]) => listener(state);
    ipcRenderer.on('keythm:update', handler);
    return () => ipcRenderer.removeListener('keythm:update', handler);
  },
  start: (mode, accepted) => ipcRenderer.invoke('keythm:start', mode, accepted),
  stop: () => ipcRenderer.invoke('keythm:stop'),
  protect: accepted => ipcRenderer.invoke('keythm:protect', accepted),
  setTheme: theme => ipcRenderer.invoke('keythm:theme', theme),
  deleteProfile: confirmed => ipcRenderer.invoke('keythm:delete', confirmed),
  refreshPermission: () => ipcRenderer.invoke('keythm:permission'),
  toggleOverlay: () => ipcRenderer.invoke('keythm:overlay'),
};
contextBridge.exposeInMainWorld('keythm', api);
