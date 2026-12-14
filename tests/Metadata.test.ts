import { describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/database/database'
import { StatisticsJournal } from '../src/library/StatisticsJournal'
import { statisticsReport } from '../src/library/statisticsReport'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { evaluateLyrics } from '../src/lyrics/LyricsCandidates'
import { LyricsProviderManager, type LyricsCatalog } from '../src/lyrics/LyricsProviderManager'
import { LyricsService } from '../src/lyrics/LyricsService'
import { MetadataService, parseMetadataEdit } from '../src/metadata/MetadataService'
import { parseRecording, rankMetadata } from '../src/metadata/matching'
import { ITunesMetadata, LrclibMetadata, meteredRequest, MusicBrainzMetadata, WikidataMetadata } from '../src/metadata/providers'
import { fromPlaylistSound, displaySound, fromWidget } from '../src/providers/soundcloud/metadata'
import { compositionKey, recordingKey } from '../src/recommendations/recordings'
import { metadataDefaults, type RecordingInfo } from '../src/types/metadata'
import { defaults, settingsWith } from '../src/types/settings'
import type { Track } from '../src/types/track'
import { lyricsDefaults } from '../src/types/lyrics'

const track: Track = { providerId: 'soundcloud', trackId: '91', artist: 'Archive', title: 'North — Sky',
  album: null, artwork: null, durationMs: 180000, metadata: { permalink: 'https://soundcloud.com/archive/sky' } }
const song: RecordingInfo = { artist: 'North', title: 'Sky', original: 'Sky', durationMs: 180500, ids: { itunes: '123' } }
const source = { id: 'itunes' as const, search: async () => [song] }
const prefs = () => metadataDefaults

describe('Lumen Metadata', () => {
  it('keeps only available SoundCloud fields and separates the uploader and publisher', () => {
    const raw = { title: 'Sky', user: { username: 'Archive' }, id: 91, duration: 180000, artwork_url: null,
      description: 'Artist: North', publisher_metadata: { artist: 'North', album_title: 'Album', isrc: 'GB-ABC-22-00003',
        writer_composer: 'Writer', other: 'ignored' }, permalink_url: track.metadata.permalink }
    const widget = fromWidget(displaySound(raw))
    expect(widget.artist).toBe('Archive')
    expect(widget.metadata).toMatchObject({ description: raw.description, artistCredit: 'North', writer: 'Writer' })
    expect(parseRecording(widget)).toMatchObject({ artist: 'North', uploader: 'Archive', isrc: 'GBABC2200003', album: 'Album' })
    const playlist = fromPlaylistSound(raw)!
    expect(playlist.metadata.uploader).toBe('Archive')
    expect(parseRecording(playlist).artist).toBe('North')
    expect(fromWidget({ ...raw, publisher_metadata: null }).metadata.artistCredit).toBeUndefined()
  })

  it('parses decorations, collaborations, production credits, alternate spellings and versions', () => {
    const parsed = parseRecording({ ...track, title: '✦ Север feat. Луна | Небо (Night Remix) (prod. by Studio) ✦' })
    expect(parsed).toMatchObject({ artist: 'Север', guests: ['Луна'], title: 'Небо (Night Remix)', original: 'Небо',
      producer: 'Studio', remixer: 'Night', edition: 'remix' })
    expect(parseRecording({ ...track, title: 'Север х Луна :: Небо (sped up)' })).toMatchObject({
      artist: 'Север', original: 'Небо', edition: 'sped', guests: ['Луна'] })
    const query = parseRecording({ ...track, title: 'Небо (Север)' })
    const row = { ...song, title: 'Nebo', artist: 'Sever' }
    expect(rankMetadata(query, [row])[0]?.confidence).toBe('medium')
    expect(rankMetadata(query, [row, { ...row, ids: { lrclib: '2' } }])[0]?.confidence).toBe('high')
    expect(rankMetadata(parseRecording(track), [{ ...song, artist: 'Band', aliases: ['North'] }])[0]?.confidence).toBe('high')
  })

  it.each(['cover', 'remix', 'slowed + reverb', 'sped up', 'live', 'Night Remix'])(
    'never applies original recording metadata to %s', edition => {
      const parsed = parseRecording({ ...track, title: 'North - Sky (' + edition + ')' })
      expect(rankMetadata(parsed, [song])[0]?.confidence).not.toBe('high')
    })

  it('requires independent evidence, rejects conflicts, and compares all results', () => {
    const parsed = parseRecording(track)
    const wrong = { ...song, artist: 'South', ids: { lrclib: '2' } }
    expect(rankMetadata(parsed, [wrong, song])[0]).toMatchObject({ artist: 'North', confidence: 'high' })
    expect(rankMetadata(parsed, [{ ...song, durationMs: 190000 }])[0]?.confidence).not.toBe('high')
    expect(rankMetadata({ ...parsed, artist: '', uploader: 'North' }, [song])[0]?.confidence).not.toBe('high')
    expect(rankMetadata({ ...parsed, isrc: 'GBABC2200003' }, [{ ...song, isrc: 'GBABC2200004' }])).toEqual([])
    expect(rankMetadata({ ...parsed, artist: '', isrc: 'GBABC2200003' }, [{ ...song, isrc: 'GBABC2200003' }])[0]?.confidence).toBe('high')
    expect(rankMetadata(parsed, [{ ...song, isrc: 'GBABC2200003' }, { ...song, isrc: 'GBABC2200004' }])[0]?.confidence).toBe('medium')
  })

  it('uses the real catalog field layouts, never includes audio, and respects HTTP cooldowns', async () => {
    const signal = new AbortController().signal
    const query = parseRecording(track)
    const response = (data: unknown) => async () => Response.json(data)
    const apple = new ITunesMetadata(response({ results: [{ artistName: 'North', trackName: 'Sky', kind: 'song',
      trackId: 123, releaseDate: '2002-01-01', trackTimeMillis: 180500, previewUrl: 'ignored' }] }), 'test')
    expect(await apple.search(query, signal)).toEqual([{ ...song, year: '2002' }])
    const library = new LrclibMetadata(response([{ id: 7, artistName: 'North', trackName: 'Sky', duration: 180.5 }]), 'test')
    expect(await library.search(query, signal)).toEqual([{ ...song, ids: { lrclib: '7' } }])
    const brainz = new MusicBrainzMetadata(response({ recordings: [{ id: '12345678-0000-0000-0000-123456789012',
      title: 'Sky', length: 180500, 'artist-credit': [{ name: 'North', artist: { name: 'North', aliases: [{ name: 'Север' }] } }] }] }), 'test')
    expect((await brainz.search(query, signal))[0]?.aliases).toContain('Север')
    const wiki = new WikidataMetadata(async url => {
      const params = new URL(url).searchParams
      if (params.get('action') === 'wbsearchentities') return Response.json({ search: [{ id: 'Q12' }] })
      return Response.json({ entities: params.get('ids') === 'Q12' ?
        { Q12: { labels: { en: { value: 'Sky' } }, claims: { P175: [{ mainsnak: { datavalue: { value: { id: 'Q34' } } } }] } } } :
        { Q34: { labels: { en: { value: 'North' } } } } })
    }, 'test')
    expect((await wiki.search(query, signal))[0]).toMatchObject({ artist: 'North', title: 'Sky', ids: { wikidata: 'Q12' } })
    const fetch = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
    const request = meteredRequest(fetch)
    await request('https://lrclib.net/api/v2/search', {})
    await expect(request('https://lrclib.net/api/get', {})).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stores decisions independently, caches failures and protects user edits on recheck and clear', async () => {
    using db = openDatabase(':memory:')
    const search = vi.fn(source.search)
    const failed = { id: 'lrclib' as const, search: async () => { throw Error('unavailable') } }
    const service = new MetadataService(db, [failed, { ...source, search }], prefs)
    await Promise.all([service.enqueue(track, 'player'), service.enqueue(track, 'player')])
    await service.enqueue(track, 'player')
    expect(search).toHaveBeenCalledTimes(1)
    expect(service.details(track).failed).toEqual(['lrclib'])
    expect(service.forWave(track).artist).toBe('North')
    service.edit(track, { artist: 'User', title: 'Song', original: 'Source' })
    await service.enqueue(track, 'manual')
    service.clear()
    const restart = new MetadataService(db, [source], prefs)
    expect(restart.forWave(track).artist).toBe('User')
    expect(restart.details(track).candidates).toEqual([])
    restart.edit(track, 'restore')
    await restart.enqueue(track, 'manual')
    expect(restart.forWave(track)).toBe(track)
    restart.edit(track, 'auto')
    expect(restart.forLyrics(track)?.artist).toBe('North')
    expect(() => restart.edit(track, { choice: 'invalid' })).toThrow()
    expect(() => parseMetadataEdit({ artist: 'X', original: '', title: 'Missing' })).toThrow()
    expect(() => settingsWith(defaults, { metadata: { custom: true } })).toThrow()
  })

  it('cancels stale playback work and does not commit after cache clear', async () => {
    using db = openDatabase(':memory:')
    const signals: AbortSignal[] = []
    const service = new MetadataService(db, [{ ...source, search: async (_, signal) => {
      signals.push(signal)
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      return [song]
    } }], prefs)
    service.focus(track)
    service.focus({ ...track, trackId: '92' })
    expect(signals[0]?.aborted).toBe(true)
    service.clear()
    expect(signals[1]?.aborted).toBe(true)
    await new Promise(resolve => setImmediate(resolve))
    expect(service.labels()).toEqual([])
  })

  it('recomputes history by artist without merging recordings or changing the raw journal', () => {
    using db = openDatabase(':memory:')
    const service = new MetadataService(db, [], prefs)
    const library = new TrackLibrary(db)
    const journal = new StatisticsJournal(db, library)
    const now = new Date(2026, 11, 12, 12)
    const remix = { ...track, trackId: '92', title: 'Sky (Live)', artist: 'Other' }
    for (const raw of [track, remix]) {
      library.save(raw)
      journal.record({ id: 'listen-' + raw.trackId, seq: 1, track: raw, duration: 180000,
        spans: [{ end: now.getTime(), ms: 60000 }], end: null }, now.getTime())
      service.edit(raw, { title: raw === track ? 'Sky' : raw.title, artist: 'North', original: 'Sky' })
    }
    const result = statisticsReport(db, 'all', now)
    expect(result.artists).toEqual([{ name: 'North', ms: 120000, plays: 2 }])
    expect(result.metrics.tracks).toBe(2)
    expect(compositionKey(service.forWave(track))).toBe(compositionKey(service.forWave(remix)))
    expect(recordingKey(service.forWave(track))).not.toBe(recordingKey(service.forWave(remix)))
    expect(library.find('soundcloud', '91')).toEqual(track)
    db.prepare('INSERT INTO app_preferences(id,value) VALUES(1,?)').run(JSON.stringify({ metadata: { statistics: false } }))
    expect(statisticsReport(db, 'all', now).metrics.artists).toBe(2)
    expect(db.prepare('SELECT count(*) n FROM statistics_sessions').get()?.n).toBe(2)
  })

  it('requires all named collaborators and drops timing when a verified upload has a small cut', () => {
    const query = parseRecording({ ...track, title: 'North x West - Sky', durationMs: 177600, metadata: { tags: 'North' } })
    const record = { ...song, guests: ['West'], ids: { lrclib: '7' } }
    expect(rankMetadata(query, [song])[0]?.confidence).not.toBe('high')
    expect(rankMetadata(query, [record])[0]?.confidence).toBe('high')
    const expected = { artist: 'North feat. West', title: 'Sky', album: null, durationSeconds: 177.6 }
    const candidate = { ...record, key: '7', artist: 'North; West', durationSeconds: 180.5, album: null,
      identifiers: record.ids, match: { status: 'synced' as const, fileOffsetMs: 0, lines: [{ timeMs: 1000, text: 'Fixture' }] } }
    expect(evaluateLyrics(expected, candidate)).toBeNull()
    expect(evaluateLyrics({ ...expected, identifiers: record.ids }, candidate)?.match.status).toBe('plain')
    expect(evaluateLyrics({ ...expected, identifiers: record.ids, durationSeconds: 176 }, candidate)).toBeNull()
  })

  it('keeps verified line timing when a catalog compilation only offers plain text', async () => {
    using db = openDatabase(':memory:')
    const raw = { ...track, artist: 'North', title: 'Sky' }
    const search: LyricsCatalog['search'] = async input => [{ ...song, key: 'record', album: null, durationSeconds: 180,
      match: input.album ? { status: 'plain', text: 'Fixture' } :
        { status: 'synced', fileOffsetMs: 0, lines: [{ timeMs: 1000, text: 'Fixture' }] } }]
    const manager = new LyricsProviderManager(db, [{ id: 'lrclib', name: 'LRCLIB', search, cache: 'session', prefetch: false }])
    const lyrics = new LyricsService(db, manager, Date.now, () => ({ ...song, album: 'Compilation' }))
    expect((await lyrics.lookup(raw, null)).match.status).toBe('synced')
  })

  it('retries refined lyrics, preserves a pin and strips original timings across versions', async () => {
    using db = openDatabase(':memory:')
    new TrackLibrary(db).save(track)
    const service = new MetadataService(db, [source], prefs)
    const search: LyricsCatalog['search'] = async input => input.title === 'Sky' && input.artist === 'North' ?
      [{ ...song, key: 'record', album: null, durationSeconds: 180, match: { status: 'synced', fileOffsetMs: 0,
        lines: [{ timeMs: 1000, text: 'Fixture' }] } }] : []
    const lyrics = new LyricsService(db, new LyricsProviderManager(db, [{ id: 'lrclib', name: 'LRCLIB',
      search, cache: 'session', prefetch: false }]), Date.now, item => service.forLyrics(item))
    expect((await lyrics.lookup(track, null)).match.status).toBe('not-found')
    await service.enqueue(track, 'player')
    const match = await lyrics.lookup(track, null)
    expect(match.match.status).toBe('synced')
    await lyrics.select(track, match.variant!.id, lyricsDefaults)
    service.edit(track, { title: 'Different', artist: 'Other', original: 'Different' })
    expect((await lyrics.lookup(track, null)).variant?.id).toBe(match.variant!.id)
    const edited = { ...track, trackId: '93', title: 'Sky (slowed)' }
    service.edit(edited, { title: 'Sky', artist: 'North', original: 'Sky' })
    const result = await lyrics.lookup(edited, null)
    expect(result.match.status).toBe('not-found')
    expect(result.variants?.[0]).toMatchObject({ original: true, timing: 'plain' })
  })
})
