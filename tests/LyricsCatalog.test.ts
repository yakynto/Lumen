import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { evaluateLyrics, lyricsSearchQueries, timingOf, type LyricsCandidate } from '../src/lyrics/LyricsCandidates'
import { parseLyricsFormat } from '../src/lyrics/LyricsFormats'
import { LyricsProviderManager, type LyricsCatalog } from '../src/lyrics/LyricsProviderManager'
import { LyricsService } from '../src/lyrics/LyricsService'
import { lyricsDefaults, type LyricsLine } from '../src/types/lyrics'
import type { Track } from '../src/types/track'

const signature = { title: 'Группа крови', artist: 'Кино', album: 'Группа крови', durationSeconds: 285 }
const track: Track = { ...signature, trackId: '42', providerId: 'local', durationMs: 285_000, artwork: null, metadata: {} }
const line: LyricsLine = { timeMs: 1000, text: 'Тестовая строка' }
const base: LyricsCandidate = { ...signature, key: 'main', match: { status: 'synced', fileOffsetMs: 0, lines: [line] } }
const plain: LyricsCandidate = { ...base, key: 'text', match: { status: 'plain', text: 'Тестовая строка' } }
const provider = (id: string, search: LyricsCatalog['search'], cache: LyricsCatalog['cache'] = 'session'): LyricsCatalog => ({
  id, name: id, prefetch: cache === 'allowed', cache, search,
})

describe('recording identity and imported formats', () => {
  it('uses transliteration, production credits, collaboration credits and decorations without matching a different artist', () => {
    expect(lyricsSearchQueries({ ...signature, title: 'Gruppa Krovi', artist: 'Kino' })).toContainEqual({
      title: 'группа крови', artist: 'кино',
    })
    expect(evaluateLyrics({ ...signature, title: '「Группа крови」 (prod. by Another Artist)' }, base)?.match.status).toBe('synced')
    expect(evaluateLyrics({ ...signature, title: 'Группа крови (feat. B)' }, { ...base, artist: 'Кино & B' })).toBeTruthy()
    expect(evaluateLyrics(signature, { ...base, artist: 'Кино Cover Band' })).toBeNull()
    expect(evaluateLyrics(signature, { ...base, durationSeconds: 292 })).toBeNull()
  })

  it('offers original words without sync for a tempo edit and rejects covers and remixes', () => {
    expect(evaluateLyrics({ ...signature, title: 'Группа крови (Slowed + Reverb)', durationSeconds: 328 }, base))
      .toMatchObject({ original: true, match: { status: 'plain' } })
    for (const edition of ['Night Remix', 'Cover', 'Live', 'Instrumental']) {
      expect(evaluateLyrics({ ...signature, title: `Группа крови (${edition})` }, base)).toBeNull()
    }
    expect(evaluateLyrics({ ...signature, durationSeconds: 0 }, base)?.match.status).toBe('plain')
  })

  it('preserves TTML syllables, translations, romanization, voices and explicit end times', () => {
    const data = `<tt xmlns:ttm="http://www.w3.org/ns/ttml#metadata">
      <body><div><p begin="1s" end="3s" ttm:agent="A"><span begin="0ms" end="500ms">Hel</span><span begin="500ms" end="1s">lo</span>
      <span ttm:role="x-translation">Привет</span><span ttm:role="x-romanization">Q</span><span ttm:role="x-bg">(Hello)</span></p>
      <p begin="1s" end="2s" ttm:agent="B">Other voice</p><p begin="5s">Later</p></div></body></tt>`
    const match = parseLyricsFormat('ttml', data)!
    expect(timingOf(match)).toBe('syllable')
    expect(match).toMatchObject({ lines: [
      { text: 'Hello', timeMs: 1000, endMs: 3000, voice: 'A', translation: 'Привет', romanization: 'Q', background: '(Hello)',
        duet: [{ voice: 'B', endMs: 2000 }], words: [{ timeMs: 1000, endMs: 1500 }, { timeMs: 1500, endMs: 2000 }] },
      { text: 'Later', timeMs: 5000 },
    ] })
    expect(parseLyricsFormat('ttml', '<!DOCTYPE tt SYSTEM "file:///test"><tt/>')).toBeNull()
  })

  it('imports SRT and WebVTT with authored end times, retaining line-only cues when word times are absent', () => {
    const srt = parseLyricsFormat('srt', '1\r\n00:00:01,040 --> 00:00:02,300\r\n<i>Тест</i>')!
    expect(srt).toMatchObject({ lines: [{ timeMs: 1040, endMs: 2300, text: 'Тест' }] })
    expect(timingOf(srt)).toBe('line')
    expect(parseLyricsFormat('vtt', 'WEBVTT\n\n00:01.000 --> 00:03.000 align:start\n<v Duo>Hello <00:02.000>world'))
      .toMatchObject({ lines: [{ text: 'Hello world', voice: 'Duo', words: [{ timeMs: 1000, endMs: 2000 }, { timeMs: 2000, endMs: 3000 }] }] })
  })
})

