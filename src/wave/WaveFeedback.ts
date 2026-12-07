import type { DatabaseSync } from 'node:sqlite'
import type { RecordedListening } from '../library/StatisticsJournal'
import type { LibraryAction } from '../types/library'
import type { ListeningCheckpoint } from '../types/statistics'
import { trackKey, type Track } from '../types/track'
import type { TrackKey } from '../types/track'
import { recordingKey } from '../recommendations/recordings'
import { waveLearning, type WaveSignal } from './waveLearningConfig'

export interface WaveEvidence { id: string; kind: WaveSignal; at: number }

export class WaveFeedback {
  constructor(private readonly db: DatabaseSync) {}

  get resetAt() {
    return Number(this.db.prepare('SELECT reset_at FROM wave_learning WHERE id=1').get()?.reset_at ?? 0)
  }

  private insert(track: TrackKey, kind: WaveSignal, event: string, at: number) {
    return !!this.db.prepare('INSERT OR IGNORE INTO wave_signals VALUES(?,?,?,?,?)')
      .run(track.providerId, track.trackId, kind, event, at).changes
  }

  dislikes() {
    const ids = new Set<string>(), recordings = new Set<string>()
    for (const row of this.db.prepare('SELECT * FROM wave_dislikes').iterate()) {
      ids.add(trackKey({ providerId: String(row.provider_id), trackId: String(row.track_id) }))
      if (row.recording) recordings.add(String(row.recording))
    }
    return { ids, recordings }
  }

  disliked(track: Track) {
    const { ids, recordings } = this.dislikes()
    return ids.has(trackKey(track)) || recordings.has(recordingKey(track))
  }

  dislike(track: Track, value: boolean, now = Date.now()) {
    return this.transaction(() => {
      const recording = recordingKey(track)
      if (value) {
        const added = this.db.prepare('INSERT OR IGNORE INTO wave_dislikes VALUES(?,?,?)').run(track.providerId, track.trackId, recording)
        if (added.changes) this.insert(track, 'dislike', 'explicit', now)
      } else {
        this.db.prepare(`DELETE FROM wave_signals WHERE kind='dislike' AND (provider_id,track_id) IN (
          SELECT provider_id,track_id FROM wave_dislikes WHERE (provider_id=? AND track_id=?) OR (recording<>'' AND recording=?))`)
          .run(track.providerId, track.trackId, recording)
        this.db.prepare("DELETE FROM wave_dislikes WHERE (provider_id=? AND track_id=?) OR (recording<>'' AND recording=?)")
          .run(track.providerId, track.trackId, recording)
      }
    })
  }

  listen(checkpoint: ListeningCheckpoint, result: RecordedListening, now = Date.now()) {
    if (!checkpoint.wave || !checkpoint.end) return false
    const resetAt = this.resetAt
    if (result.startedAt <= resetAt) return false
    const { track, id, end } = checkpoint
    if (this.db.prepare(`SELECT 1 FROM wave_signals WHERE provider_id=? AND track_id=? AND event=?
      AND kind IN ('complete','majority','skip','repeat') LIMIT 1`).get(track.providerId, track.trackId, id)) return false
    const { total, mediaMs = total, duration, startedAt, qualified } = result
    const fraction = duration ? mediaMs / duration : 0
    const kind = end === 'ended' && fraction >= waveLearning.completeFraction ? 'complete' :
      fraction > 0.5 ? 'majority' :
      checkpoint.wave.skip && total <= waveLearning.skipLimitMs && fraction < waveLearning.skipFraction ? 'skip' : null
    const reaction = kind ? this.insert(track, kind, id, now) : false
    const earlier = qualified && this.db.prepare(`SELECT 1 FROM statistics_sessions
      WHERE provider_id=? AND track_id=? AND id<>? AND qualified_at>? AND qualified_at<? LIMIT 1`)
      .get(track.providerId, track.trackId, id, resetAt, startedAt)
    const repeat = earlier ? this.insert(track, 'repeat', id, now) : false
    return reaction || repeat
  }

  // Observe actual collection mutations. Repeated ADD requests leave the count unchanged.
  collection<T>(action: LibraryAction, apply: () => T, now = Date.now(), scope?: string): T {
    const kind = action.kind === 'favoritePlaylist' || (action.kind === 'favorite' && action.value) ? 'like' :
      action.kind === 'addTracksToPlaylists' || (action.kind === 'playlistTrack' && action.value) ? 'playlist' : null
    if (!kind) return apply()
    const tracks = action.kind === 'addTracksToPlaylists' ? action.tracks :
      action.kind === 'favoritePlaylist' ? this.db.prepare('SELECT provider_id,track_id FROM playlist_tracks WHERE playlist_id=?')
        .all(action.id).map(row => ({ providerId: String(row.provider_id), trackId: String(row.track_id) })) :
        action.kind === 'favorite' || action.kind === 'playlistTrack' ? [action.track] : []
    const count = this.db.prepare(kind === 'like' ? 'SELECT favorite AS total FROM tracks WHERE provider_id=? AND track_id=?' :
      'SELECT count(*) AS total FROM playlist_tracks WHERE provider_id=? AND track_id=?')
    return this.transaction(() => {
      const before = tracks.map(track => Number(count.get(track.providerId, track.trackId)?.total ?? 0))
      const result = apply()
      tracks.forEach((track, i) => {
        if (Number(count.get(track.providerId, track.trackId)?.total ?? 0) > before[i]!) {
          this.insert(track, kind, scope ?? String(Math.floor(now / 86_400_000)), now)
        }
      })
      return result
    })
  }

  evidence(historyEnabled: boolean): WaveEvidence[] {
    return this.db.prepare(`SELECT provider_id,track_id,kind,at FROM (
      SELECT *, row_number() OVER (PARTITION BY provider_id, track_id, kind ORDER BY at DESC) AS sample
      FROM wave_signals WHERE (? OR kind IN ('like','playlist','dislike'))
    ) WHERE sample<=4 ORDER BY at DESC LIMIT 1200`).all(Number(historyEnabled)).map(row => ({
      id: trackKey({ providerId: String(row.provider_id), trackId: String(row.track_id) }),
      kind: row.kind as WaveSignal, at: Number(row.at),
    }))
  }

  reset(now = Date.now()) {
    this.transaction(() => {
      this.db.exec('DELETE FROM wave_signals; DELETE FROM wave_dislikes; DELETE FROM wave_profile')
      this.db.prepare('INSERT OR REPLACE INTO wave_learning VALUES(1,?)').run(now)
    })
  }

  private transaction<T>(operation: () => T) {
    this.db.exec('SAVEPOINT wave_feedback')
    try {
      const result = operation()
      this.db.exec('RELEASE wave_feedback')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK TO wave_feedback; RELEASE wave_feedback')
      throw error
    }
  }
}
