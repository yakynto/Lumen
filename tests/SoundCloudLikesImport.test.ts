import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { SoundCloudLikesImport } from '../src/main/SoundCloudLikesImport'
import { SoundCloudProvider } from '../src/providers/SoundCloudProvider'
import { profileLink } from '../src/providers/soundcloud/links'

const link = 'https://soundcloud.com/listener'
const api = 'https://api.soundcloud.com'
const likesPath = '/users/soundcloud:users:456/likes/tracks'
const avatar = 'https://i1.sndcdn.com/avatar.jpg'
const user = { kind: 'user', urn: 'soundcloud:users:456', username: 'Listener', permalink_url: link, avatar_url: avatar }
const sound = (id: number) => ({
  urn: 'soundcloud:tracks:' + id, kind: 'track', title: 'Track ' + id,
  permalink_url: 'https://soundcloud.com/musician/song-' + id, sharing: 'public', access: 'playable',
  user: { username: 'Musician' }, artwork_url: 'https://i1.sndcdn.com/track.jpg', genre: 'Electronic', duration: 61_234,
})
const run = (importer: SoundCloudLikesImport, url = link, playlistId: number | null = null, progress = vi.fn(),
  signal = new AbortController().signal) => importer.run({ id: 'test', link: url, playlistId }, signal, progress)

