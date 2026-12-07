import type { DatabaseSync } from 'node:sqlite'
import type { ListeningCheckpoint } from '../types/statistics'
import type { TrackLibrary } from './TrackLibrary'
import { dayKey } from './statisticsCalendar'

export interface RecordedListening {
  total: number
  mediaMs?: number
  duration: number | null
  startedAt: number
  qualified: boolean
}

function thresholdAt(spans: ListeningCheckpoint['spans'], remain: number) {
  for (const { end, ms, mediaMs = ms } of spans) {
    if (remain <= mediaMs) return end - ms + Math.max(0, Math.ceil(remain * ms / mediaMs))
    remain -= mediaMs
  }
  return null
}

export class StatisticsJournal {
  private readonly existing
  private readonly insert
  private readonly update
  private readonly hour
  private readonly allowed

  constructor(private readonly db: DatabaseSync, private readonly library: TrackLibrary) {
    this.allowed = db.prepare('SELECT history_enabled FROM library_settings WHERE id=1')
    this.existing = db.prepare('SELECT * FROM statistics_sessions WHERE id=?')
    this.insert = db.prepare(`INSERT INTO statistics_sessions
      (id,provider_id,track_id,title,artist,album,artwork,metadata,duration_ms,started_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    this.update = db.prepare(`UPDATE statistics_sessions SET seq=?,duration_ms=?,total_ms=?,media_ms=?,
      qualified_at=coalesce(qualified_at,?), qualified_day=coalesce(qualified_day,?), qualified_hour=coalesce(qualified_hour,?),
      outcome=coalesce(outcome,?), outcome_at=coalesce(outcome_at,?), outcome_day=coalesce(outcome_day,?) WHERE id=?`)
    this.hour = db.prepare(`INSERT INTO statistics_hours(session_id,day,hour,ms) VALUES (?,?,?,?)
      ON CONFLICT(day,hour,session_id) DO UPDATE SET ms=ms+excluded.ms`)
  }

  record({ id, seq, track, duration, spans, end }: ListeningCheckpoint, now = Date.now(),
    observed?: (value: RecordedListening) => void) {
    if (!this.allowed.get()?.history_enabled) return
    const previous = this.existing.get(id)
    if (previous && (Number(previous.seq) >= seq || previous.provider_id !== track.providerId ||
        previous.track_id !== track.trackId)) return
    const first = spans[0]
    const metadata = previous ? null : this.library.find(track.providerId, track.trackId)
    if (!previous && (!first || !metadata)) return
    duration ??= (previous?.duration_ms ?? metadata?.durationMs ?? null) as number | null
    const before = Number(previous?.total_ms ?? 0)
    const total = before + spans.reduce((sum, span) => sum + span.ms, 0)
    const mediaBefore = Number(previous?.media_ms ?? before)
    const mediaMs = mediaBefore + spans.reduce((sum, span) => sum + (span.mediaMs ?? span.ms), 0)
    const qualify = duration && duration < 30_000 ? duration / 2 : 30_000
    const qualifiedAt = previous?.qualified_at ? null : thresholdAt(spans, qualify - mediaBefore)
    const completedAt = duration && !previous?.outcome ? thresholdAt(spans, duration * .9 - mediaBefore) : null
    const outcome = completedAt !== null ? 'completed' :
      end === 'switched' ? 'skipped' : end === 'ended' && duration ? 'ended' : null
    const outcomeAt = outcome ? completedAt ?? now : null
    const day = qualifiedAt === null ? null : new Date(qualifiedAt)

    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (first && metadata) this.insert.run(id, track.providerId, track.trackId, metadata.title, metadata.artist,
        metadata.album, metadata.artwork, JSON.stringify(metadata.metadata), duration, first.end - first.ms)
      const buckets = new Map<string, number>()
      for (const { end, ms } of spans) {
        for (let cursor = end - ms; cursor < end;) {
          const date = new Date(cursor)
          const hour = date.getHours()
          // Use elapsed time to advance, including during a repeated DST hour.
          const boundary = cursor + 3_600_000 - (date.getMinutes() * 60 + date.getSeconds()) * 1000 - date.getMilliseconds()
          const limit = Math.min(end, boundary)
          const key = dayKey(date) + ':' + hour
          buckets.set(key, (buckets.get(key) ?? 0) + limit - cursor)
          cursor = limit
        }
      }
      for (const [key, ms] of buckets) this.hour.run(id, key.slice(0, 10), Number(key.slice(11)), ms)
      this.update.run(seq, duration, total, mediaMs, qualifiedAt, day ? dayKey(day) : null, day?.getHours() ?? null,
        outcome, outcomeAt, outcomeAt === null ? null : dayKey(new Date(outcomeAt)), id)
      observed?.({ total, mediaMs, duration, startedAt: previous ? Number(previous.started_at) : first!.end - first!.ms,
        qualified: qualifiedAt !== null || previous?.qualified_at != null })
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  reset() { this.db.exec('DELETE FROM statistics_sessions') }
}
