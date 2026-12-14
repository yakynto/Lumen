import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate, migrations, openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { LyricsService } from '../src/lyrics/LyricsService'
import { LrclibProvider } from '../src/lyrics/LrclibProvider'
import { activeLyricsLine, parseLrc } from '../src/lyrics/lrc'
import { parseWordLyricsFile } from '../src/lyrics/lyricsFile'
import type { LyricsMatch } from '../src/types/lyrics'
import type { Track } from '../src/types/track'

const song: Track = { providerId: 'local', trackId: '42', title: 'Echo (Night Remix)', artist: 'Orbits',
  album: 'Signals', durationMs: 182_000, artwork: null, metadata: {} }
const tags = { title: song.title, artist: song.artist!, album: song.album, durationSeconds: 182 }
const record = { trackName: song.title.toLowerCase(), artistName: '  ORBITS ', albumName: song.album,
  duration: 183, instrumental: false, plainLyrics: 'Fixture line', syncedLyrics: '[00:01.25] Fixture line' }

it('uses actual LRC timestamps, file offset and blank cues, including when seeking backward', () => {
  const parsed = parseLrc('\uFEFF[ar:Test]\r\n[offset:+200]\r\n[00:04][00:01.5]First <00:01.51>line\r\n' +
    '[00:02.03]\r\n[00:01.500]Second voice\r\n[00:99.23]Invalid')!
  expect(parsed).toEqual({ status: 'synced', fileOffsetMs: 200, lines: [
    { timeMs: 1500, text: 'First line\nSecond voice' }, { timeMs: 2030, text: '' }, { timeMs: 4000, text: 'First line' },
  ] })
  const offset = 100 - parsed.fileOffsetMs
  expect([1399, 1400, 1930, 3900, 1600, 0].map(ms => activeLyricsLine(parsed.lines, ms, offset)))
    .toEqual([-1, 0, 1, 2, 0, -1])
  expect(parseLrc('[offset:50]\n[00:00.00]\nuntimed text')).toBeNull()
})

it('keeps only explicit complete word timings from Enhanced LRC and Lyricsfile', () => {
  expect(parseLrc('[00:01.00]<00:01.00>One <00:01.50>two<00:02.00>')?.lines[0]?.words)
    .toEqual([{ text: 'One ', timeMs: 1000, endMs: 1500 }, { text: 'two', timeMs: 1500, endMs: 2000 }])
  expect(parseLrc('[00:01.00]<00:01.00>One <00:01.50>two')?.lines[0]?.words).toBeUndefined()
  const lines = [{ text: 'One two', start_ms: 1000, end_ms: 2000, words: [
    { text: 'One ', start_ms: 1050, end_ms: 1400 }, { text: 'two', start_ms: 1450, end_ms: 1800 },
  ] }]
  expect(parseWordLyricsFile(JSON.stringify({ version: '1.0', lines }), 2500)?.lines)
    .toMatchObject([{ timeMs: 1000, words: [{ timeMs: 1050 }, { timeMs: 1450 }] }, { timeMs: 2000, text: '' }])
  lines[0]!.words[1]!.start_ms = 1250
  expect(parseWordLyricsFile(JSON.stringify({ version: '1.0', lines }), 2500)).toBeNull()
})

describe('LRCLIB', () => {
  it('sends the full signature and accepts synced, plain and instrumental results', async () => {
    const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(async () => Response.json(record))
      .mockImplementationOnce(async () => Response.json({ ...record, syncedLyrics: 'Invalid' }))
      .mockImplementationOnce(async () => Response.json({ ...record, instrumental: true }))
    const provider = new LrclibProvider(request, '1.2.3')
    expect(await provider.find(tags)).toMatchObject({ status: 'synced', lines: [{ timeMs: 1250, text: 'Fixture line' }] })
    const [url, options] = request.mock.calls[0]!
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ track_name: tags.title, artist_name: 'Orbits',
      album_name: 'Signals', duration: '182' })
    expect(new Headers(options.headers).get('Lrclib-Client')).toContain('Lumen/1.2.3')
    expect(options.cache).toBe('no-store')
    expect(await provider.find(tags)).toEqual({ status: 'plain', text: 'Fixture line' })
    expect(await provider.find(tags)).toEqual({ status: 'instrumental' })
  })

  it.each([{ trackName: 'Echo' }, { trackName: 'Echo (Slowed)' }, { trackName: 'Echo (Sped Up)' },
    { trackName: 'Echo (Cover)' }, { artistName: 'Other artist' }, { albumName: '' },
    { albumName: 'Other album' }, { duration: 185 }])('rejects a near match with %j', async difference => {
    const provider = new LrclibProvider(async () => Response.json({ ...record, ...difference }), '1')
    expect(await provider.find(tags)).toEqual({ status: 'not-found' })
  })

  it('treats a 404 as no match and honors Retry-After across different tracks', async () => {
    const request = vi.fn<() => Promise<Response>>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
    const provider = new LrclibProvider(request, '1')
    expect(await provider.find(tags)).toEqual({ status: 'not-found' })
    await expect(provider.find(tags)).rejects.toThrow('429')
    await expect(provider.find({ ...tags, title: 'Next song' })).rejects.toThrow('temporarily unavailable')
    expect(request).toHaveBeenCalledTimes(2)
  })
})

