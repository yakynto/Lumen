import { contextBridge, ipcRenderer } from 'electron'
import { overlayChannels, overlayURL, type OverlayEvent, type OverlayViewAPI } from '../types/overlay'

const view: OverlayViewAPI = {
  ready: () => ipcRenderer.send(overlayChannels.viewReady),
  command: command => ipcRenderer.invoke(overlayChannels.viewCommand, command),
  onEvent: listener => {
    const receive = (_event: Electron.IpcRendererEvent, update: OverlayEvent) => listener(update)
    ipcRenderer.on(overlayChannels.viewEvent, receive)
    return () => { ipcRenderer.removeListener(overlayChannels.viewEvent, receive) }
  },
}

if (process.isMainFrame && location.href === overlayURL) contextBridge.exposeInMainWorld('lumenOverlay', view)