describe('catalog service', () => {
  it('isolates provider errors, prefers equally exact sync and remembers the selected variant with its own offset', async () => {
    const db = openDatabase(':memory:')
    try {
      new TrackLibrary(db).save(track)
      const bad = provider('wikisource', async () => { throw new Error('offline') })
      const known = provider('lrclib', async () => [base, plain])
      const service = new LyricsService(db, new LyricsProviderManager(db, [bad, known]))
      const initial = await service.lookup(track, null, false, lyricsDefaults)
      expect(initial.variant?.timing).toBe('line')
      expect(service.statuses()).toContainEqual({ id: 'wikisource', availability: 'unavailable' })
      const selected = initial.variants!.find(item => item.timing === 'plain')!.id
      await service.select(track, selected, lyricsDefaults)
      service.setOffset(track, -400, selected)
      service.setOffset(track, 350, initial.variant!.id)

      const reopened = new LyricsService(db, new LyricsProviderManager(db, [known]))
      expect(await reopened.lookup(track, null, false, lyricsDefaults)).toMatchObject({
        variant: { id: selected }, offsetMs: -400, match: { status: 'plain' }, pinned: true,
      })
      expect(await reopened.select(track, null, lyricsDefaults)).toMatchObject({ offsetMs: 350, match: { status: 'synced' } })
      expect(db.prepare('SELECT * FROM lyrics_provider_cache').all()).toEqual([])
    } finally { db.close() }
  })

  it('uses permitted positive caches and a negative cache across restarts without losing user data on cleanup', async () => {
    const db = openDatabase(':memory:')
    try {
      new TrackLibrary(db).save(track)
      const allowed = vi.fn(async () => [plain])
      const misses = vi.fn(async () => [])
      const sources = [provider('openhymnal', allowed, 'allowed'), provider('lrclib', misses)]
      const service = new LyricsService(db, new LyricsProviderManager(db, sources))
      await service.lookup(track, null, false, lyricsDefaults)
      await new LyricsService(db, new LyricsProviderManager(db, sources)).lookup(track, null, false, lyricsDefaults)
      expect(allowed).toHaveBeenCalledTimes(1)
      expect(misses).toHaveBeenCalledTimes(1)
      service.saveImport(track, 'srt', '1\n00:00:01,000 --> 00:00:02,000\nMy text')
      service.clearCache()
      expect((await service.lookup(track, null, false, lyricsDefaults)).match).toMatchObject({ status: 'synced', lines: [{ text: 'My text' }] })
      expect(db.prepare('SELECT * FROM lyrics_provider_cache').all()).toEqual([])
    } finally { db.close() }
  })

  it('aborts obsolete lookups on track change and does not cache their results', async () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      library.save(track)
      let interrupt: AbortSignal | undefined
      const catalog = provider('lrclib', async (_track, signal) => {
        interrupt = signal
        return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      })
      const service = new LyricsService(db, new LyricsProviderManager(db, [catalog]))
      const pending = service.lookup(track, null, false, lyricsDefaults)
      const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      await vi.waitFor(() => expect(interrupt).toBeDefined())
      service.focus(null)
      await rejected
      expect(interrupt?.aborted).toBe(true)
      expect(db.prepare('SELECT * FROM lyrics_provider_cache').all()).toEqual([])
    } finally { db.close() }
  })
})
