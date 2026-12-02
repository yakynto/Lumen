import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { channels, type DesktopAPI } from '../types/desktop'
import type { DropEvent, ImportProgress } from '../types/library'
import type { LikesImportProgress } from '../types/soundcloudImport'
import { zapretChannels as zapret } from '../types/zapret'

const dropListeners = new Set<(event: DropEvent) => void>()
let importing = false

document.addEventListener('drop', async event => {
  if (!event.isTrusted || !event.dataTransfer ||
      !(event.target instanceof Element) || !event.target.closest('[data-audio-drop]')) return
  event.preventDefault()
  if (importing) return
  const files = Array.from(event.dataTransfer.files)
  if (files.length === 0) return
  const paths = files.slice(0, 2000).map(file => webUtils.getPathForFile(file)).filter(Boolean)
  if (paths.length === 0) return
  importing = true
  dropListeners.forEach(listener => listener({ pending: true }))
  try {
    const result = await ipcRenderer.invoke(channels.drop, paths)
    result.failed += files.length - paths.length
    dropListeners.forEach(listener => listener({ pending: false, result }))
  } catch {
    dropListeners.forEach(listener => listener({ pending: false,
      result: { status: 'complete', imported: 0, failed: files.length } }))
  } finally {
    importing = false
  }
}, true)

const desktop: DesktopAPI = {
  zapret: {
    snapshot: () => ipcRenderer.invoke(zapret.snapshot),
    chooseFolder: () => ipcRenderer.invoke(zapret.chooseFolder),
    selectProfile: profile => ipcRenderer.invoke(zapret.selectProfile, profile),
    autoCheck: value => ipcRenderer.invoke(zapret.autoCheck, value),
    reset: () => ipcRenderer.invoke(zapret.reset),
    checkUpdates: () => ipcRenderer.invoke(zapret.checkUpdates),
    diagnose: observation => ipcRenderer.invoke(zapret.diagnose, observation),
    clearLog: () => ipcRenderer.invoke(zapret.clearLog),
    exportReport: at => ipcRenderer.invoke(zapret.exportReport, at),
    onNotice: listener => {
      const receive = (_event: Electron.IpcRendererEvent, message: string) => listener(message)
      ipcRenderer.on(zapret.notice, receive)
      return () => { ipcRenderer.removeListener(zapret.notice, receive) }
    },
  },
  importSoundCloud: (link, sounds) => ipcRenderer.invoke(channels.importSoundCloud, link, sounds),
  prepareSoundCloudPlaylist: link => ipcRenderer.invoke(channels.prepareSoundCloudPlaylist, link),
  saveSoundCloudPlaylist: (token, batch) => ipcRenderer.invoke(channels.saveSoundCloudPlaylist, token, batch),
  importSoundCloudLikes: request => ipcRenderer.invoke(channels.importSoundCloudLikes, request),
  cancelSoundCloudLikes: id => ipcRenderer.invoke(channels.cancelSoundCloudLikes, id),
  onSoundCloudLikesProgress: (id, callback) => {
    const listener = (_event: Electron.IpcRendererEvent, task: string, progress: LikesImportProgress) => {
      if (task === id) callback(progress)
    }
    ipcRenderer.on(channels.soundCloudLikesProgress, listener)
    return () => { ipcRenderer.removeListener(channels.soundCloudLikesProgress, listener) }
  },
  search: request => ipcRenderer.invoke(channels.search, request),
  cancelSearch: id => ipcRenderer.invoke(channels.cancelSearch, id),
  recommendations: mode => ipcRenderer.invoke(channels.recommendations, mode),
  hideRecommendation: key => ipcRenderer.invoke(channels.hideRecommendation, key),
  recommendationPlaybackFailed: key => ipcRenderer.invoke(channels.recommendationPlaybackFailed, key),
  openChartSource: source => ipcRenderer.invoke(channels.openChartSource, source),
  retainSoundCloud: ids => ipcRenderer.invoke(channels.retainSoundCloud, ids),
  playlistCover: id => ipcRenderer.invoke(channels.playlistCover, id),
  rescanFolders: id => ipcRenderer.invoke(channels.rescanFolders, id),
  openTrackSource: key => ipcRenderer.invoke(channels.openTrackSource, key),
  status: () => ipcRenderer.invoke(channels.status),
  settings: () => ipcRenderer.invoke(channels.settings),
  updateSettings: patch => ipcRenderer.invoke(channels.updateSettings, patch),
  transfer: (kind, direction) => ipcRenderer.invoke(channels.transfer, kind, direction),
  clearArtwork: () => ipcRenderer.invoke(channels.clearArtwork),
  providerAccess: (id, command) => ipcRenderer.invoke(channels.providerAccess, id, command),
  onLibraryChanged: listener => {
    const receive = () => listener()
    ipcRenderer.on(channels.libraryChanged, receive)
    return () => { ipcRenderer.removeListener(channels.libraryChanged, receive) }
  },
  importFile: () => ipcRenderer.invoke(channels.importFile),
  library: () => ipcRenderer.invoke(channels.library),
  updateLibrary: action => ipcRenderer.invoke(channels.updateLibrary, action),
  importFiles: () => ipcRenderer.invoke(channels.importFiles),
  importFolders: () => ipcRenderer.invoke(channels.importFolders),
  onDrop: callback => {
    dropListeners.add(callback)
    return () => { dropListeners.delete(callback) }
  },
  fullscreen: active => ipcRenderer.invoke(channels.fullscreen, active),
  audio: track => ipcRenderer.invoke(channels.audio, track),
  relocate: track => ipcRenderer.invoke(channels.relocate, track),
  cancelImport: () => ipcRenderer.invoke(channels.cancelImport),
  onImportProgress: callback => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ImportProgress) => callback(progress)
    ipcRenderer.on(channels.importProgress, listener)
    return () => { ipcRenderer.removeListener(channels.importProgress, listener) }
  },
}
if (process.isMainFrame && location.href === 'lumen://app/index.html') contextBridge.exposeInMainWorld('lumen', desktop)
