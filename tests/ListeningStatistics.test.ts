import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { migrations, migrate, openDatabase } from '../src/database/database'
import { statisticsReport } from '../src/library/statisticsReport'
import { StatisticsJournal } from '../src/library/StatisticsJournal'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { PlaybackEngine } from '../src/playback/PlaybackEngine'
import { ListeningStatistics } from '../src/playback/ListeningStatistics'
import type { PlaybackEvent } from '../src/playback/PlaybackAdapter'
import { statisticsPeriods, type ListeningCheckpoint } from '../src/types/statistics'
import type { Track } from '../src/types/track'

const local: Track = { providerId: 'local', trackId: '1', title: 'Local song', durationMs: 20_000,
  artist: 'Луна', album: null, artwork: null, metadata: { genre: 'Ambient, Electronic, ambient' } }
const cloud: Track = { ...local, providerId: 'soundcloud', durationMs: 60_000, artist: null, metadata: {} }
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime()
const checkpoint = (id: string, track: Track, time: number, ms: number, duration = track.durationMs): ListeningCheckpoint =>
  ({ id, seq: 1, track, duration, spans: [{ end: time, ms }], end: null })

describe('Listening statistics', () => {
  it('ranks the most played track separately for each day', () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db)
    library.save(local)
    library.save(cloud)
    const journal = new StatisticsJournal(db, library)
    journal.record(checkpoint('local-first', local, at(4, 9), 12_000), at(4, 9))
    journal.record(checkpoint('local-second', local, at(4, 10), 12_000), at(4, 10))
    journal.record(checkpoint('cloud-longer', cloud, at(4, 11), 55_000), at(4, 11))
    journal.record(checkpoint('cloud-next-day', cloud, at(5, 9), 30_000), at(5, 9))
    const report = statisticsReport(db, 'week', new Date(at(5)))
    expect(report.dayTracks.map(({ day, providerId, plays }) => [day, providerId, plays]))
      .toEqual([['2026-12-04', 'local', 2], ['2026-12-05', 'soundcloud', 1]])
  })

  it('counts wall time across rate changes and preserves listening coverage for completion', async () => {
    let tick = 0
    const saved: ListeningCheckpoint[] = []
    const statistics = new ListeningStatistics(async value => { saved.push(value) }, () => tick, () => at(5) + tick, () => 'speed')
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db)
    library.save(local)
    const journal = new StatisticsJournal(db, library)
    statistics.begin(local, 20_000)
    statistics.anchor(0)
    tick = 8000
    statistics.progress(16_000, 20_000, 2)
    tick = 16_000
    statistics.progress(20_000, 20_000, 0.5)
    statistics.finish('ended')
    await statistics.flush()
    for (const entry of saved) {
      journal.record(entry)
      journal.record(entry)
    }
    expect(saved.flatMap(row => row.spans).map(({ ms, mediaMs }) => [ms, mediaMs])).toEqual([[8000, 16_000], [8000, 4000]])
    expect(db.prepare('SELECT total_ms, media_ms, qualified_at, outcome FROM statistics_sessions').get()).toEqual({
      total_ms: 16_000, media_ms: 20_000, qualified_at: at(5) + 5000, outcome: 'completed',
    })
    expect(statisticsReport(db, 'week', new Date(at(5))).metrics.ms).toBe(16_000)
  })

  it('uses adapter time, ignores pauses, seeks, stalls and duplicates, and starts a fresh session for repeat', async () => {
    let tick = 0, id = 0
    const saved: ListeningCheckpoint[] = []
    const statistics = new ListeningStatistics(async value => { saved.push(value) }, () => tick, () => at(5) + tick, () => String(++id))
    const engine = new PlaybackEngine<Track>(undefined, undefined, statistics)
    const sessions: ((event: PlaybackEvent) => void)[] = []
    engine.register('local', callback => {
      sessions.push(callback)
      return { play: async () => {}, pause: async () => {}, resume: async () => {},
        dispose: async () => {}, seek: async () => {} }
    })
    const progress = (ms: number, position: number, flags: { sample?: false; discontinuity?: true } = {}) => {
      tick += ms
      sessions.at(-1)!({ type: 'time', position, duration: 20_000, ...flags })
    }
    await engine.play(local, [local])
    engine.toggleRepeat()
    progress(1000, 1000)
    progress(300, 1000)
    progress(700, 2000)
    await engine.pause()
    progress(5000, 2000)
    await engine.resume()
    progress(1000, 3000)
    await engine.seek(14_000)
    progress(0, 14_000, { discontinuity: true })
    progress(250, 14_250) // New anchor after the discontinuity.
    progress(750, 15_000)
    sessions[0]!({ type: 'buffering' })
    progress(4000, 15_000)
    sessions[0]!({ type: 'playing' })
    progress(1000, 16_000)
    progress(500, 20_000, { sample: false })
    sessions[0]!({ type: 'ended' })
    await new Promise(resolve => setTimeout(resolve, 0))
    sessions[0]!({ type: 'time', position: 1000, duration: 20_000 })
    progress(1000, 1000)
    engine.stop()
    await statistics.flush()
    const total = (id: string) => saved.filter(row => row.id === id).flatMap(row => row.spans).reduce((sum, span) => sum + span.ms, 0)
    expect(total('1')).toBe(4750)
    expect(total('2')).toBe(1000)
    expect(saved.filter(row => row.end).map(row => row.end)).toEqual(['ended', 'switched'])
  })

  it('splits time at midnight, qualifies once, tracks completion and skips, and retains deleted tracks', () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db)
    library.save(local)
    library.save(cloud)
    const journal = new StatisticsJournal(db, library)
    const midnight = at(5, 0)
    const batch = checkpoint('local', local, midnight + 1000, 12_000)
    journal.record(batch, midnight + 1000)
    journal.record(batch, midnight + 1000)
    journal.record({ ...batch, seq: 2, spans: [{ end: midnight + 7000, ms: 6000 }], end: 'ended' }, midnight + 7000)
    journal.record({ ...checkpoint('sc', cloud, midnight + 60_000, 30_000), end: 'switched' }, midnight + 60_000)
    journal.record({ ...checkpoint('skipped', local, midnight + 80_000, 5000), end: 'switched' }, midnight + 80_000)
    library.apply({ kind: 'removeLocal', track: local })
    const report = statisticsReport(db, 'week', new Date(at(5)))
    expect(report.metrics).toMatchObject({ plays: 2, ms: 53_000, tracks: 2, artists: 1, days: 2, streak: 2, longest: 2 })
    expect(report.days.map(({ ms, plays }) => [ms, plays])).toEqual([[11_000, 1], [42_000, 1]])
    expect(report.dayTracks.map(({ providerId, plays }) => [providerId, plays])).toEqual([['local', 1], ['soundcloud', 1]])
    expect(report.hours[23]).toEqual({ ms: 11_000, plays: 1 })
    expect(report.outcomes).toEqual({ completed: 1, known: 3, skips: 2 })
    expect(report.genres.map(row => [row.name, row.ms])).toEqual([['Ambient', 23_000], ['Electronic', 23_000]])
    expect(report.tracks.map(row => row.providerId)).toEqual(['soundcloud', 'local'])
    expect(report.skipped).toHaveLength(2)
    expect(report.sources.map(row => row.plays)).toEqual([1, 1])
  })

  it('uses all five ranges, including an equally long prior period, and respects disabled history', () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db)
    library.save(cloud)
    const journal = new StatisticsJournal(db, library)
    for (const [index, time] of [at(5), at(-3), at(-30), at(-110), at(-390)].entries()) {
      journal.record(checkpoint(String(index), cloud, time, 30_000 + index * 1001))
    }
    expect(statisticsPeriods.map(period => statisticsReport(db, period, new Date(at(5))).metrics.plays)).toEqual([1, 2, 3, 4, 5])
    expect(statisticsPeriods.map(period => statisticsReport(db, period, new Date(at(5))).metrics.dailyMs))
      .toEqual([30_000, 30_500.5, 31_001, 31_501.5, 32_002])
    expect(statisticsReport(db, 'week', new Date(at(5))).previous).toMatchObject({ plays: 1, ms: 31_001, dailyMs: 31_001 })
    expect(statisticsReport(db, 'all', new Date(at(5))).previous).toBeNull()
    library.apply({ kind: 'historyEnabled', value: false })
    journal.record(checkpoint('disabled', cloud, at(5), 30_000))
    expect(statisticsReport(db, 'all', new Date(at(5))).metrics.plays).toBe(5)
    journal.reset()
    for (const period of statisticsPeriods) {
      const report = statisticsReport(db, period, new Date(at(5)))
      expect(report.metrics).toMatchObject({ days: 0, dailyMs: 0 })
      if (period !== 'all') expect(report.previous?.dailyMs).toBe(0)
    }
  })

  it('migrates only known old plays and clears statistics independently of collections and history', () => {
    using db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    db.function('lumen_lower', value => String(value).toLowerCase())
    migrate(db, migrations.slice(0, 11))
    const library = new TrackLibrary(db)
    library.save(local)
    library.apply({ kind: 'favorite', track: local, value: true })
    library.apply({ kind: 'createPlaylist', name: 'Keep' })
    db.prepare(`INSERT INTO listening_history(provider_id,track_id,listened_at,qualified)
      VALUES ('local','1',?,1),('local','1',?,0)`).run(at(4), at(4, 5))
    migrate(db)
    migrate(db)
    const report = statisticsReport(db, 'all', new Date(at(5)))
    expect(report.metrics).toMatchObject({ plays: 1, ms: 0 })
    expect(report.legacy).toBe(1)
    expect(report.outcomes.known).toBe(0)
    new StatisticsJournal(db, library).reset()
    expect(statisticsReport(db, 'all', new Date(at(5))).metrics.plays).toBe(0)
    expect(library.snapshot()).toMatchObject({ tracks: [{ favorite: true }], playlists: [{ name: 'Keep' }] })
    expect(library.snapshot().history).toHaveLength(2)
  })

  it('aggregates 100,000 sessions without returning the raw history', () => {
    using db = openDatabase(':memory:')
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000)
      INSERT INTO statistics_sessions(id,provider_id,track_id,title,artist,metadata,started_at,total_ms,qualified_day,qualified_hour)
      SELECT 'bench-'||i,'local',CAST(i%5000 AS TEXT),'Title '||(i%5000),'Artist '||(i%100),'{}',i,35000,'2026-12-05',12 FROM n;
      INSERT INTO statistics_hours SELECT id,'2026-12-05',12,total_ms FROM statistics_sessions`)
    const started = performance.now()
    const report = statisticsReport(db, 'all', new Date(at(5)))
    expect(report.metrics).toMatchObject({ plays: 100_000, tracks: 5_000, artists: 100, ms: 3_500_000_000 })
    expect(report.tracks).toHaveLength(10)
    expect(report.days).toHaveLength(1)
    console.log('100,000 listening sessions aggregated in %d ms', Math.round(performance.now() - started))
  }, 15_000)
})
