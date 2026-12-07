import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { StatisticsJournal } from '../src/library/StatisticsJournal'
import { parseListeningCheckpoint } from '../src/main/statisticsRequests'
import { PlaybackEngine } from '../src/playback/PlaybackEngine'
import { ListeningStatistics } from '../src/playback/ListeningStatistics'
import type { PlaybackEvent } from '../src/playback/PlaybackAdapter'
import type { LibraryTrack } from '../src/types/library'
import type { ListeningCheckpoint } from '../src/types/statistics'
import { trackKey } from '../src/types/track'
import { adaptiveScore, WaveMix } from '../src/wave/WaveAdaptation'
import { WaveFeedback, type WaveEvidence } from '../src/wave/WaveFeedback'
import { WavePlayback } from '../src/wave/WavePlayback'
import { WaveProfileStore } from '../src/wave/WaveProfile'
import { WaveService } from '../src/wave/WaveService'
import type { WaveBatch, WaveRequest } from '../src/types/wave'

const now = Date.now()
const track = (id: string, genre = 'rock', providerId = 'local'): LibraryTrack => ({
  providerId, trackId: id, title: 'Track ' + id, artist: 'Artist ' + id, album: null, artwork: null,
  durationMs: 120_000, addedOrder: 1, missing: false, favorite: false, likedAt: null, likeOrder: null, lastPlayed: null,
  metadata: { genre },
})
const request: WaveRequest = { session: 1, current: null, upcoming: [], recent: [], failed: [] }