describe('lyrics storage and lookup', () => {
  let db: DatabaseSync
  beforeEach(() => {
    db = openDatabase(':memory:')
    new TrackLibrary(db).save(song)
  })
  afterEach(() => db.close())

  it('can disable automatic lookup, retry a cached miss and clear only remote lookups', async () => {
    const find = vi.fn(async (): Promise<LyricsMatch> => ({ status: 'not-found' }))
    const service = new LyricsService(db, { id: 'fixture', name: 'Fixture', find })
    await service.lookup(song, null, false, false)
    expect(find).not.toHaveBeenCalled()
    await service.lookup(song, null)
    await service.lookup(song, null, true, false)
    expect(find).toHaveBeenCalledTimes(2)
    service.setOffset(song, 200)
    service.saveImport(song, 'txt', 'Own fixture')
    service.clearCache()
    expect(db.prepare('SELECT * FROM lyrics_lookup_cache').all()).toEqual([])
    expect(await service.lookup(song, null, false, false)).toEqual({ match: { status: 'plain', text: 'Own fixture' },
      offsetMs: 200, source: null })
  })

  it('migrates the previous schema without disturbing track data', () => {
    const previous = new DatabaseSync(':memory:')
    try {
      migrate(previous, migrations.slice(0, -1))
      const library = new TrackLibrary(previous)
      library.save(song)
      migrate(previous)
      expect(library.find(song.providerId, song.trackId)).toEqual(song)
      expect(previous.prepare('SELECT * FROM track_lyrics').all()).toEqual([])
    } finally { previous.close() }
  })

  it('deduplicates in-flight and recent results while keeping third-party text out of SQLite', async () => {
    const find = vi.fn(async (): Promise<LyricsMatch> => ({ status: 'plain', text: 'Remote fixture' }))
    const source = { id: 'fixture', name: 'Fixture', find }
    const service = new LyricsService(db, source)
    const [first, second] = await Promise.all([service.lookup(song, 183_000), service.lookup(song, 183_000)])
    expect(first).toEqual(second)
    expect(await service.lookup(song, 183_000)).toEqual(first)
    expect(find).toHaveBeenCalledTimes(1)
    expect(find).toHaveBeenCalledWith({ ...tags, durationSeconds: 183 })
    expect(db.prepare('SELECT * FROM track_lyrics').all()).toEqual([])
    expect(db.prepare('SELECT * FROM lyrics_lookup_cache').all()).toEqual([])
  })

  it('gives imports and current offsets precedence over an ongoing lookup and preserves them on reopen', async () => {
    let respond!: (result: LyricsMatch) => void
    const find = vi.fn(() => new Promise<LyricsMatch>(resolve => { respond = resolve }))
    const source = { id: 'fixture', name: 'Fixture', find }
    const service = new LyricsService(db, source)
    const pending = service.lookup(song, null)
    service.setOffset(song, -200)
    expect(service.saveImport(song, 'lrc', '[00:01.00] Personal fixture').status).toBe('imported')
    expect(service.saveImport(song, 'lrc', 'invalid').status).toBe('invalid')
    respond({ status: 'plain', text: 'Remote fixture' })
    const imported = await pending
    expect(imported).toMatchObject({ match: { status: 'synced', lines: [{ text: 'Personal fixture' }] },
      offsetMs: -200, source: null })
    expect(await new LyricsService(db, source).lookup(song, null)).toEqual(imported)
    expect(find).toHaveBeenCalledTimes(1)
  })

  it('expires no-match results across service instances and allows retry after a transient error', async () => {
    let time = 0
    const find = vi.fn<() => Promise<LyricsMatch>>().mockResolvedValueOnce({ status: 'not-found' })
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ status: 'instrumental' })
    const source = { id: 'fixture', name: 'Fixture', find }
    const lookup = (retry = false) => new LyricsService(db, source, () => time).lookup(song, null, retry)
    expect((await lookup()).match.status).toBe('not-found')
    expect((await lookup()).match.status).toBe('not-found')
    expect(find).toHaveBeenCalledTimes(1)
    time += 86_400_001
    const service = new LyricsService(db, source, () => time)
    expect((await service.lookup(song, null)).match.status).toBe('network-error')
    expect((await service.lookup(song, null)).match.status).toBe('network-error')
    expect(find).toHaveBeenCalledTimes(2)
    expect((await service.lookup(song, null, true)).match.status).toBe('instrumental')
    expect((await lookup()).match.status).toBe('instrumental')
    expect(find).toHaveBeenCalledTimes(3)
  })
})
