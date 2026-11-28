import type { DatabaseSync } from 'node:sqlite'
import type { Track } from '../types/track'

export class TrackLibrary {
  constructor(private readonly db: DatabaseSync) {}

  count(): number {
    return Number(this.db.prepare('SELECT count(*) AS total FROM tracks').get()?.total)
  }

  save(track: Track, filePath?: string): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare(`INSERT INTO tracks
        (provider_id, track_id, title, artist, album, duration_ms, artwork, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider_id, track_id) DO UPDATE SET
        title=excluded.title, artist=excluded.artist, album=excluded.album,
        duration_ms=excluded.duration_ms, artwork=excluded.artwork, metadata=excluded.metadata`)
        .run(track.providerId, track.trackId, track.title, track.artist, track.album,
          track.durationMs, track.artwork, JSON.stringify(track.metadata))
      if (filePath !== undefined) {
        this.db.prepare(`INSERT INTO local_sources (provider_id, track_id, file_path) VALUES (?, ?, ?)
          ON CONFLICT(provider_id, track_id) DO UPDATE SET file_path=excluded.file_path`)
          .run(track.providerId, track.trackId, filePath)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  search(providerId: string, query: string, limit: number): Track[] {
    if (query.length > 256 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('Invalid search parameters')
    }
    const rows = this.db.prepare(`SELECT * FROM tracks WHERE provider_id=?
      AND instr(lumen_lower(title || ' ' || coalesce(artist,'') || ' ' || coalesce(album,'')), lumen_lower(?)) > 0
      ORDER BY title, track_id LIMIT ?`).all(providerId, query.trim(), limit)
    return rows.map(row => ({
      providerId: String(row.provider_id), trackId: String(row.track_id), title: String(row.title),
      artist: row.artist as string | null, album: row.album as string | null,
      durationMs: row.duration_ms as number | null, artwork: row.artwork as string | null,
      metadata: JSON.parse(String(row.metadata)) as Track['metadata'],
    }))
  }
}
