import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { channels, type DesktopAPI } from '../types/desktop'
import type { DropEvent, ImportProgress } from '../types/library'
import type { LikesImportProgress } from '../types/soundcloudImport'
import { zapretChannels as zapret } from '../types/zapret'
import { overlayChannels as overlay } from '../types/overlay'

function subscribe<T extends unknown[]>(channel: string, listener: (...args: T) => void) {
  const receive = (_event: Electron.IpcRendererEvent, ...args: T) => listener(...args)
  ipcRenderer.on(channel, receive)
  return () => { ipcRenderer.removeListener(channel, receive) }
}

const dropListeners = new Set<(event: DropEvent) => void>()
const visibilityListeners = new Set<(visible: boolean) => void>()
let windowVisible: boolean | undefined
let importing = false

ipcRenderer.on(channels.windowVisibility, (_event, visible: unknown) => {
  if (typeof visible !== 'boolean') return
  windowVisible = visible
  visibilityListeners.forEach(listener => listener(visible))
})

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
  lyricsRecognition: {
    state: () => ipcRenderer.invoke(channels.recognitionState),
    onState: listener => subscribe(channels.recognitionChanged, listener),
    configure: settings => ipcRenderer.invoke(channels.recognitionConfigure, settings),
    asset: (id, action) => ipcRenderer.invoke(channels.recognitionAsset, id, action),
    cancelDownload: () => ipcRenderer.invoke(channels.recognitionCancelDownload),
    start: (track, authorized) => ipcRenderer.invoke(channels.recognitionStart, track, authorized),
    cancel: () => ipcRenderer.invoke(channels.recognitionCancel),
    save: (track, lines) => ipcRenderer.invoke(channels.recognitionSave, track, lines),
  },
  lookupLyrics: (track, duration, retry, options) => options === undefined ? ipcRenderer.invoke(channels.lyricsLookup, track, duration, retry) :
    ipcRenderer.invoke(channels.lyricsLookup, track, duration, retry, options),
  clearLyricsCache: () => ipcRenderer.invoke(channels.lyricsClearCache),
  importLyrics: track => ipcRenderer.invoke(channels.lyricsImport, track),
  setLyricsOffset: (track, offset, variant) => variant === undefined ? ipcRenderer.invoke(channels.lyricsOffset, track, offset) :
    ipcRenderer.invoke(channels.lyricsOffset, track, offset, variant),
  selectLyrics: (track, variant) => ipcRenderer.invoke(channels.lyricsSelect, track, variant),
  saveLyricsEdit: (track, format, content) => ipcRenderer.invoke(channels.lyricsEdit, track, format, content),
  lyricsStatuses: () => ipcRenderer.invoke(channels.lyricsStatuses),
  openLyricsSource: (track, variant) => ipcRenderer.invoke(channels.lyricsOpenSource, track, variant),
  metadataDetails: track => ipcRenderer.invoke(channels.metadataDetails, track),
  metadataCheck: track => ipcRenderer.invoke(channels.metadataCheck, track),
  metadataEdit: (track, edit) => ipcRenderer.invoke(channels.metadataEdit, track, edit),
  metadataLabels: () => ipcRenderer.invoke(channels.metadataLabels),
  metadataBatch: action => ipcRenderer.invoke(channels.metadataBatch, action),
  metadataClear: () => ipcRenderer.invoke(channels.metadataClear),
  onMetadataChanged: listener => subscribe(channels.metadataChanged, listener),
  focusLyrics: track => ipcRenderer.invoke(channels.lyricsFocus, track),
  overlay: {
    sourceReady: () => ipcRenderer.invoke(overlay.sourceReady),
    onDemand: listener => subscribe(overlay.demand, listener),
    onCommand: listener => subscribe(overlay.command, listener),
    publish: update => ipcRenderer.send(overlay.publish, update),
    status: () => ipcRenderer.invoke(overlay.read),
    onStatus: listener => subscribe(overlay.status, listener),
    onPreferences: listener => subscribe(overlay.preferences, listener),
    preview: () => ipcRenderer.invoke(overlay.preview),
    capture: active => ipcRenderer.invoke(overlay.capture, active),
  },
  onWindowVisibility: listener => {
    visibilityListeners.add(listener)
    if (windowVisible !== undefined) listener(windowVisible)
    return () => { visibilityListeners.delete(listener) }
  },
  statistics: period => ipcRenderer.invoke(channels.statistics, period),
  recordListening: checkpoint => ipcRenderer.invoke(channels.recordListening, checkpoint),
  resetStatistics: () => ipcRenderer.invoke(channels.resetStatistics),
  onFlushListening: listener => {
    ipcRenderer.once(channels.flushListening, () => {
      void listener().finally(() => ipcRenderer.invoke(channels.listeningFlushed)).catch(() => {})
    })
  },
  previewCaptionColor: color => ipcRenderer.invoke(channels.previewCaptionColor, color),
  customThemes: () => ipcRenderer.invoke(channels.customThemes),
  stageThemeChunk: (offset, bytes, last) => ipcRenderer.invoke(channels.stageThemeChunk, offset, bytes, last),
  readThemeAnimation: hash => ipcRenderer.invoke(channels.readThemeAnimation, hash),
  discardThemeMedia: hash => ipcRenderer.invoke(channels.discardThemeMedia, hash),
  stageThemeImage: (bytes, pixels) => ipcRenderer.invoke(channels.stageThemeImage, bytes, pixels),
  saveCustomTheme: (id, draft) => ipcRenderer.invoke(channels.saveCustomTheme, id, draft),
  duplicateCustomTheme: (id, name) => ipcRenderer.invoke(channels.duplicateCustomTheme, id, name),
  importCustomTheme: () => ipcRenderer.invoke(channels.importCustomTheme),
  exportCustomTheme: id => ipcRenderer.invoke(channels.exportCustomTheme, id),
  importEffects: () => ipcRenderer.invoke(channels.importEffects),
  exportEffects: preset => ipcRenderer.invoke(channels.exportEffects, preset),
  importFullscreenLayout: () => ipcRenderer.invoke(channels.importFullscreenLayout),
  exportFullscreenLayout: layout => ipcRenderer.invoke(channels.exportFullscreenLayout, layout),
  deleteCustomTheme: id => ipcRenderer.invoke(channels.deleteCustomTheme, id),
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
  playlistImportReport: playlistId => ipcRenderer.invoke(channels.playlistImportReport, playlistId),
  openSkippedPlaylistTrack: (playlistId, entryId) => ipcRenderer.invoke(channels.openSkippedPlaylistTrack, playlistId, entryId),
  preparePlaylistRetry: (playlistId, entryId) => ipcRenderer.invoke(channels.preparePlaylistRetry, playlistId, entryId),
  savePlaylistRetry: (token, batch) => ipcRenderer.invoke(channels.savePlaylistRetry, token, batch),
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
  startWave: (id, seed) => ipcRenderer.invoke(channels.startWave, id, seed ?? null),
  fillWave: request => ipcRenderer.invoke(channels.fillWave, request),
  stopWave: id => ipcRenderer.invoke(channels.stopWave, id),
  waveDisliked: track => ipcRenderer.invoke(channels.waveDisliked, track),
  waveDislike: (track, disliked) => ipcRenderer.invoke(channels.waveDislike, track, disliked),
  resetWaveProfile: () => ipcRenderer.invoke(channels.resetWaveProfile),
  onWaveChanged: listener => subscribe(channels.waveChanged, listener),
  wavePreferences: () => ipcRenderer.invoke(channels.wavePreferences),
  saveWaveSettings: settings => ipcRenderer.invoke(channels.saveWaveSettings, settings),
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