describe('SoundCloud public likes import', () => {
  it('normalizes both supported links and rejects other resources and private links', () => {
    expect(profileLink(link)).toBe(link)
    expect(profileLink('https://m.soundcloud.com/Listener/likes/?utm_source=share#top')).toBe(link)
    for (const url of [link + '/sets/mix', link + '/song', link + '/likes?SeCrEt_ToKeN=private',
      'http://soundcloud.com/listener', 'https://soundcloud.com.evil.invalid/listener', 'https://token@soundcloud.com/listener']) {
      expect(profileLink(url)).toBeNull()
    }
  })

  it('paginates in source order, deduplicates, and refreshes the existing SQLite playlist without changing local favorites', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'lumen-likes-'))
    const path = join(folder, 'library.sqlite')
    let db = openDatabase(path)
    try {
      const library = new TrackLibrary(db)
      const fetch = vi.fn(async (raw: string, options: RequestInit) => {
        const url = new URL(raw)
        expect(url.origin).toBe(api)
        expect(options).toMatchObject({ redirect: 'manual', credentials: 'omit', headers: { Authorization: 'OAuth app-token' } })
        if (url.pathname === '/resolve') {
          expect(url.searchParams.get('url')).toBe(link)
          return new Response(null, { status: 302, headers: { Location: api + '/users/soundcloud%3Ausers%3A456?client_id=discard' } })
        }
        if (decodeURIComponent(url.pathname) === '/users/soundcloud:users:456') {
          expect(url.search).toBe('')
          return Response.json(user)
        }
        expect(url.pathname).toBe(likesPath)
        expect(url.searchParams.get('linked_partitioning')).toBe('true')
        expect(url.searchParams.get('access')).toBe('playable')
        expect(url.searchParams.has('client_id')).toBe(false)
        return url.searchParams.has('cursor') ? Response.json({ collection: [sound(9), sound(2)] }) :
          Response.json({ collection: [sound(9), { ...sound(3), access: 'preview' }, { ...sound(4), sharing: 'private' }],
            next_href: api + likesPath + '?cursor=next&client_id=discard' })
      })
      const progress = vi.fn()
      const importer = new SoundCloudLikesImport(library, fetch, () => true, () => 'app-token')
      expect(await run(importer, link + '/likes', null, progress)).toEqual({ status: 'imported', playlistId: 1, count: 2, skipped: 3 })
      expect(progress.mock.calls).toEqual([[{ processed: 3, total: null }], [{ processed: 5, total: null }]])
      expect(await run(importer)).toEqual({ status: 'existing', playlistId: 1, count: 2 })
      expect(fetch).toHaveBeenCalledTimes(4)
      expect(library.count()).toBe(0)
      expect(library.tracks().every(track => !track.favorite && track.metadata.catalogOnly)).toBe(true)
      expect(library.find('soundcloud', '9')).toMatchObject({ title: 'Track 9', artist: 'Musician', durationMs: 61_234,
        artwork: sound(9).artwork_url })
      library.apply({ kind: 'editPlaylist', id: 1, name: 'Name in Lumen', description: 'My description' })
      library.apply({ kind: 'favorite', track: { trackId: '9', providerId: 'soundcloud' }, value: true })
      db.close()
      db = openDatabase(path)
      const reopened = new TrackLibrary(db)
      expect(reopened.snapshot().playlists[0]).toMatchObject({ sourceUrl: link, artwork: avatar, name: 'Name in Lumen',
        tracks: [{ trackId: '9' }, { trackId: '2' }] })
      const retained = new SoundCloudProvider(id => reopened.find('soundcloud', id))
      expect(await retained.mediaSource.resolve({ providerId: 'soundcloud', trackId: '9' })).toEqual({
        url: retained.embedUrl(sound(9).permalink_url), mime: 'text/html',
      })
      const refreshedAvatar = 'https://i1.sndcdn.com/new-avatar.jpg'
      fetch.mockImplementation(async raw => new URL(raw).pathname === '/resolve' ?
        Response.json({ ...user, avatar_url: refreshedAvatar }) : Response.json({ collection: [sound(2), sound(5)] }))
      const again = new SoundCloudLikesImport(reopened, fetch, () => true, () => 'app-token')
      expect(await run(again, link, 9)).toEqual({ status: 'unavailable' })
      expect(await run(again, link, 1)).toEqual({ status: 'updated', playlistId: 1, count: 2, skipped: 0 })
      expect(reopened.snapshot().playlists[0]).toMatchObject({ sourceUrl: link, artwork: refreshedAvatar, name: 'Name in Lumen',
        description: 'My description', tracks: [{ trackId: '2' }, { trackId: '5' }] })
      expect(reopened.tracks().filter(track => track.favorite).map(track => track.trackId)).toEqual(['9'])
    } finally { db.close(); await rm(folder, { recursive: true, force: true }) }
  })

  it('leaves saved tracks intact on missing credentials, rate limits, unsafe pagination and cancellation', async () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      let token: string | undefined
      let response = Response.json({ collection: [sound(1)] })
      const fetch = vi.fn(async (raw: string) => new URL(raw).pathname === '/resolve' ? Response.json(user) : response.clone())
      const importer = new SoundCloudLikesImport(library, fetch, () => true, () => token)
      expect(await run(importer)).toEqual({ status: 'api-token-required' })
      expect(fetch).not.toHaveBeenCalled()
      token = 'app-token'
      expect(await run(importer)).toMatchObject({ status: 'imported', playlistId: 1 })
      const snapshot = library.snapshot()
      for (const next of ['https://example.invalid' + likesPath + '?cursor=next',
        api + '/users/soundcloud:users:999/likes/tracks?cursor=next', api + likesPath]) {
        response = Response.json({ collection: [sound(2)], next_href: next })
        expect(await run(importer, link, 1)).toEqual({ status: 'invalid-response' })
        expect(library.snapshot()).toEqual(snapshot)
      }
      response = new Response(null, { status: 429 })
      expect(await run(importer, link, 1)).toEqual({ status: 'rate-limited' })
      response = new Response(null, { status: 401 })
      expect(await run(importer, link, 1)).toEqual({ status: 'api-auth' })
      expect(library.snapshot()).toEqual(snapshot)
      response = Response.json({ collection: [sound(2)] })
      const cancellation = new AbortController()
      expect(await run(importer, link, 1, vi.fn(() => cancellation.abort()), cancellation.signal))
        .toEqual({ status: 'cancelled' })
      expect(library.snapshot()).toEqual(snapshot)
      response = Response.json({ collection: [] })
      expect(await run(importer, link, 1)).toEqual({ status: 'updated', playlistId: 1, count: 0, skipped: 0 })
      expect(library.snapshot().playlists[0]?.tracks).toEqual([])
    } finally { db.close() }
  })
})
