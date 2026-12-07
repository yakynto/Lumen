import { describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { migrate, migrations, openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { parseWaveRequest } from '../src/main/waveRequests'
import type { PlaybackEvent } from '../src/playback/PlaybackAdapter'
import { PlaybackEngine, currentTrack } from '../src/playback/PlaybackEngine'
import type { LibraryTrack } from '../src/types/library'
import { trackKey } from '../src/types/track'
import { waveQueueSize, type WaveBatch, type WaveRequest } from '../src/types/wave'
import type { WaveSources } from '../src/wave/WaveCandidates'
import { WavePlayback } from '../src/wave/WavePlayback'
import { WaveProfileStore } from '../src/wave/WaveProfile'
import { waveRepeatInterval } from '../src/wave/WaveQueue'
import { WaveService } from '../src/wave/WaveService'
import { WaveFeedback } from '../src/wave/WaveFeedback'

const makeTrack = (id: number, artist: string, providerId = 'local'): LibraryTrack => ({
  providerId, trackId: String(id), artist, title: 'Track ' + id, durationMs: 180_000, album: null, artwork: null,
  metadata: { genre: 'Ambient', tags: '"field recording" instrumental' },
  addedOrder: id, favorite: false, likedAt: null, likeOrder: null, lastPlayed: null, missing: false,
})
const request = (session = 1): WaveRequest => ({ session, current: null, upcoming: [], recent: [], failed: [] })
const sources = (overrides: Partial<WaveSources> = {}): WaveSources => ({
  library: () => ({ tracks: [], historyEnabled: true }), recommendations: () => [], catalogs: () => [],
  playable: () => true, search: async () => ({ tracks: [], next: [], failed: [] }),
  available: async () => true, retain: () => {}, ...overrides,
})

describe('Lumen Wave', () => {
  it('uses the existing listening journals, favorites and playlists and persists a derived profile', () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db)
    const track = makeTrack(1, 'An artist')
    library.save(track)
    library.apply({ kind: 'favorite', track, value: true })
    const id = library.apply({ kind: 'createPlaylist', name: 'Mix' })!
    library.apply({ kind: 'playlistTrack', id, track, value: true })
    library.apply({ kind: 'played', track })
    db.prepare(`INSERT INTO statistics_sessions(id,provider_id,track_id,title,artist,metadata,started_at,total_ms,qualified_at)
      VALUES ('one','local','1','Track 1','An artist','{}',?,90_000,?)`).run(Date.now() - 90_000, Date.now())
    const profiles = new WaveProfileStore(db)
    const profile = profiles.build(library.tracks(), true, Date.now())
    expect(profile.interactions.get(trackKey(track))).toMatchObject({ plays: 1, ms: 90_000, playlists: 1 })
    expect(profile.artists.get('an artist')?.weight).toBeGreaterThan(5)
    expect(profile.genres.has('ambient')).toBe(true)
    expect(profile.tags.has('field recording')).toBe(true)
    const stored = JSON.parse(String(db.prepare('SELECT value FROM wave_profile').get()?.value))
    expect(stored.artists[0][0]).toBe('an artist')
    expect(profiles.build(library.tracks(), false, Date.now()).interactions.get(trackKey(track)))
      .toEqual({ plays: 0, ms: 0, last: 0, playlists: 1 })
  })

  it('upgrades a database with statistics without rewriting the existing rows', () => {
    using db = new DatabaseSync(':memory:')
    migrate(db, migrations.slice(0, 12))
    db.exec(`INSERT INTO statistics_sessions(id,provider_id,track_id,title,metadata,started_at,total_ms)
      VALUES ('old','local','1','Track 1','{}',1,2000)`)
    migrate(db)
    migrate(db)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(migrations.length)
    expect(db.prepare('SELECT id,total_ms FROM statistics_sessions').get()).toMatchObject({ id: 'old', total_ms: 2000 })
    expect(db.prepare('SELECT count(*) AS total FROM wave_profile').get()?.total).toBe(0)
  })

  it('fills a bounded queue with unplayed local tracks, checks files and avoids duplicate recordings and artist runs', async () => {
    using db = openDatabase(':memory:')
    const missing = makeTrack(1, 'Artist A')
    const local = makeTrack(2, 'Artist A')
    const copy = { ...local, trackId: 'other-copy' }
    const tracks = [missing, local, copy, ...Array.from({ length: 14 }, (_, i) =>
      makeTrack(i + 3, i < 6 ? 'Artist A' : 'Artist ' + i))]
    const wave = new WaveService(sources({
      library: () => ({ tracks, historyEnabled: true }),
      available: async track => track.trackId !== missing.trackId,
    }), new WaveProfileStore(db), new WaveFeedback(db))
    wave.start(1)
    const batch = await wave.next(request())
    expect(batch.tracks).toHaveLength(waveQueueSize)
    expect(batch.tracks).not.toContainEqual(missing)
    expect(batch.tracks.filter(track => track.title === local.title)).toHaveLength(1)
    expect(batch.tracks.some((track, i) => i >= 2 && track.artist === batch.tracks[i - 1]?.artist &&
      track.artist === batch.tracks[i - 2]?.artist)).toBe(false)
    const next = await wave.next({ ...request(), current: batch.tracks[0]!, upcoming: batch.tracks.slice(1, 5) })
    const keys = [...batch.tracks.slice(0, 5), ...next.tracks].map(trackKey)
    expect(new Set(keys).size).toBe(keys.length)
    wave.stop()
  })

  it('waits before repeating a small library and excludes a watched track that failed', async () => {
    using db = openDatabase(':memory:')
    const track = makeTrack(1, 'Artist')
    const wave = new WaveService(sources({ library: () => ({ tracks: [track], historyEnabled: true }) }),
      new WaveProfileStore(db), new WaveFeedback(db))
    wave.start(1)
    expect((await wave.next({ ...request(), recent: [{ track, at: Date.now() }] })).tracks).toEqual([])
    expect((await wave.next({ ...request(), recent: [{ track, at: Date.now() - waveRepeatInterval - 1000 }] })).tracks)
      .toEqual([track])
    expect((await wave.next({ ...request(), failed: [track] })).tracks).toEqual([])
    wave.stop()
  })

  it('reserves space for discovery even when the strongest matches are favorites', async () => {
    using db = openDatabase(':memory:')
    const favorites = Array.from({ length: 10 }, (_, i) => ({ ...makeTrack(i + 1, 'Favorite ' + i), favorite: true }))
    const fresh = [makeTrack(11, 'New Artist'), makeTrack(12, 'Another Artist')].map(track => ({ ...track, metadata: {} }))
    const wave = new WaveService(sources({
      library: () => ({ tracks: [...favorites, ...fresh], historyEnabled: true }),
    }), new WaveProfileStore(db), new WaveFeedback(db))
    wave.start(1)
    const batch = await wave.next(request())
    expect(batch.tracks.slice(0, 3).some(track => !track.favorite)).toBe(true)
    expect(batch.tracks.filter(track => !track.favorite)).toHaveLength(2)
    wave.stop()
  })

  it('paginates catalog searches, verifies playable SoundCloud results and cancels outdated sessions', async () => {
    using db = openDatabase(':memory:')
    const available = makeTrack(7, 'SoundCloud Artist', 'soundcloud')
    const blocked = makeTrack(8, 'Blocked Artist', 'soundcloud')
    const retain = vi.fn()
    const search = vi.fn<WaveSources['search']>().mockResolvedValue({
      tracks: [available, blocked], next: [{ providerId: 'soundcloud', cursor: '30' }], failed: [],
    })
    const ready = vi.fn<WaveSources['available']>(async track => track.trackId === available.trackId)
    const wave = new WaveService(sources({ catalogs: () => ['soundcloud'], search, available: ready, retain }),
      new WaveProfileStore(db), new WaveFeedback(db))
    wave.start(1)
    const first = wave.next(request())
    expect(wave.next(request())).toBe(first)
    expect((await first).tracks).toEqual([])
    await wave.next(request())
    const batch = await wave.next(request())
    expect(batch.tracks.map(trackKey)).toEqual([trackKey(available)])
    expect(ready).toHaveBeenCalledTimes(2)
    expect(search).toHaveBeenCalledTimes(1)
    expect(retain).toHaveBeenLastCalledWith(batch.tracks)
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now')
    try {
      for (let i = 1; i <= 6; i++) {
        clock.mockReturnValue(now + i * 4000)
        await wave.next(request())
      }
      expect(search.mock.calls.at(-1)?.slice(0, 2)).toEqual([
        search.mock.calls[0]?.[0], [{ providerId: 'soundcloud', cursor: '30' }],
      ])
    } finally { clock.mockRestore() }
    wave.invalidate()
    const pending = wave.next(request())
    wave.stop(1)
    expect(search.mock.calls[0]?.[2].aborted).toBe(true)
    expect((await pending).tracks).toEqual([])
    wave.start(2)
    wave.stop(1)
    expect((await wave.next(request())).tracks).toEqual([])
    await wave.next(request(2))
    expect(search).toHaveBeenCalledTimes(8)
    wave.stop()
  })

  it('keeps playing local files when the catalog is unavailable', async () => {
    using db = openDatabase(':memory:')
    const track = makeTrack(1, 'Local Artist')
    const wave = new WaveService(sources({
      library: () => ({ tracks: [track], historyEnabled: false }), catalogs: () => ['soundcloud'],
      search: async () => { throw new Error('Offline') },
    }), new WaveProfileStore(db), new WaveFeedback(db))
    wave.start(1)
    expect((await wave.next(request())).tracks).toEqual([track])
    wave.stop()
  })

  it('runs the existing player and listening observer and ignores a late fill after manual play', async () => {
    const tracks = Array.from({ length: 9 }, (_, i) => makeTrack(i, 'Local Artist ' + i))
    const observer = { begin: vi.fn(), finish: vi.fn(), anchor: vi.fn(), progress: vi.fn() }
    const playback = new PlaybackEngine<LibraryTrack>(undefined, undefined, observer)
    let emit: ((event: PlaybackEvent) => void) | undefined
    playback.register('local', callback => {
      emit = callback
      return { play: async () => {}, dispose: async () => {}, pause: async () => {}, resume: async () => {} }
    })
    playback.toggleRepeat()
    const stopWave = vi.fn(async () => {})
    let release!: (batch: WaveBatch) => void
    const refill = new Promise<WaveBatch>(resolve => { release = resolve })
    const fillWave = vi.fn().mockResolvedValueOnce({ tracks: tracks.slice(0, 8), retryMs: 1000 }).mockReturnValue(refill)
    const wave = new WavePlayback(playback, { startWave: async () => {}, stopWave, fillWave }, () => true)
    await wave.start()
    await vi.waitFor(() => expect(playback.state().phase).toBe('Playing'))
    for (let i = 1; i < 3; i++) {
      emit?.({ type: 'ended' })
      await vi.waitFor(() => expect(playback.state().phase).toBe('Playing'))
      expect(currentTrack(playback.state())).toEqual(tracks[i])
    }
    expect(fillWave).toHaveBeenCalledTimes(2)
    expect(observer.begin.mock.calls.map(([track]) => track.trackId)).toEqual(['0', '1', '2'])
    expect(observer.finish.mock.calls.filter(([outcome]) => outcome === 'ended')).toHaveLength(2)
    await playback.play(tracks[8]!, [tracks[8]!])
    release({ tracks, retryMs: 1000 })
    await Promise.resolve()
    expect(stopWave).toHaveBeenCalledOnce()
    expect(playback.state()).toMatchObject({ mode: 'manual', repeat: 'one', queue: [{ track: tracks[8] }] })
  })

  it('validates fill IPC arguments before processing them', () => {
    const track = makeTrack(1, 'Artist')
    expect(parseWaveRequest({ ...request(), current: track }).current).toEqual({ providerId: 'local', trackId: '1' })
    expect(() => parseWaveRequest({ ...request(0) })).toThrow()
    expect(() => parseWaveRequest({ ...request(), upcoming: Array(9).fill(track) })).toThrow()
    expect(() => parseWaveRequest({ ...request(), recent: [{ track, at: Infinity }] })).toThrow()
  })
})
