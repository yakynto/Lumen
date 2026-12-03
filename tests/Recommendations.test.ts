import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { analyzeSamples, analysisRate, isAcousticFeatures } from '../src/recommendations/acousticFeatures'
import { AudioAnalysisService } from '../src/recommendations/AudioAnalysisService'
import { RecommendationCache } from '../src/recommendations/RecommendationCache'
import { RecommendationService } from '../src/recommendations/RecommendationService'
import { RegionalTrendingService, type ChartSelection } from '../src/recommendations/RegionalTrendingService'
import { musicFeatures, TrackSimilarityService } from '../src/recommendations/TrackSimilarityService'
import { trackLanguage } from '../src/recommendations/trackLanguage'
import { trackPopularity } from '../src/recommendations/trackPopularity'
import { matchesRecording } from '../src/recommendations/recordings'
import { soundCloudAvailability } from '../src/main/recommendationAvailability'
import { trackKey, type Track } from '../src/types/track'

const song = (id: number, title: string, artist: string, genre: string, tags = ''): Track => ({
  providerId: 'soundcloud', trackId: String(id), title, artist, album: null, artwork: null, durationMs: 150_000,
  metadata: { genre, tags, permalink: 'https://soundcloud.com/artist/track-' + id },
})
const chart = [song(1, 'First Hit', 'Chart Artist', 'pop'), song(2, 'Growing', 'Other Chart Artist', 'soul')]
const phonk = [song(10, 'Sharp', 'Seed', 'PHONK', 'dark cowbell 808'), song(11, 'Street', 'Seed 2', 'drift phonk', 'dark 808'),
  song(12, 'Midnight', 'Seed 3', 'phonk', 'dark cowbell')]
const alternatives = [song(20, 'Same', 'Seed', 'phonk', 'dark cowbell 808'), song(21, 'Slide', 'New Artist', 'drift phonk', 'dark cowbell 808'),
  song(22, 'Low', 'Another Artist', 'phonk', 'dark 808'), song(23, 'Loud', 'Rock Artist', 'indie rock', 'guitar'),
  song(24, 'Night', 'House Artist', 'deep house', 'hypnotic'), song(25, 'Blocked', 'Blocked Artist', 'phonk', 'dark cowbell 808'),
  song(26, 'Sharp', 'Seed', 'phonk'), song(27, 'Slide [Official Audio]', 'New Artist', 'phonk', 'dark cowbell')]

function harness(db: ReturnType<typeof openDatabase>) {
  const library = new TrackLibrary(db)
  const cache = new RecommendationCache(db)
  const audio = new AudioAnalysisService(cache, () => null, async () => null, 0)
  const charts = new RegionalTrendingService(async () => { throw new Error('Unexpected chart request') })
  const selection: ChartSelection = { source: {
    provider: 'tuneping', countries: ['KZ', 'RU'], through: '2026-11-29',
  }, entries: chart.map(track => ({ title: track.title, artist: track.artist! })) }
  const radio = vi.spyOn(charts, 'radioCharts').mockResolvedValue(selection)
  const apple = vi.spyOn(charts, 'appleCharts').mockResolvedValue({
    source: { ...selection.source, provider: 'appleMusic', through: selection.source.through! }, limited: false,
    entries: chart.map((track, index) => ({ id: track.trackId, title: track.title, artist: track.artist!,
      durationMs: track.durationMs!, rank: index + 1, score: 1 - index * 0.1 })),
  })
  const search = vi.fn(async (query: string) => ({ tracks: chart.find(item => query.includes(item.title)) ? chart : alternatives,
    next: [], failed: [] }))
  const chartPlayable = vi.fn(async (_track: Track): Promise<'playable' | 'blocked' | 'unknown'> => 'playable')
  const service = new RecommendationService(cache, audio, charts, {
    tracks: () => library.tracks(), providers: () => ['local', 'soundcloud'], catalogs: () => ['soundcloud'],
    chartProvider: 'soundcloud', search, available: async track => track.trackId !== '25',
    chartPlayable,
  })
  const like = (track: Track, value = true) => {
    library.retainCatalogTracks([track], { kind: 'favorite', track, value })
  }
  return { service, cache, library, radio, apple, search, chartPlayable, like, selection, audio }
}

