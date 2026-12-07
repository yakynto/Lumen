import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/database/database'
import { parseWaveSeed, parseWaveSettings } from '../src/main/waveRequests'
import type { LibraryTrack } from '../src/types/library'
import { defaultWaveSettings, type WaveSettings } from '../src/types/wave'
import { matchesWaveSettings, waveBalance, waveDirection } from '../src/wave/WaveDirection'
import { WaveFeedback } from '../src/wave/WaveFeedback'
import { WaveProfileStore } from '../src/wave/WaveProfile'
import { WaveService } from '../src/wave/WaveService'
import type { WaveSources } from '../src/wave/WaveCandidates'

const song = (trackId: string, artist = 'Artist ' + trackId, metadata: LibraryTrack['metadata'] = {}): LibraryTrack => ({
  providerId: 'local', trackId, title: 'Track ' + trackId, artist, durationMs: 180_000, album: null, artwork: null, metadata,
  addedOrder: 1, missing: false, favorite: false, likeOrder: null, likedAt: null, lastPlayed: null,
})
const request = { session: 1, current: null, upcoming: [], recent: [], failed: [] }

describe('Wave preferences and directions', () => {
  it('validates filters, percentages and launched objects at the IPC boundary', () => {
    expect(parseWaveSettings({ ...defaultWaveSettings, genres: ['Indie Rock', 'indie rock'] }).genres).toEqual(['indie rock'])
    expect(() => parseWaveSettings({ ...defaultWaveSettings, diversity: 101 })).toThrow()
    expect(() => parseWaveSettings({ ...defaultWaveSettings, balance: { familiar: 100, similar: 30, experimental: 0 } })).toThrow()
    expect(() => parseWaveSettings({ ...defaultWaveSettings, language: 'unexpected' })).toThrow()
    expect(parseWaveSeed({ kind: 'playlist', id: 3 })).toEqual({ kind: 'playlist', id: 3 })
    expect(parseWaveSeed({ kind: 'track', track: song('1') })).toEqual({ kind: 'track', track: { providerId: 'local', trackId: '1' } })
    expect(() => parseWaveSeed({ kind: 'artist', track: { providerId: 'local' } })).toThrow()
  })

  it.each([
    ['calm', 'chill'], ['sad', 'sad'], ['dark', 'dark ambient'], ['energetic', 'energetic'],
    ['happy', 'uplifting'], ['aggressive', 'aggressive'], ['atmospheric', 'atmospheric'],
  ] as const)('uses metadata evidence for the %s mood', (mood, tag) => {
    const settings = { ...defaultWaveSettings, mood }
    expect(matchesWaveSettings(song('1', 'A', { tags: '"' + tag + '"' }), settings)).toBe(true)
    expect(matchesWaveSettings({ ...song('2'), title: tag }, settings)).toBe(false)
  })

  it('filters by real languages, genre evidence and registered source', () => {
    const rock = song('1', 'Uploader', { genre: 'indie rock', language: 'rus' })
    const filters = { ...defaultWaveSettings, genres: ['rock'], language: 'ru', source: 'local' } as const
    const settings: WaveSettings = { ...filters, genres: [...filters.genres] }
    expect(matchesWaveSettings(rock, settings)).toBe(true)
    expect(matchesWaveSettings({ ...rock, providerId: 'soundcloud' }, settings)).toBe(false)
    expect(matchesWaveSettings({ ...rock, title: 'Моё сердце и твоя любовь', metadata: { genre: 'rock' } }, settings)).toBe(false)
    expect(matchesWaveSettings({ ...rock, metadata: { genre: 'rock', tags: 'language=en' } }, { ...settings, language: 'en' })).toBe(true)
    expect(matchesWaveSettings({ ...rock, metadata: { genre: 'rock', language: 'es' } }, { ...settings, language: 'other' })).toBe(true)
    expect(matchesWaveSettings({ ...rock, metadata: { genre: 'rock', language: 'zz' } }, { ...settings, language: 'other' })).toBe(false)
    expect(matchesWaveSettings({ ...rock, metadata: { genre: 'jazz', language: 'ru' } }, settings)).toBe(false)
  })

  it('finds related tracks outside a playlist and gives a seeded artist priority', async () => {
    using db = openDatabase(':memory:')
    const anchor = song('1', 'Seed artist', { genre: 'ambient' })
    const sameArtist = song('2', 'Seed artist')
    const related = song('3', 'Another artist', { genre: 'ambient' })
    const other = song('4', 'Unrelated', { genre: 'metal' })
    const tracks = [other, anchor, sameArtist, related]
    const source: WaveSources = {
      playable: () => true, library: () => ({ tracks, historyEnabled: true }),
      available: async () => true, retain: () => {}, catalogs: () => [], recommendations: () => [],
      search: async () => ({ tracks: [], failed: [], next: [] }),
    }
    const service = new WaveService(source, new WaveProfileStore(db), new WaveFeedback(db))
    for (const kind of ['track', 'artist', 'playlist'] as const) {
      service.start(1, waveDirection(kind, [anchor]))
      const { tracks } = await service.next(request)
      expect(tracks).toContain(related)
      expect(tracks).not.toContain(other)
      if (kind === 'artist') expect(tracks.indexOf(sameArtist)).toBeLessThan(tracks.indexOf(related))
      service.stop()
    }
  })

  it('uses the four familiarity modes and applies preferences to the future queue', async () => {
    using db = openDatabase(':memory:')
    const familiar = { ...song('1', 'Seed', { genre: 'jazz' }), favorite: true, lastPlayed: Date.now() - 600_000, listenCount: 1 }
    const similar = song('2', 'New artist', { genre: 'jazz' })
    const experimental = song('3', 'Another artist', { genre: 'metal' })
    const tracks = [familiar, similar, experimental]
    const service = new WaveService({
      playable: () => true, library: () => ({ tracks, historyEnabled: true }),
      available: async () => true, retain: () => {}, catalogs: () => [], recommendations: () => [],
      search: async () => ({ tracks: [], failed: [], next: [] }),
    }, new WaveProfileStore(db), new WaveFeedback(db))
    service.start(1)
    expect((await service.next(request)).tracks).toHaveLength(3)
    service.configure({ ...defaultWaveSettings, familiarity: 'favorites' })
    expect((await service.next(request)).tracks[0]).toBe(familiar)
    service.configure({ ...defaultWaveSettings, familiarity: 'new' })
    expect((await service.next(request)).tracks.slice(0, 2)).toEqual(expect.arrayContaining([similar, experimental]))
    service.configure({ ...defaultWaveSettings, familiarity: 'similar' })
    expect(await service.next({ ...request, replan: true, current: familiar, upcoming: [experimental] }))
      .toMatchObject({ replace: true, tracks: [similar] })
    expect(waveBalance({ ...defaultWaveSettings, balance: { familiar: 0, similar: 50, experimental: 50 } }))
      .toEqual({ familiar: 0, similar: 0.5, experimental: 0.5 })
    service.stop()
  })
})
