import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { ProviderManager } from '../src/core/ProviderManager'
import type { SearchProvider } from '../src/core/providers'
import { SearchService } from '../src/services/SearchService'
import { librarySearch } from '../src/services/librarySearch'
import { parseSearch } from '../src/main/searchRequests'
import { SoundCloudProvider } from '../src/providers/SoundCloudProvider'
import type { Track } from '../src/types/track'

const signal = new AbortController().signal
const row: Track = { providerId: 'local', trackId: '1', title: 'Ночная запись', artist: 'Север',
  album: 'Океан', artwork: null, durationMs: 100, metadata: { genre: 'Эмбиент' } }

function register(manager: ProviderManager, id: string, search: SearchProvider) {
  manager.register({ id, name: id, search,
    capabilities: { playback: false, search: true, auth: false, offline: true, seek: false, volume: false, metadata: true } })
}

describe('music search', () => {
  it('searches the five offline fields without displaying or matching directory paths', async () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      library.save(row, 'C:\\secret-folder\\Лунный файл.flac')
      const adapter = librarySearch(library, 'local')
      for (const term of ['запись', 'сЕВЕР', 'океан', 'ЭМБИЕНТ', 'файл.flac']) {
        const result = await adapter.searchPage(term, 30, null, signal)
        expect(result.tracks).toEqual([row])
      }
      expect((await adapter.searchPage('secret-folder', 30, null, signal)).tracks).toEqual([])
      const second = { ...row, trackId: '2' }
      library.save(second, 'C:\\second.flac')
      const first = await adapter.searchPage('запись', 1, null, signal)
      expect(first).toEqual({ tracks: [row], next: '1' })
      expect(await adapter.searchPage('запись', 1, first.next, signal)).toEqual({ tracks: [second], next: null })
    } finally { db.close() }
  })

  it('fans out, keeps composite IDs, returns partial failures and pages each source independently', async () => {
    const manager = new ProviderManager()
    const local = vi.fn(async () => ({ tracks: [row, row], next: '30' }))
    const remote = vi.fn(async () => ({ tracks: [{ ...row, providerId: 'second' }], next: 'abc' }))
    register(manager, 'local', { searchPage: local })
    register(manager, 'second', { searchPage: remote })
    register(manager, 'unavailable', { searchPage: async () => { throw new Error('Offline') } })
    const service = new SearchService(manager)
    const result = await service.search('x', null, signal)
    expect(result.tracks.map(track => track.providerId)).toEqual(['local', 'second'])
    expect(result.failed).toEqual(['unavailable'])
    const page = await service.search('x', result.next, signal)
    expect(local).toHaveBeenLastCalledWith('x', 30, '30', signal)
    expect(remote).toHaveBeenLastCalledWith('x', 30, 'abc', signal)
    expect(page.next).toEqual([])
    expect((await service.search('x', [{ providerId: 'local', cursor: null }], signal)).tracks).toEqual([row])
  })

  it('honours cancellation and caches only opted-in pages until expiry or a library revision', async () => {
    vi.useFakeTimers()
    try {
      let revision = 0
      const manager = new ProviderManager()
      const cached = vi.fn(async () => ({ tracks: [row], next: null }))
      const pending = vi.fn<SearchProvider['searchPage']>((_term, _limit, _cursor, channel) => new Promise<never>((_, reject) =>
        channel.addEventListener('abort', () => reject(channel.reason), { once: true })))
      register(manager, 'local', { cacheMs: 1000, searchPage: cached })
      register(manager, 'remote', { searchPage: pending })
      const service = new SearchService(manager, () => revision)
      const local = () => service.search('x', [{ providerId: 'local', cursor: null }], signal)
      await local()
      await local()
      expect(cached).toHaveBeenCalledTimes(1)
      revision++
      await local()
      vi.advanceTimersByTime(1001)
      await local()
      expect(cached).toHaveBeenCalledTimes(3)
      const controller = new AbortController()
      const request = service.search('old', null, controller.signal)
      controller.abort()
      await expect(request).rejects.toMatchObject({ name: 'AbortError' })
      expect(pending).toHaveBeenCalledWith('old', 30, null, controller.signal)
    } finally { vi.useRealTimers() }
  })

  it('rejects invalid IPC scopes and query lengths', () => {
    expect(parseSearch({ id: 2, query: 'x', targets: null })).toMatchObject({ id: 2 })
    const feed = { providerId: 'local', cursor: null }
    expect(() => parseSearch({ id: 1, query: 'x', targets: [feed, feed] })).toThrow()
    expect(() => parseSearch({ id: 1, query: '', targets: null })).toThrow()
    expect(() => parseSearch({ id: 1, query: 'x'.repeat(257), targets: null })).toThrow()
  })

  it('returns only saved SoundCloud tracks and resolves the selected ID to the official widget', async () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      const manager = new ProviderManager()
      const url = 'https://soundcloud.com/artist/title'
      const saved = { ...row, providerId: 'soundcloud', durationMs: null, metadata: { permalink: url } }
      library.save(row)
      library.save(saved)
      const provider = new SoundCloudProvider(id => library.find('soundcloud', id), librarySearch(library, 'soundcloud'))
      manager.register(provider)
      const service = new SearchService(manager)
      expect(manager.list()[0]?.searchScope).toBe('library')
      const found = await service.search('север', null, signal)
      expect(found.tracks).toEqual([saved])
      const source = await provider.mediaSource.resolve(saved)
      expect(new URL(source!.url).searchParams.get('url')).toBe(url)
      for (const term of ['автоспорт', 'phonk', 'crystal castles', 'night drive']) {
        expect(await service.search(term, null, signal)).toEqual({ tracks: [], next: [], failed: [] })
      }
    } finally { db.close() }
  })
})
