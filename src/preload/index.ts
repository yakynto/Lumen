import { contextBridge, ipcRenderer } from 'electron'
import { channels, type DesktopAPI } from '../types/desktop'

const desktop: DesktopAPI = {
  status: () => ipcRenderer.invoke(channels.status),
  importFile: () => ipcRenderer.invoke(channels.importFile),
}
contextBridge.exposeInMainWorld('lumen', desktop)