describe('adaptive Wave', () => {
  it('records actual likes and playlist additions once and resets Wave independently', () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db), feedback = new WaveFeedback(db)
    const song = track('a')
    library.save(song)
    const playlist = library.apply({ kind: 'createPlaylist', name: 'Mix' })!
    const like = { kind: 'favorite', track: song, value: true } as const
    const add = { kind: 'playlistTrack', id: playlist, track: song, value: true } as const
    for (let i = 0; i < 3; i++) {
      feedback.collection(like, () => library.apply(like), now)
      feedback.collection(add, () => library.apply(add), now)
    }
    feedback.dislike(song, true, now)
    feedback.dislike(song, true, now + 86_400_000)
    const copy = { ...song, providerId: 'soundcloud', trackId: '123' }
    expect(feedback.disliked(copy)).toBe(true)
    expect(library.tracks()[0]?.favorite).toBe(true)
    expect(feedback.evidence(true).map(event => event.kind).sort()).toEqual(['dislike', 'like', 'playlist'])
    feedback.dislike(copy, false)
    expect(feedback.disliked(song)).toBe(false)
    expect(feedback.evidence(true)).toHaveLength(2)
    for (let i = 0; i < 2; i++) {
      library.apply({ ...like, value: false })
      feedback.collection(like, () => library.apply(like), now + i * 86_400_000, 'same-wave')
    }
    expect(feedback.evidence(true).filter(event => event.kind === 'like')).toHaveLength(2)
    library.apply({ kind: 'played', track: song })
    new StatisticsJournal(db, library).record({ id: 'existing', seq: 1, duration: 120_000, track: song,
      spans: [{ end: now, ms: 40_000 }], end: 'ended' }, now)
    feedback.reset(now + 1000)
    expect(new WaveFeedback(db).evidence(true)).toEqual([])
    expect(library.snapshot()).toMatchObject({ tracks: [{ favorite: true }], playlists: [{ name: 'Mix' }],
      history: [{ track: { trackId: song.trackId } }] })
    expect(db.prepare('SELECT total_ms FROM statistics_sessions WHERE id=?').get('existing')?.total_ms).toBe(40_000)
    const profile = new WaveProfileStore(db).build(library.tracks(), true, now + 2000, feedback.resetAt)
    expect(profile.interactions.get(trackKey(song))).toMatchObject({ plays: 0, last: 0, playlists: 1 })
  })

  it('keeps reactions across database reopen and bounds the influence of repeated actions', () => {
    const folder = mkdtempSync(join(tmpdir(), 'lumen-wave-test-'))
    const file = join(folder, 'library.sqlite')
    const song = track('a'), blocked = track('b')
    try {
      {
        using db = openDatabase(file)
        const library = new TrackLibrary(db), feedback = new WaveFeedback(db)
        library.save(song)
        library.save(blocked)
        const on = { kind: 'favorite', track: song, value: true } as const
        for (let i = 0; i < 10; i++) {
          library.apply({ ...on, value: false })
          feedback.collection(on, () => library.apply(on), now - i * 86_400_000)
        }
        feedback.dislike(blocked, true, now)
      }
      using reopened = openDatabase(file)
      const feedback = new WaveFeedback(reopened)
      expect(feedback.disliked(blocked)).toBe(true)
      expect(feedback.evidence(true).filter(event => event.kind === 'like')).toHaveLength(4)
      expect(reopened.prepare("SELECT count(*) AS total FROM wave_signals WHERE kind='like'").get()?.total).toBe(10)
    } finally { rmSync(folder, { recursive: true, force: true }) }
  })

  it('uses the existing listening totals, deduplicates outcomes, and treats interruptions neutrally', () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db), feedback = new WaveFeedback(db), statistics = new StatisticsJournal(db, library)
    const song = track('a')
    library.save(song)
    const record = (id: string, end: ListeningCheckpoint['end'], ms: number, when: number, skip = false, seq = 1) => {
      const checkpoint: ListeningCheckpoint = { id, seq, track: song, duration: 120_000,
        spans: [{ end: when, ms }], end, wave: { skip } }
      statistics.record(checkpoint, when, result => feedback.listen(checkpoint, result, when))
    }
    record('full', 'ended', 110_000, now - 400_000)
    record('full', 'ended', 110_000, now - 400_000)
    record('repeat', 'switched', 64_000, now - 270_000)
    record('manual-next', 'switched', 3000, now - 50_000, true)
    record('manual-next', 'ended', 110_000, now - 20_000, false, 2)
    record('error', 'interrupted', 2000, now - 10_000)
    record('stop', 'switched', 2000, now - 5000)
    record('seek', 'ended', 2000, now)
    expect(feedback.evidence(true).map(event => event.kind).sort()).toEqual(['complete', 'majority', 'repeat', 'skip'])
    expect(feedback.evidence(false)).toEqual([])
  })

  it('marks a skip only for a recent real sample and an explicit forward step', async () => {
    let ms = 0
    const saved: ListeningCheckpoint[] = []
    let next = 0
    const statistics = new ListeningStatistics(async value => { saved.push(value) }, () => ms, () => now + ms,
      () => String(++next))
    const engine = new PlaybackEngine<LibraryTrack>(undefined, undefined, statistics)
    let emit!: (event: PlaybackEvent) => void
    engine.register('local', callback => {
      emit = callback
      return { play: async () => {}, pause: async () => {}, resume: async () => {}, dispose: async () => {} }
    })
    engine.beginWave()
    engine.appendWave([track('a'), track('b'), track('c'), track('d')])
    await engine.step(1)
    ms = 500
    emit({ type: 'time', position: 500, duration: 120_000 })
    await engine.step(1)
    ms = 1000
    emit({ type: 'time', position: 500, duration: 120_000 })
    emit({ type: 'buffering' })
    await engine.step(1)
    engine.clear()
    await statistics.flush()
    expect(saved.filter(item => item.end).map(item => [item.track.trackId, item.wave?.skip]))
      .toEqual([['a', true], ['b', false]])
    expect(() => parseListeningCheckpoint({ ...saved.at(-1), id: crypto.randomUUID(), end: 'interrupted', wave: { skip: true } }, now))
      .toThrow()
  })

  it('moves similarity toward recent likes and away from similar skips, while fading older events', () => {
    const rock = [track('r1'), track('r2'), track('r3')]
    const jazz = track('j1', 'jazz')
    const all = new Map([...rock, jazz].map(song => [trackKey(song), song]))
    const skips = rock.map(song => ({ id: trackKey(song), kind: 'skip', at: now - 1000 }) satisfies WaveEvidence)
    const like = { id: trackKey(jazz), kind: 'like', at: now - 1000 } as const
    const score = adaptiveScore([...skips, like], all, now)
    const freshRock = track('new-rock'), freshJazz = track('new-jazz', 'jazz')
    expect(score(freshRock)).toBeLessThan(0)
    expect(score(freshJazz)).toBeGreaterThan(0)
    expect(Math.abs(adaptiveScore(skips, all, now + 30 * 86_400_000)(freshRock))).toBeLessThan(Math.abs(score(freshRock)) / 3)
  })

  it('targets a 55/30/15 mix across fills and reallocates unavailable categories', () => {
    const mix = new WaveMix()
    const options = ['familiar', 'similar', 'experimental'].map(category =>
      ({ category: category as 'familiar' | 'similar' | 'experimental' }))
    const totals = { familiar: 0, similar: 0, experimental: 0 }
    for (let i = 0; i < 100; i++) {
      const selected = mix.plan([]).pick(options)!
      const item = track(String(i))
      mix.offered(trackKey(item), selected.category)
      mix.observe([{ track: item, at: now, sequence: i + 1 }], () => undefined)
      totals[selected.category]++
    }
    expect(totals).toEqual({ familiar: 55, similar: 30, experimental: 15 })
    expect(mix.plan([]).pick(options.slice(2))?.category).toBe('experimental')
  })

  it('re-ranks future candidates after feedback and excludes a disliked recording across providers', async () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db), feedback = new WaveFeedback(db), statistics = new StatisticsJournal(db, library)
    const rocks = ['r1', 'r2', 'r3', 'r4', 'r5'].map(id => track(id))
    const jazz = ['j1', 'j2', 'j3', 'j4', 'j5'].map(id => track(id, 'jazz'))
    const copy = { ...rocks[0]!, providerId: 'soundcloud', trackId: '123' }
    for (const song of [...rocks, ...jazz, copy]) library.save(song)
    const wave = new WaveService({
      playable: () => true, library: () => ({ tracks: library.tracks(), historyEnabled: true }),
      available: async () => true, retain: () => {}, catalogs: () => [], recommendations: () => [],
      search: async () => ({ tracks: [], failed: [], next: [] }),
    }, new WaveProfileStore(db), feedback)
    wave.start(1)
    const initial = await wave.next(request)
    expect(initial.tracks).toHaveLength(8)
    const current = initial.tracks[0]!
    feedback.dislike(rocks[0]!, true, now)
    const like = { kind: 'favorite', track: jazz[0]!, value: true } as const
    feedback.collection(like, () => library.apply(like), now)
    for (const target of rocks.slice(1, 4)) {
      const checkpoint = { id: target.trackId, seq: 1, track: target, duration: 120_000,
        spans: [{ ms: 2000, end: now - 240_000 }], end: 'switched', wave: { skip: true } } as const
      const input: ListeningCheckpoint = { ...checkpoint, spans: [...checkpoint.spans] }
      statistics.record(input, now, result => feedback.listen(input, result, now))
    }
    wave.invalidate()
    const adjusted = await wave.next({ ...request, replan: true, current, upcoming: initial.tracks.slice(1) })
    expect(adjusted.replace).toBe(true)
    expect(adjusted.tracks.map(trackKey)).not.toContain(trackKey(current))
    expect(adjusted.tracks.some(song => song.title === rocks[0]!.title)).toBe(false)
    expect(adjusted.tracks.slice(0, 3).filter(song => song.metadata.genre === 'jazz').length)
      .toBeGreaterThan(initial.tracks.slice(1, 4).filter(song => song.metadata.genre === 'jazz').length)
    wave.stop()
  })

  it('replaces only the future queue, preserving active playback and retained entry IDs', async () => {
    const engine = new PlaybackEngine<LibraryTrack>()
    const play = vi.fn(async () => {})
    engine.register('local', () => ({ play, pause: async () => {}, resume: async () => {}, dispose: async () => {} }))
    const tracks = Array.from({ length: 10 }, (_, i) => track(String(i)))
    const fill = vi.fn<(request: WaveRequest) => Promise<WaveBatch>>()
      .mockResolvedValueOnce({ tracks: tracks.slice(0, 8), retryMs: 1000 })
      .mockResolvedValueOnce({ tracks: [tracks[2]!, ...tracks.slice(3, 10)], replace: true, retryMs: 1000 })
    const wave = new WavePlayback(engine, { startWave: async () => {}, stopWave: async () => {}, fillWave: fill }, () => true)
    await wave.start()
    await vi.waitFor(() => expect(engine.state().phase).toBe('Playing'))
    const initial = engine.state()
    wave.refresh()
    await vi.waitFor(() => expect(engine.state().queue[1]?.track.trackId).toBe('2'))
    expect(fill.mock.calls[1]?.[0].replan).toBe(true)
    expect(engine.state().active).toBe(initial.active)
    expect(engine.state().queue[1]?.id).toBe(initial.queue[2]?.id)
    expect(play).toHaveBeenCalledOnce()
    wave.stop()
  })
})
