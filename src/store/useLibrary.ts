import { countLabel, t } from '../renderer/language'
import { displayTrack } from './metadata'
import { create } from 'zustand'
import type { StartupStatus } from '../types/desktop'
import type { BatchImportResult, DropEvent, ImportProgress, LibraryAction, LibrarySnapshot } from '../types/library'
import { trackKey, type TrackKey } from '../types/track'

interface State {
  status: StartupStatus | null
  busy: boolean
  message: string | { text: string; skippedPlaylistId: number }
  library: LibrarySnapshot
  progress: ImportProgress | null
  cancelling: boolean
  refresh(): Promise<void>
  importFile(): Promise<void>
  importBatch(folders?: boolean): Promise<void>
  handleDrop(event: DropEvent): Promise<void>
  update(action: LibraryAction): Promise<number | undefined>
  retainSoundCloud(ids: string[]): Promise<boolean>
  choosePlaylistCover(id: number): Promise<void>
  rescanFolders(id: number | null): Promise<void>
  relocate(track: TrackKey): Promise<void>
  cancelImport(): Promise<void>
}

export const useLibrary = create<State>((set, get) => ({
  status: null, busy: false, progress: null, cancelling: false, message: '',
  library: { tracks: [], playlists: [], folders: [], history: [], historyEnabled: false },
  refresh: async () => {
    try {
      const [status, library] = await Promise.all([window.lumen.status(), window.lumen.library()])
      set({ status, library: { ...library, tracks: library.tracks.map(displayTrack) } })
    } catch {
      set({ message: t("Не удалось прочитать медиатеку.") })
    }
  },
  importFile: async () => {
    if (get().busy) return
    set({ busy: true, message: '' })
    try {
      const result = await window.lumen.importFile()
      if (result.status === 'imported') {
        await get().refresh()
        set({ message: t("В медиатеке · ") + result.title })
      } else if (result.status === 'failed') {
        set({ message: t("Не удалось прочитать файл. Выберите другой аудиофайл.") })
      }
    } catch {
      set({ message: t("Не удалось обновить медиатеку.") })
    } finally {
      set({ busy: false, progress: null, cancelling: false })
    }
  },
  importBatch: async (folders = false) => {
    if (get().busy) return
    set({ busy: true, message: '' })
    try {
      const result = await (folders ? window.lumen.importFolders() : window.lumen.importFiles())
      await get().handleDrop({ pending: false, result })
    } catch {
      set({ busy: false, progress: null, cancelling: false, message: t("Не удалось импортировать музыку.") })
    }
  },
  handleDrop: async event => {
    if (event.pending) {
      set({ busy: true, message: '' })
      return
    }
    await get().refresh()
    if (event.result.status === 'complete' || get().cancelling) {
      set({ message: importMessage(event.result) })
    }
    set({ busy: false, progress: null, cancelling: false })
  },
  update: async action => {
    try {
      const result = await window.lumen.updateLibrary(action)
      const library = preserveMissing(result.library, get().library)
      if (result.removedLocal !== undefined) {
        set({ library, message: t('Удалено из медиатеки: {tracks}', { tracks: countLabel(result.removedLocal) }) })
        return result.removedLocal
      }
      if (action.kind === 'removeFavorites' && result.removedFavorites !== undefined) {
        set({ library, message: result.removedFavorites > 0
          ? t('Убрано из любимых: {tracks}', { tracks: countLabel(result.removedFavorites) })
          : t('Выбранных треков уже нет в любимых.') })
        return result.removedFavorites
      }
      if (action.kind === 'addTracksToPlaylists' && result.addedPlaylistTracks !== undefined) {
        set({ library, message: result.addedPlaylistTracks > 0
          ? t('Выбранные треки добавлены в плейлисты.')
          : t('Все выбранные треки уже есть в этих плейлистах.') })
        return result.addedPlaylistTracks
      }
      if (action.kind === 'favoritePlaylist' && result.addedFavorites !== undefined) {
        set({ library, message: result.addedFavorites > 0
          ? t('Добавлено в любимые: {tracks}', { tracks: countLabel(result.addedFavorites) })
          : t('Все треки плейлиста уже в любимых.') })
        return action.id
      }
      set({ library })
      return result.playlistId
    } catch {
      set({ message: t("Не удалось сохранить изменения.") })
      return undefined
    }
  },
  retainSoundCloud: async ids => {
    try {
      const library = await window.lumen.retainSoundCloud(ids)
      set({ library: preserveMissing(library, get().library) })
      return true
    } catch {
      set({ message: t("Не удалось сохранить результаты SoundCloud. Повторите поиск.") })
      return false
    }
  },
  choosePlaylistCover: async id => {
    try {
      const library = await window.lumen.playlistCover(id)
      if (library) set({ library: preserveMissing(library, get().library) })
    } catch { set({ message: t("Не удалось открыть обложку. Выберите PNG или JPEG до 8 МиБ.") }) }
  },
  rescanFolders: async id => {
    if (get().busy) return
    set({ busy: true, message: '' })
    try {
      await get().handleDrop({ pending: false, result: await window.lumen.rescanFolders(id) })
    } catch {
      set({ busy: false, progress: null, cancelling: false, message: t("Не удалось пересканировать папки.") })
    }
  },
  relocate: async track => {
    if (get().busy) return
    set({ busy: true })
    try {
      const result = await window.lumen.relocate({ providerId: track.providerId, trackId: track.trackId })
      if (result === 'updated') {
        await get().refresh()
        set({ message: t("Расположение файла обновлено.") })
      } else if (result === 'failed') {
        set({ message: t("Не удалось восстановить трек. Выберите исходный аудиофайл.") })
      }
    } catch {
      set({ message: t("Не удалось восстановить трек.") })
    } finally { set({ busy: false }) }
  },
  cancelImport: async () => {
    if (!get().progress || get().cancelling) return
    set({ cancelling: true })
    try { await window.lumen.cancelImport() }
    catch { set({ cancelling: false, message: t("Не удалось отменить импорт.") }) }
  },
}))

function preserveMissing(snapshot: LibrarySnapshot, previous: LibrarySnapshot): LibrarySnapshot {
  const missing = new Set(previous.tracks.filter(track => track.missing).map(trackKey))
  const folders = new Set(previous.folders.filter(folder => folder.missing).map(folder => folder.id))
  return { ...snapshot, tracks: snapshot.tracks.map(track =>
    displayTrack(missing.has(trackKey(track)) ? { ...track, missing: true } : track)),
  folders: snapshot.folders.map(folder => folders.has(folder.id) ? { ...folder, missing: true } : folder) }
}

function importMessage(result: BatchImportResult): string {
  const parts: string[] = []
  if (result.status === 'cancelled') parts.push(t("Импорт отменён"))
  if (result.imported) parts.push(`Импортировано: ${result.imported}`)
  if (result.duplicates) parts.push(`Дубликаты: ${result.duplicates}`)
  if (result.failed) parts.push(`Не удалось добавить: ${result.failed}`)
  return parts.join(' · ') || t("В выбранных папках нет поддерживаемых аудиофайлов.")
}
