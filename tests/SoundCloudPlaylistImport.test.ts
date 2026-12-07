import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { SoundCloudPlaylistImport, playlistDetails } from '../src/main/SoundCloudPlaylistImport'
import { fromPlaylistSound } from '../src/providers/soundcloud/metadata'
import { readPlaylist } from '../src/providers/soundcloud/readPlaylist'
import { collectPlaylist, type PlaylistWidget } from '../src/providers/soundcloud/widgetPlaylist'
import type { WidgetTransport } from '../src/providers/soundcloud/WidgetFrame'

const link = 'https://soundcloud.com/forss/sets/soulhack'
const cover = 'https://i1.sndcdn.com/playlist-t500x500.jpg'
const first = { id: 41, title: 'Flickermood', user: { username: 'Forss' }, duration: 213_886, artwork_url: null,
  permalink_url: 'https://soundcloud.com/forss/flickermood' }
const second = { ...first, id: 42, title: 'Other title', permalink_url: 'https://soundcloud.com/forss/other',
  duration: null, user: null, artwork_url: 'https://i1.sndcdn.com/track.jpg' }

describe('SoundCloud playlist import', () => {
  it('follows allowlisted share redirects and persists track order, cover, edits and source across a restart', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'lumen-playlist-'))
    const path = join(folder, 'library.sqlite')
    let db = openDatabase(path)
    try {
      const library = new TrackLibrary(db)
      const fetch = vi.fn(async (url: string) => url.startsWith('https://on.soundcloud.com/')
        ? new Response(null, { status: 302, headers: { Location: 'https://m.soundcloud.com/forss/sets/soulhack?utm_source=share' } })
        : Response.json({ title: 'Soulhack by Forss', author_name: 'Forss', thumbnail_url: cover }))
      const importer = new SoundCloudPlaylistImport(library, fetch, () => true)
      const prepared = await importer.prepare('https://on.soundcloud.com/example')
      expect(prepared).toMatchObject({ status: 'ready', url: link })
      expect(fetch).toHaveBeenNthCalledWith(1, 'https://on.soundcloud.com/example', expect.objectContaining({ redirect: 'manual', credentials: 'omit' }))
      if (prepared.status !== 'ready') throw new Error('Expected valid preparation')
      const result = importer.save(prepared.token, { total: 5, sounds: [second, { ...first, id: 43, sharing: 'private' },
        first, { ...first }, { ...first, id: 44, policy: 'SNIP' }] })
      expect(result).toEqual({ status: 'imported', playlistId: 1, count: 2, skipped: 3 })
      expect(library.snapshot().playlists[0]).toMatchObject({ name: 'Soulhack', artwork: cover, customCover: false, sourceUrl: link,
        tracks: [{ trackId: '42' }, { trackId: '41' }] })
      expect(library.find('soundcloud', '42')).toMatchObject({ durationMs: null, artist: null, artwork: second.artwork_url })
      library.apply({ kind: 'editPlaylist', id: 1, name: 'Edited name', description: '' })
      library.apply({ kind: 'playlistTrack', id: 1, track: { providerId: 'soundcloud', trackId: '42' }, value: false })
      library.apply({ kind: 'favorite', track: { providerId: 'soundcloud', trackId: '41' }, value: true })
      const image = { hash: 'custom', mime: 'image/png' as const, bytes: new Uint8Array([1]) }
      library.setPlaylistCover(1, image)
      expect(library.snapshot().playlists[0]).toMatchObject({ artwork: 'lumen://app/artwork/custom', customCover: true })
      library.apply({ kind: 'resetPlaylistCover', id: 1 })
      db.close()
      db = openDatabase(path)
      const reopened = new TrackLibrary(db)
      const again = new SoundCloudPlaylistImport(reopened, fetch, () => true)
      expect(await again.prepare(link + '?utm_source=lumen')).toEqual({ status: 'existing', playlistId: 1, count: 1 })
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(reopened.snapshot().playlists[0]).toMatchObject({ name: 'Edited name', artwork: cover, sourceUrl: link,
        tracks: [{ trackId: '41' }] })
      expect(reopened.playlistImportReport(1)?.report).toMatchObject({ count: 2, skipped: [
        { trackId: '43', title: first.title, artist: 'Forss', reason: 'non-public' },
        { trackId: '41', reason: 'duplicate' }, { trackId: '44', reason: 'preview-only' },
      ] })
      expect(reopened.tracks().find(track => track.trackId === '41')?.favorite).toBe(true)
    } finally { db.close(); await rm(folder, { recursive: true, force: true }) }
  })

  it('handles ambiguous failures and saves a report when every track is skipped', async () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      const fetch = vi.fn(async (_url: string) => new Response(null, { status: 404 }))
      const importer = new SoundCloudPlaylistImport(library, fetch, () => true)
      expect(await importer.prepare('https://soundcloud.com/forss/flickermood')).toEqual({ status: 'invalid' })
      expect(await importer.prepare(link + '/s-private')).toEqual({ status: 'private' })
      expect(await importer.prepare(link + '?secret_token=private')).toEqual({ status: 'private' })
      expect(fetch).not.toHaveBeenCalled()
      expect(await importer.prepare(link)).toEqual({ status: 'unavailable' })
      fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://example.invalid/test' } }))
      expect(await importer.prepare('https://on.soundcloud.com/example')).toEqual({ status: 'invalid' })
      expect(fetch).toHaveBeenCalledTimes(2)
      fetch.mockImplementation(async () => new Response(null, { status: 503 }))
      for (const [batch, expected] of [[{ total: 0, sounds: [] }, { status: 'empty' }],
        [{ total: 2, sounds: [{ ...first, policy: 'BLOCK' }] },
          { status: 'imported', playlistId: 1, count: 0, skipped: 2 }]] as const) {
        const prepared = await importer.prepare(link)
        if (prepared.status !== 'ready') throw new Error('Expected fallback preparation')
        expect(importer.save(prepared.token, batch)).toEqual(expected)
        expect(importer.save(prepared.token, batch)).toEqual({ status: 'save-failed' })
      }
      expect(library.snapshot().playlists).toMatchObject([{ tracks: [], hasImportReport: true }])
      expect(library.playlistImportReport(1)?.report.skipped).toMatchObject([
        { trackId: '41', reason: 'playback-blocked' },
        { trackId: null, artwork: null, title: null, artist: null, url: null, reason: 'missing-entry' },
      ])
      expect(library.count()).toBe(0)
      expect(await playlistDetails(link, async () => Response.json({ title: 'Keep my title', thumbnail_url: 'https://example.invalid/pic' })))
        .toEqual({ name: 'Keep my title', artwork: null })
    } finally { db.close() }
  })

  it('retries selected tracks, preserves playlist edits and ignores duplicate and stale retries', async () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      const importer = new SoundCloudPlaylistImport(library, async () => Response.json({ title: 'Imported' }), () => true)
      const prepared = await importer.prepare(link)
      if (prepared.status !== 'ready') throw new Error('Expected valid preparation')
      const third = { ...second, id: 43, title: 'Third', permalink_url: 'https://soundcloud.com/forss/third' }
      const blocked = { ...first, id: 44, policy: 'BLOCK' }
      expect(importer.save(prepared.token, { total: 4, sounds: [first, { id: 42, title: second.title },
        { id: 43, artwork_url: third.artwork_url }, blocked] })).toMatchObject({ status: 'imported', count: 1, skipped: 3 })
      library.apply({ kind: 'editPlaylist', id: 1, name: 'Edited', description: 'Kept' })
      library.save(fromPlaylistSound(second)!)
      library.apply({ kind: 'playlistTrack', id: 1, track: { providerId: 'soundcloud', trackId: '42' }, value: true })
      expect(importer.prepareRetry(1, 3)).toEqual({ status: 'invalid' })
      const single = importer.prepareRetry(1, 1)
      const bulk = importer.prepareRetry(1, null)
      if (single.status !== 'ready' || bulk.status !== 'ready') throw new Error('Expected valid retry')
      const batch = { total: 5, sounds: [third, first, second, second, blocked] }
      expect(importer.saveRetry(single.token, batch)).toMatchObject({ status: 'retried', report: { count: 1, skipped: [
        { trackId: '43', artwork: third.artwork_url, reason: 'incomplete' }, { trackId: '44', reason: 'playback-blocked' },
      ] } })
      expect(importer.saveRetry(bulk.token, batch)).toMatchObject({ status: 'retried', report: { count: 2, skipped: [{ trackId: '44' }] } })
      expect(importer.saveRetry(bulk.token, batch)).toEqual({ status: 'save-failed' })
      expect(library.snapshot().playlists[0]).toMatchObject({ name: 'Edited', description: 'Kept',
        tracks: [{ trackId: '41' }, { trackId: '42' }, { trackId: '43' }] })
      expect(library.playlistImportReport(1)?.report.skipped).toMatchObject([{ trackId: '44' }])
    } finally { db.close() }
  })

  it('updates track counts and closes a metadata frame on cancellation, deadline or offline', async () => {
    vi.useFakeTimers()
    try {
      let emit: Parameters<WidgetTransport['open']>[2] = () => {}
      const frame = { close: vi.fn(), command: vi.fn(), open: vi.fn<WidgetTransport['open']>((_url, _expected, listener) => {
        emit = listener
      }) }
      const progress = vi.fn()
      const controller = new AbortController()
      const pending = readPlaylist(frame, link, controller.signal, progress)
      emit('playlist-progress', { processed: 64, total: 130 })
      expect(progress).toHaveBeenCalledWith({ processed: 64, total: 130 })
      controller.abort()
      expect(await pending).toEqual({ status: 'cancelled' })
      expect(frame.close).toHaveBeenCalledWith(true)
      const timing = readPlaylist(frame, link, new AbortController().signal, progress)
      await vi.advanceTimersByTimeAsync(35_000)
      expect(await timing).toEqual({ status: 'timeout' })
      const offline = readPlaylist(frame, link, new AbortController().signal, progress)
      emit('offline', null)
      expect(await offline).toEqual({ status: 'network' })
      expect(frame.command).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it('loads lazy widget records in their original slots and verifies their ID', async () => {
    vi.useFakeTimers()
    try {
      let replies = 0
      const widget = {
        load: vi.fn<PlaylistWidget['load']>((_url, options) => options.callback()), getSounds: vi.fn(),
        getCurrentSound: (callback: (value: unknown) => void) => callback(++replies === 1 ? first : second),
      }
      const progress = vi.fn()
      const pending = collectPlaylist(widget, link, [{ id: second.id }, first, { ...first, id: 999, policy: 'BLOCK' }], () => true, progress)
      await vi.runAllTimersAsync()
      const result = await pending
      expect(result.total).toBe(3)
      expect(result.sounds.map(item => item.id)).toEqual(['42', '41'])
      expect(result.skipped).toMatchObject([{ trackId: '999', title: first.title, artist: 'Forss',
        url: first.permalink_url, reason: 'playback-blocked' }])
      expect(widget.load).toHaveBeenCalledWith(link, expect.objectContaining({ start_track: 0, auto_play: false }))
      expect(progress).toHaveBeenLastCalledWith({ processed: 3, total: 3 })
    } finally { vi.useRealTimers() }
  })
})