describe('recommendations', () => {
  it('keeps the ordered regional selection when likes change and applies the latest profile on manual refresh', async () => {
    const db = openDatabase(':memory:')
    try {
      const { service, like, apple, search } = harness(db)
      const regional = await service.get('normal')
      expect(regional).toMatchObject({ mode: 'popular', tracks: chart.map(item => ({ trackId: item.trackId })),
        source: { countries: ['KZ', 'RU'] } })
      expect(search).toHaveBeenCalledWith('Chart Artist First Hit', ['soundcloud'], expect.any(AbortSignal))
      like(chart[0]!)
      expect(await service.get('cached')).toEqual(regional)
      like(chart[0]!, false)
      like(phonk[0]!)
      expect(await service.get('normal')).toEqual(regional)
      expect(apple).toHaveBeenCalledTimes(1)
      const personal = await service.get('refresh')
      expect(personal).toMatchObject({ mode: 'personal', source: null, tracks: [alternatives[0], alternatives[1], alternatives[2]] })
      for (const track of phonk.slice(1)) like(track)
      expect(await service.get('normal')).toEqual(personal)
      const result = await service.get('refresh')
      expect(result.mode).toBe('personal')
      expect(result.source).toBeNull()
      expect(result.tracks[0]?.artist).toBe('Seed')
      expect(result.tracks.filter(track => track.title.startsWith('Slide'))).toHaveLength(1)
      expect(result.tracks.some(track => ['25', '26'].includes(track.trackId))).toBe(false)
      expect(result.tracks.some(track => chart.some(hit => hit.trackId === track.trackId))).toBe(false)
      for (const track of phonk) like(track, false)
      expect(await service.get('normal')).toEqual(result)
      expect((await service.get('refresh')).mode).toBe('popular')
    } finally { db.close() }
  })

  it('defers history ranking until refresh and persists exactly the remaining rows across restart', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'lumen-rec-')), path = join(folder, 'library.sqlite')
    let db = openDatabase(path)
    try {
      const first = harness(db)
      first.like(phonk[0]!)
      first.like(song(31, 'Rock seed', 'Seed Four', 'indie rock', 'guitar'))
      first.like(song(32, 'Deep seed', 'Seed Five', 'deep house', 'hypnotic'))
      const result = await first.service.get('normal')
      expect(result.mode).toBe('personal')
      expect(result.tracks.map(track => track.metadata.genre)).toEqual(expect.arrayContaining(['indie rock', 'deep house']))
      expect(result.tracks.some(track => track.trackId === '25')).toBe(false)
      const slide = result.tracks.find(track => track.trackId === '21' || track.trackId === '27')!
      first.library.retainCatalogTracks([slide], { kind: 'played', track: slide })
      expect(await first.service.get('cached')).toEqual(result)
      const reranked = await first.service.get('refresh')
      expect(reranked.tracks.findIndex(track => track.trackId === slide.trackId))
        .toBeGreaterThan(result.tracks.findIndex(track => track.trackId === slide.trackId))
      first.service.hide(slide)
      first.like(reranked.tracks.find(track => track.title !== slide.title)!)
      const expected = await first.service.get('cached')
      db.close()
      db = openDatabase(path)
      const reopened = harness(db)
      const saved = await reopened.service.get('cached')
      expect(saved).toEqual(expected)
      expect(await reopened.service.get('normal')).toEqual(expected)
      expect(saved.tracks.map(track => track.title)).not.toContain('Slide')
      expect(saved.tracks.map(track => track.title)).not.toContain('Slide [Official Audio]')
      expect(reopened.search).not.toHaveBeenCalled()
    } finally { db.close(); await rm(folder, { force: true, recursive: true }) }
  })

  it('refreshes after 24 hours only on entry and retains the regional version if the source has an outage', async () => {
    const db = openDatabase(':memory:')
    try {
      const first = harness(db)
      const initial = await first.service.get('normal')
      const hit = first.cache.read('popular-apple')!
      const displayed = first.cache.read('displayed')!
      first.cache.write('popular-apple', hit.value, Date.now() - 86_401_000)
      first.cache.write('displayed', displayed.value, Date.now() - 86_401_000)
      const restarted = harness(db)
      restarted.apple.mockResolvedValue(null)
      expect(await restarted.service.get('cached')).toEqual(initial)
      expect(restarted.apple).not.toHaveBeenCalled()
      expect(await restarted.service.get('normal')).toMatchObject({ stale: true, source: { countries: ['KZ', 'RU'] } })
      expect(restarted.apple).toHaveBeenCalledWith(expect.any(AbortSignal))
      const recovered = harness(db)
      expect(await recovered.service.get('normal')).toMatchObject({ stale: false, mode: 'popular' })
    } finally { db.close() }
  })

  it('updates taste on likes without searching for candidates or writing a new selection', async () => {
    const db = openDatabase(':memory:')
    try {
      const { service, cache, like, search, radio, audio } = harness(db)
      const initial = await service.get('normal')
      const saved = cache.read('displayed')
      const analyze = vi.spyOn(audio, 'input')
      search.mockClear()
      radio.mockClear()
      vi.useFakeTimers()
      like(chart[0]!)
      service.profileChanged()
      await vi.advanceTimersByTimeAsync(150)
      expect(analyze).toHaveBeenCalledWith(expect.objectContaining({ trackId: chart[0]!.trackId }))
      like(phonk[0]!)
      service.profileChanged()
      await vi.advanceTimersByTimeAsync(150)
      expect(analyze).toHaveBeenCalledWith(expect.objectContaining({ trackId: phonk[0]!.trackId }))
      expect(search).not.toHaveBeenCalled()
      expect(radio).not.toHaveBeenCalled()
      expect(cache.read('displayed')).toEqual(saved)
      expect(await service.get('normal')).toEqual(initial)
      service.close()
    } finally { vi.useRealTimers(); db.close() }
  })

  it('uses no global fallback and leaves an established profile empty when nothing sounds similar', async () => {
    const db = openDatabase(':memory:')
    try {
      const { service, apple, radio, like, search } = harness(db)
      apple.mockResolvedValue(null)
      expect(await service.get('normal')).toMatchObject({ source: null, tracks: [], mode: 'popular' })
      expect(radio).not.toHaveBeenCalled()
      for (const track of phonk) like(track)
      search.mockResolvedValue({ tracks: chart, next: [], failed: [] })
      expect(await service.get('refresh')).toMatchObject({ source: null, mode: 'personal', tracks: [] })
    } finally { db.close() }
  })

  it('skips wrong versions before probing and replaces a blocked recording with the next chart entry', async () => {
    const db = openDatabase(':memory:')
    try {
      const { service, search, chartPlayable } = harness(db)
      const first = chart[0]!, next = chart[1]!
      search.mockResolvedValue({ tracks: [
        { ...first, trackId: '51', durationMs: 30_000 },
        { ...first, trackId: '52', title: first.title + ' (Remix)' },
        { ...first, trackId: '53', artist: next.artist },
        first, next,
      ], next: [], failed: [] })
      chartPlayable.mockImplementation(async track => track.trackId === first.trackId ? 'blocked' : 'playable')
      expect((await service.get('refresh')).tracks.map(track => track.trackId)).toEqual([next.trackId])
      expect(new Set(chartPlayable.mock.calls.map(([track]) => track.trackId))).toEqual(new Set([first.trackId, next.trackId]))
    } finally { db.close() }
  })

  it('requires musical evidence before popularity or a familiar artist can affect the order', async () => {
    const db = openDatabase(':memory:')
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    try {
      const { service, like, search } = harness(db)
      like({ ...phonk[0]!, metadata: { ...phonk[0]!.metadata, language: 'ru' } })
      const sameGenreOnly = { ...alternatives[0]!, metadata: { ...alternatives[0]!.metadata, tags: '',
        playCount: Number.MAX_SAFE_INTEGER } }
      const unfamiliarLanguage = { ...alternatives[2]!, metadata: { ...alternatives[2]!.metadata, language: 'ja' } }
      const strongMatch = { ...alternatives[1]!, metadata: { ...alternatives[1]!.metadata, language: 'ja',
        genre: 'phonk', playCount: 0, likeCount: 0 } }
      search.mockResolvedValue({ tracks: [sameGenreOnly, unfamiliarLanguage, strongMatch], next: [], failed: [] })
      expect((await service.get('refresh')).tracks).toEqual([strongMatch])
      expect(debug).toHaveBeenCalledWith('[recommendations]', expect.objectContaining({
        similarity: expect.any(Number), finalScore: expect.any(Number), popularity: expect.objectContaining({ plays: 0, likes: 0 }),
      }))
    } finally { debug.mockRestore(); db.close() }
  })

  it('keeps unspecified language and popularity unknown', () => {
    const track = { ...phonk[0]!, artist: 'Почему ты меня не любишь' }
    expect(trackLanguage(track)).toBeNull()
    expect(trackPopularity(track, null)).toMatchObject({ plays: null, likes: null, likeRate: null, measured: null })
  })

  it('can select a third track by the same artist and leaves later repetitions unfilled', async () => {
    const db = openDatabase(':memory:')
    try {
      const { service, like, search } = harness(db)
      like(phonk[0]!)
      const tracks = [0, 1, 2, 4].map(index => ({ ...alternatives[index]!, artist: phonk[0]!.artist,
        metadata: { ...alternatives[index]!.metadata, genre: 'phonk', tags: 'dark cowbell 808' } }))
      search.mockResolvedValue({ tracks, next: [], failed: [] })
      expect((await service.get('refresh')).tracks).toEqual(tracks.slice(0, 3))
    } finally { db.close() }
  })

  it('matches versions by recording credit and rejects known unavailable versions', async () => {
    const db = openDatabase(':memory:')
    try {
      const radio = chart[0]!
      expect(matchesRecording({ ...radio, title: 'Chart Artist — First Hit [Official Audio]' }, radio.title, radio.artist!)).toBe(2)
      expect(matchesRecording({ ...radio, title: 'First Hit (spED Up)' }, radio.title, radio.artist!)).toBe(0)
      expect(matchesRecording({ ...radio, title: 'First Hit feat. Helene (Twigle Remix)' }, radio.title, radio.artist!)).toBe(0)
      expect(matchesRecording({ ...radio, artist: 'A cover artist' }, radio.title, radio.artist!)).toBe(0)
      const fetch = vi.fn(async () => new Response(null, { status: 404 }))
      const available = soundCloudAvailability(new RecommendationCache(db), fetch)
      expect(await available(radio, new AbortController().signal)).toBe(false)
      expect(await available(radio, new AbortController().signal)).toBe(false)
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(await available({ ...radio, metadata: { ...radio.metadata, recommendationPlayable: false } })).toBe(false)
    } finally { db.close() }
  })

  it('skips failed widget versions from the chart on the next read without searching again', async () => {
    const db = openDatabase(':memory:')
    try {
      const { service, cache, search } = harness(db)
      const track = (await service.get('normal')).tracks[0]!
      const available = soundCloudAvailability(cache, async () => Response.json({ type: 'rich' }))
      expect(await available(track, new AbortController().signal)).toBe(true)
      service.reportPlaybackFailure(track)
      expect(await available(track)).toBe(false)
      search.mockClear()
      expect((await service.get('cached')).tracks).not.toContainEqual(track)
      expect(search).not.toHaveBeenCalled()
      cache.write('check:playback:' + trackKey(track), true, Date.now() - 30 * 60_000 - 1)
      expect(await available(track)).toBe(true)
    } finally { db.close() }
  })

  it('labels the global fallback with its actual chart type and parses public radio rankings', async () => {
    const through = new Date().toISOString().slice(0, 10)
    const fetch = vi.fn(async () => Response.json({ window: { to: through }, data: [
      { rank: 2, track: { title: 'Silver', artist: { name: 'Example' } } },
      { rank: 1, track: { title: 'First', artist_credit: 'Example' } },
      { rank: 1, track: { title: ['Wrong'], artist_credit: 'Example' } },
    ] }))
    const service = new RegionalTrendingService(fetch)
    expect(await service.radioCharts(false, new AbortController().signal)).toEqual({
      source: { provider: 'tuneping', countries: [], through }, entries: [{ title: 'First', artist: 'Example' }, { title: 'Silver', artist: 'Example' }],
    })
  })
})

