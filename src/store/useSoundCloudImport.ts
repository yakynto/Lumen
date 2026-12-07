import { t } from '../renderer/language'
import { create } from 'zustand'
import { readCollection } from '../providers/soundcloud/SoundCloudAudio'
import { WidgetFrame } from '../providers/soundcloud/WidgetFrame'
import { playlistLink, profileLink } from '../providers/soundcloud/links'
import { readPlaylist } from '../providers/soundcloud/readPlaylist'
import type { LikesImportProgress, LikesImportResult, PlaylistImportProgress, PlaylistRetryResult } from '../types/soundcloudImport'
import { useLibrary } from './useLibrary'

interface ImportState {
  busy: boolean
  message: string
  add(link: string): Promise<boolean>
  addPlaylist(link: string, signal: AbortSignal, progress: (value: PlaylistImportProgress | LikesImportProgress) => void,
    saving: () => void, playlistId?: number): Promise<LikesImportResult>
  retryPlaylist(playlistId: number, entryId: number | null, signal: AbortSignal,
    progress: (value: PlaylistImportProgress) => void): Promise<PlaylistRetryResult>
}

const playlistErrors: Record<Exclude<LikesImportResult['status'], 'existing' | 'imported' | 'updated'>, string> = {
  invalid: 'Вставьте ссылку на плейлист или профиль SoundCloud.',
  private: 'Для доступа к приватному плейлисту нужны разрешения владельца.',
  unavailable: 'Плейлист приватный, удалён или недоступен для встраивания.',
  network: 'Нет подключения к интернету. Проверьте сеть и повторите импорт.',
  disabled: 'Включите SoundCloud в настройках Lumen.',
  empty: 'В плейлисте SoundCloud пока нет треков.',
  'no-tracks': 'В плейлисте нет доступных треков для импорта.',
  'too-large': 'За один раз можно импортировать плейлист до 1000 треков.',
  timeout: 'SoundCloud не ответил вовремя. Повторите попытку.',
  'save-failed': 'Не удалось сохранить плейлист. Повторите попытку.',
  cancelled: 'Импорт отменён',
  'api-token-required': 'Для импорта лайков нужен токен приложения SoundCloud API. Вход в аккаунт SoundCloud не требуется.',
  'api-auth': 'SoundCloud отклонил токен приложения. Проверьте, что токен действителен.',
  'rate-limited': 'SoundCloud ограничил частоту запросов. Попробуйте позже.',
  'invalid-response': 'SoundCloud вернул неполные или некорректные данные. Повторите попытку.',
}

export function playlistImportMessage(result: LikesImportResult, likes = false): string {
  if (result.status === 'existing') return t('Этот плейлист уже есть в Lumen.')
  if (result.status === 'updated') return result.skipped
    ? t('Коллекция обновлена · треков {count} · пропущено {skipped}', { count: result.count, skipped: result.skipped })
    : t('Коллекция обновлена · треков {count}', { count: result.count })
  if (result.status === 'imported') return result.skipped
    ? t('Импортировано {count} · пропущено {skipped}', { count: result.count, skipped: result.skipped })
    : t('Импортировано треков: {count}', { count: result.count })
  if (likes && result.status === 'unavailable') return t('Профиль или его лайки недоступны в SoundCloud.')
  if (likes && result.status === 'empty') return t('У пользователя пока нет доступных публичных лайков.')
  return t(playlistErrors[result.status])
}

export function notifyPlaylistImport(result: LikesImportResult, likes: boolean) {
  const text = playlistImportMessage(result, likes)
  useLibrary.setState({ message: !likes && result.status === 'imported' && result.skipped
    ? { text, skippedPlaylistId: result.playlistId } : text })
}

export const useSoundCloudImport = create<ImportState>((set, get) => ({
  busy: false, message: '',
  async add(link) {
    if (get().busy) return false
    if (profileLink(link) || playlistLink(link).status !== 'invalid') {
      set({ message: t('Получаем сведения из SoundCloud…') })
      const result = await get().addPlaylist(link, new AbortController().signal, () => {}, () => {})
      const likes = profileLink(link) !== null
      if (!likes && result.status === 'imported') {
        notifyPlaylistImport(result, false)
        set({ message: '' })
        return true
      }
      if (result.status === 'imported' || result.status === 'existing') {
        set({ message: t('Треков из ссылки в медиатеке: ') + result.count })
        return true
      }
      set({ message: playlistImportMessage(result, likes) })
      return false
    }
    set({ busy: true, message: t("Получаем сведения из SoundCloud…") })
    // Metadata lookup cannot play and never loads into the active playback widget.
    try {
      const sounds = await readCollection(new WidgetFrame(), link)
      const count = await window.lumen.importSoundCloud(link, sounds)
      await useLibrary.getState().refresh()
      set({ message: t('Треков из ссылки в медиатеке: ') + count })
      return true
    } catch (error) {
      set({ message: t(error instanceof Error ? error.message : 'Не удалось добавить ссылку.') })
      return false
    } finally {
      set({ busy: false })
    }
  },
  async addPlaylist(link, signal, progress, saving, playlistId) {
    if (get().busy || signal.aborted) return { status: 'cancelled' }
    set({ busy: true })
    try {
      if (profileLink(link)) {
        const id = crypto.randomUUID()
        const stop = window.lumen.onSoundCloudLikesProgress(id, progress)
        const cancel = () => { void window.lumen.cancelSoundCloudLikes(id).catch(() => {}) }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          const result = await window.lumen.importSoundCloudLikes({ id, link, playlistId: playlistId ?? null })
          if (result.status === 'imported' || result.status === 'existing' || result.status === 'updated') {
            await useLibrary.getState().refresh()
          }
          return result
        } finally {
          signal.removeEventListener('abort', cancel)
          stop()
        }
      }
      const input = playlistLink(link)
      if (input.status === 'private' || input.status === 'invalid') return { status: input.status }
      if (!navigator.onLine && input.status === 'short') return { status: 'network' }
      const prepared = await window.lumen.prepareSoundCloudPlaylist(link)
      if (signal.aborted) return { status: 'cancelled' }
      if (prepared.status !== 'ready') return prepared
      const read = await readPlaylist(new WidgetFrame(), prepared.url, signal, progress)
      if (read.status !== 'ready') return read
      if (signal.aborted) return { status: 'cancelled' }
      saving()
      const result = await window.lumen.saveSoundCloudPlaylist(prepared.token, read.batch)
      if (result.status === 'imported' || result.status === 'existing') await useLibrary.getState().refresh()
      return result
    } catch { return { status: signal.aborted ? 'cancelled' : navigator.onLine ? 'save-failed' : 'network' } }
    finally { set({ busy: false }) }
  },
  async retryPlaylist(playlistId, entryId, signal, progress) {
    if (get().busy || signal.aborted) return { status: 'cancelled' }
    set({ busy: true })
    try {
      const prepared = await window.lumen.preparePlaylistRetry(playlistId, entryId)
      if (signal.aborted) return { status: 'cancelled' }
      if (prepared.status !== 'ready') return prepared.status === 'invalid' ? { status: 'save-failed' } : prepared
      const read = await readPlaylist(new WidgetFrame(), prepared.url, signal, progress)
      if (read.status !== 'ready') return read
      if (signal.aborted) return { status: 'cancelled' }
      const result = await window.lumen.savePlaylistRetry(prepared.token, read.batch)
      if (result.status === 'retried') await useLibrary.getState().refresh()
      return result
    } catch { return { status: signal.aborted ? 'cancelled' : navigator.onLine ? 'save-failed' : 'network' } }
    finally { set({ busy: false }) }
  },
}))
