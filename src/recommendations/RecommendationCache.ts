import type { DatabaseSync } from 'node:sqlite'
import type { Track, TrackKey } from '../types/track'
import type { AcousticFeatures } from './acousticFeatures'

export class RecommendationCache {
  constructor(private readonly db: DatabaseSync) {}

  read<T>(key: string): { at: number; value: T } | undefined {
    const row = this.db.prepare('SELECT updated_at,value FROM recommendation_cache WHERE key=?').get(key)
    return row && { at: Number(row.updated_at), value: JSON.parse(String(row.value)) as T }
  }

  write<T>(key: string, value: T, at = Date.now()) {
    this.db.prepare(`INSERT INTO recommendation_cache VALUES(?,?,?) ON CONFLICT(key)
      DO UPDATE SET updated_at=excluded.updated_at,value=excluded.value`).run(key, at, JSON.stringify(value))
  }

  pruneChecks(before: number) {
    this.db.prepare(`DELETE FROM recommendation_cache WHERE key LIKE 'check:%' AND updated_at<? AND key NOT IN (
      SELECT 'check:embed:' || json_array(
        coalesce(json_extract(item.value, '$.track.providerId'), json_extract(item.value, '$.providerId')),
        coalesce(json_extract(item.value, '$.track.trackId'), json_extract(item.value, '$.trackId')))
      FROM recommendation_cache AS snapshot, json_each(snapshot.value, '$.tracks') AS item
      WHERE snapshot.key IN ('popular', 'personal', 'displayed')
    )`).run(before)
  }

  feature(track: TrackKey, version: string): { features: AcousticFeatures | null } | undefined {
    const row = this.db.prepare('SELECT value FROM audio_features WHERE provider_id=? AND track_id=? AND version=?')
      .get(track.providerId, track.trackId, version)
    return row && { features: JSON.parse(String(row.value)) as AcousticFeatures | null }
  }

  saveFeature(track: TrackKey, version: string, features: AcousticFeatures | null) {
    this.db.prepare(`INSERT INTO audio_features VALUES(?,?,?,?) ON CONFLICT(provider_id,track_id)
      DO UPDATE SET version=excluded.version,value=excluded.value`).run(track.providerId, track.trackId, version, JSON.stringify(features))
  }

  hide(track: Track, recording: string) {
    this.db.prepare('INSERT OR IGNORE INTO recommendation_feedback VALUES(?,?,?,?)')
      .run(track.providerId, track.trackId, recording, JSON.stringify(track))
  }

  feedback(): { track: Track; recording: string }[] {
    return this.db.prepare('SELECT recording,value FROM recommendation_feedback ORDER BY rowid').all()
      .map(row => ({ recording: String(row.recording), track: JSON.parse(String(row.value)) as Track }))
  }
}