describe('acoustic analysis', () => {
  function signal(bpm: number, frequency: number, pulse: boolean) {
    return Float32Array.from({ length: analysisRate * 8 }, (_, i) => {
      const seconds = i / analysisRate
      const envelope = pulse ? Math.exp(-14 * (seconds % (60 / bpm))) : 0.45
      return envelope * Math.sin(2 * Math.PI * frequency * seconds)
    })
  }

  it('measures periodic onsets, differentiates timbre and recognizes silence', () => {
    const original = analyzeSamples([signal(122, 108, true)])!
    const similar = analyzeSamples([signal(120, 112, true)])!
    const contrasting = analyzeSamples([signal(90, 2200, false)])!
    expect(isAcousticFeatures(original)).toBe(true)
    expect(original.bpm).toBeCloseTo(122, -1)
    expect(original.texture[2]).toBeGreaterThan(contrasting.texture[2]!)
    expect(analyzeSamples([new Float32Array(analysisRate)])).toBeNull()
    const comparator = new TrackSimilarityService()
    const info = song(99, 'Unknown', 'Unknown', '')
    const baseline = musicFeatures(info, original)
    expect(comparator.compare(baseline, musicFeatures(info, similar))).toBeGreaterThan(0.70)
    expect(comparator.compare(baseline, musicFeatures(info, contrasting))).toBeLessThan(0.59)
  })
})
