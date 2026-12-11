import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import { basename, isAbsolute, relative, sep } from 'node:path'
import { trackKey, type Track, type TrackKey } from '../types/track'
import type { LibraryAction, LibrarySnapshot, LibraryTrack, Playlist } from '../types/library'
import type { PlaylistImportReport } from '../types/soundcloudImport'
import { parseCover, portableArtwork, portableOnline, type PortablePlaylist, type PortableTrack } from './playlistTransfer'
import { artworkUrl, publicLink } from '../providers/soundcloud/links'

export interface StoredArtwork {
  hash: string
  mime: string
  bytes: Uint8Array
}

export interface LocalSource {
  trackId: string
  path: string
  fingerprint: string | null
  identity: string | null
  mime: string | null
}

function readSource(row: Record<string, SQLOutputValue> | undefined): LocalSource | null {
  return row ? { trackId: String(row.track_id), path: String(row.file_path),
    fingerprint: row.fingerprint as string | null, identity: row.file_identity as string | null,
    mime: row.media_type as string | null } : null
}

function readTrack(row: Record<string, SQLOutputValue>): Track {
  return {
    providerId: String(row.provider_id), trackId: String(row.track_id), title: String(row.title),
    artist: row.artist as string | null, album: row.album as string | null,
    durationMs: row.duration_ms as number | null, artwork: row.artwork as string | null,
    metadata: JSON.parse(String(row.metadata)) as Track['metadata'],
  }
}

function within(root: string, path: string) {
  const child = relative(root, path)
  return child !== '' && child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child)
}

const nextLikeOrder = '(SELECT coalesce(max(like_order), 0) + 1 FROM tracks WHERE like_order IS NOT NULL)'

export class TrackLibrary {
  private searchVersion = 0
  constructor(private readonly db: DatabaseSync) {}
  get searchRevision() { return this.searchVersion }

  count(): number {
    return Number(this.db.prepare(`SELECT count(*) AS total FROM tracks
      WHERE json_extract(metadata, '$.catalogOnly') IS NOT 1`).get()?.total)
  }

  find(provider: string, id: string): Track | undefined {
    const row = this.db.prepare('SELECT * FROM tracks WHERE provider_id=? AND track_id=?').get(provider, id)
    return row && readTrack(row)
  }

  retainCatalogTracks(tracks: readonly Track[], action?: LibraryAction, cover?: StoredArtwork): number | undefined {
    this.db.exec('SAVEPOINT retain_catalog')
    try {
      const insert = this.db.prepare(`INSERT OR IGNORE INTO tracks
        (provider_id, track_id, title, artist, album, duration_ms, artwork, metadata)
        VALUES ('soundcloud', ?, ?, ?, ?, ?, ?, ?)`)
      for (const track of tracks) {
        insert.run(track.trackId, track.title, track.artist, track.album, track.durationMs, track.artwork,
          JSON.stringify({ ...track.metadata, catalogOnly: true }))
      }
      const result = action ? this.apply(action, cover) : undefined
      this.db.exec('RELEASE retain_catalog')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK TO retain_catalog; RELEASE retain_catalog')
      throw error
    }
  }

  sourcePlaylist(url: string): { playlistId: number; count: number } | undefined {
    const row = this.db.prepare(`SELECT p.id, (SELECT count(*) FROM playlist_tracks WHERE playlist_id=p.id) AS total
      FROM playlists p WHERE p.source_url=?`).get(url)
    return row && { playlistId: Number(row.id), count: Number(row.total) }
  }

  saveProfileLikes(tracks: Track[], profile: { url: string; name: string; artwork: string | null },
    refresh: { id: number; url: string } | null): number | null {
    let id: number | null = null
    this.transaction(() => {
      const existing = this.sourcePlaylist(profile.url)
      if (refresh) {
        if (this.sourcePlaylist(refresh.url)?.playlistId !== refresh.id ||
            (existing && existing.playlistId !== refresh.id)) return
        this.db.prepare('UPDATE playlists SET source_url=?, source_artwork=? WHERE id=?')
          .run(profile.url, profile.artwork, refresh.id)
        this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id=?').run(refresh.id)
        id = refresh.id
      } else {
        if (existing) return
        id = Number(this.db.prepare('INSERT INTO playlists(name, source_url, source_artwork) VALUES (?, ?, ?)')
          .run(profile.name, profile.url, profile.artwork).lastInsertRowid)
      }
      this.retainCatalogTracks(tracks)
      const add = this.db.prepare('INSERT INTO playlist_tracks(playlist_id, provider_id, track_id, position) VALUES (?, ?, ?, ?)')
      tracks.forEach((track, index) => add.run(id, track.providerId, track.trackId, index + 1))
    })
    return id
  }

  playlistImportReport(id: number): { url: string; report: PlaylistImportReport } | null {
    const row = this.db.prepare('SELECT source_url, import_report FROM playlists WHERE id=?').get(id)
    if (typeof row?.source_url !== 'string' || typeof row.import_report !== 'string') return null
    return { url: row.source_url, report: JSON.parse(row.import_report) as PlaylistImportReport }
  }

  savePlaylistRetry(id: number, tracks: Track[], report: PlaylistImportReport): PlaylistImportReport {
    let added = 0
    this.transaction(() => {
      const last = this.db.prepare('SELECT coalesce(max(position),0) AS position FROM playlist_tracks WHERE playlist_id=?')
      let position = Number(last.get(id)?.position)
      const add = this.db.prepare(`INSERT OR IGNORE INTO playlist_tracks(playlist_id, provider_id, track_id, position)
        VALUES (?, ?, ?, ?)`)
      for (const track of tracks) {
        this.save(track)
        added += Number(add.run(id, track.providerId, track.trackId, ++position).changes)
      }
      this.db.prepare('UPDATE playlists SET import_report=? WHERE id=?')
        .run(JSON.stringify({ ...report, count: report.count + added }), id)
    })
    return { ...report, count: report.count + added }
  }

  saveCollection(tracks: Track[], collection?: { url: string; name: string; artwork?: string | null; report?: PlaylistImportReport }):
    { playlistId: number; existing: boolean; count: number } | undefined {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = collection && this.sourcePlaylist(collection.url)
      if (existing) {
        this.db.exec('COMMIT')
        return { ...existing, existing: true }
      }
      // The library displays newest additions first. Preserve the widget's playlist order.
      for (const track of tracks.slice().reverse()) this.save(track)
      let result: { playlistId: number; existing: boolean; count: number } | undefined
      if (collection) {
        const { lastInsertRowid } = this.db.prepare('INSERT INTO playlists(name, source_url, source_artwork, import_report) VALUES (?, ?, ?, ?)')
          .run(collection.name, collection.url, artworkUrl(collection.artwork), collection.report ? JSON.stringify(collection.report) : null)
        const playlistId = Number(lastInsertRowid)
        const add = this.db.prepare('INSERT OR IGNORE INTO playlist_tracks(playlist_id, provider_id, track_id) VALUES (?, ?, ?)')
        let count = 0
        for (const track of tracks) count += Number(add.run(playlistId, track.providerId, track.trackId).changes)
        result = { playlistId, existing: false, count }
      }
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  save(track: Track, filePath?: string, artwork?: StoredArtwork,
    source?: { fingerprint: string; identity: string; mime: string }): void {
    this.db.exec('SAVEPOINT save_track')
    try {
      this.db.prepare(`INSERT INTO tracks
        (provider_id, track_id, title, artist, album, duration_ms, artwork, metadata, added_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT coalesce(max(added_order), 0) + 1 FROM tracks))
        ON CONFLICT(provider_id, track_id) DO UPDATE SET
        title=excluded.title, artist=excluded.artist, album=excluded.album,
        duration_ms=excluded.duration_ms, artwork=excluded.artwork, metadata=excluded.metadata,
        added_order=coalesce(tracks.added_order, excluded.added_order)`)
        .run(track.providerId, track.trackId, track.title, track.artist, track.album,
          track.durationMs, track.artwork, JSON.stringify(track.metadata))
      if (artwork) {
        this.db.prepare('INSERT OR IGNORE INTO artwork (hash, mime, bytes) VALUES (?, ?, ?)')
          .run(artwork.hash, artwork.mime, artwork.bytes)
      }
      if (filePath !== undefined) {
        this.db.prepare(`INSERT INTO local_sources (provider_id, track_id, file_path, fingerprint, file_identity, media_type)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(provider_id, track_id) DO UPDATE SET file_path=excluded.file_path,
          fingerprint=excluded.fingerprint, file_identity=excluded.file_identity, media_type=excluded.media_type`)
          .run(track.providerId, track.trackId, filePath, source?.fingerprint ?? null, source?.identity ?? null, source?.mime ?? null)
      }
      this.db.exec('RELEASE save_track')
      this.searchVersion++
    } catch (error) {
      this.db.exec('ROLLBACK TO save_track; RELEASE save_track')
      throw error
    }
  }

  localSources(): LocalSource[] {
    return this.db.prepare('SELECT * FROM local_sources').all().map(row => readSource(row)!)
  }

  localSource(trackId: string): LocalSource | null {
    return readSource(this.db.prepare("SELECT * FROM local_sources WHERE provider_id='local' AND track_id=?").get(trackId))
  }

  sourceAtPath(path: string): LocalSource | null {
    return readSource(this.db.prepare('SELECT * FROM local_sources WHERE file_path=?').get(path))
  }

  rememberFolder(path: string): void {
    this.db.prepare('INSERT OR IGNORE INTO import_folders(path) VALUES (?)').run(path)
  }

  folders(): { id: number; path: string }[] {
    return this.db.prepare('SELECT id, path FROM import_folders ORDER BY id').all()
      .map(row => ({ id: Number(row.id), path: String(row.path) }))
  }

  setPlaylistCover(id: number, artwork: StoredArtwork): void {
    this.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO artwork(hash,mime,bytes) VALUES (?,?,?)')
        .run(artwork.hash, artwork.mime, artwork.bytes)
      if (!this.db.prepare('UPDATE playlists SET cover_hash=? WHERE id=?').run(artwork.hash, id).changes) {
        throw new Error('Unknown playlist')
      }
    })
  }

  clearUnusedArtwork(): number {
    return Number(this.db.prepare(`DELETE FROM artwork
      WHERE NOT EXISTS (SELECT 1 FROM playlists WHERE cover_hash=artwork.hash)
        AND NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.artwork='lumen://app/artwork/' || artwork.hash)
        AND NOT EXISTS (SELECT 1 FROM statistics_sessions WHERE statistics_sessions.artwork='lumen://app/artwork/' || artwork.hash)`).run().changes)
  }

  exportPlaylists(): PortablePlaylist[] {
    return this.snapshot().playlists.map(playlist => {
      const tracks = playlist.tracks.map(key => {
        const item: PortableTrack = { ...key }
        const track = this.find(key.providerId, key.trackId)
        if (key.providerId === 'local') {
          const fingerprint = this.localSource(key.trackId)?.fingerprint
          if (fingerprint) item.fingerprint = fingerprint
        } else if (track && key.providerId === 'soundcloud') {
          try {
            item.online = { title: track.title, artist: track.artist, duration: track.durationMs,
              artwork: portableArtwork(track.artwork), url: publicLink(track.metadata.permalink, false) }
          } catch { /* The key is still useful on the original installation. */ }
        }
        return item
      })
      const cover = playlist.customCover && playlist.artwork ? this.artwork(playlist.artwork.split('/').at(-1)!) : null
      return { name: playlist.name, description: playlist.description, tracks,
        ...(cover?.mime === 'image/png' && { cover: Buffer.from(cover.bytes).toString('base64') }) }
    })
  }

  importPlaylists(playlists: PortablePlaylist[]): number {
    let missing = 0
    this.transaction(() => {
      const insert = this.db.prepare('INSERT INTO playlists(name,description) VALUES (?,?)')
      const add = this.db.prepare('INSERT OR IGNORE INTO playlist_tracks(playlist_id,provider_id,track_id) VALUES (?,?,?)')
      for (const list of playlists) {
        const id = Number(insert.run(list.name, list.description).lastInsertRowid)
        for (const item of list.tracks) {
          let track = this.find(item.providerId, item.trackId) ?? (item.fingerprint ? this.duplicate(item.fingerprint) ?? undefined : undefined)
          if (!track) {
            track = portableOnline(item)
            if (track) this.retainCatalogTracks([track])
          }
          if (track) add.run(id, track.providerId, track.trackId)
          else missing++
        }
        if (list.cover) this.setPlaylistCover(id, parseCover(list.cover))
      }
    })
    return missing
  }

  private transaction(operation: () => void): void {
    this.db.exec('SAVEPOINT library_change')
    try {
      operation()
      this.db.exec('RELEASE library_change')
    } catch (error) {
      this.db.exec('ROLLBACK TO library_change; RELEASE library_change')
      throw error
    }
  }

  private movePlaylistTrack(id: number, track: TrackKey, target: TrackKey) {
    this.transaction(() => {
      const rows = this.db.prepare(`SELECT id,provider_id,track_id FROM playlist_tracks
        WHERE playlist_id=? ORDER BY position,id`).all(id)
      const index = (key: TrackKey) => rows.findIndex(row => row.provider_id === key.providerId && row.track_id === key.trackId)
      const from = index(track)
      const to = index(target)
      if (from < 0 || to < 0 || from === to) return
      rows.splice(to, 0, rows.splice(from, 1)[0]!)
      const position = this.db.prepare('UPDATE playlist_tracks SET position=? WHERE id=?')
      rows.forEach((row, i) => position.run(i + 1, row.id!))
    })
  }

  private removeTracks(keys: TrackKey[]) {
    let removed = 0
    this.transaction(() => {
      const members = this.db.prepare('DELETE FROM playlist_tracks WHERE provider_id=? AND track_id=?')
      const sources = this.db.prepare('DELETE FROM local_sources WHERE provider_id=? AND track_id=?')
      const tracks = this.db.prepare('DELETE FROM tracks WHERE provider_id=? AND track_id=?')
      for (const { providerId, trackId } of keys) {
        members.run(providerId, trackId)
        sources.run(providerId, trackId)
        removed += Number(tracks.run(providerId, trackId).changes)
      }
    })
    if (removed) this.searchVersion++
    return removed
  }

  duplicate(fingerprint: string): Track | null {
    const row = this.db.prepare(`SELECT t.* FROM tracks t JOIN local_sources s USING (provider_id, track_id)
      WHERE s.fingerprint=? LIMIT 1`).get(fingerprint)
    return row ? readTrack(row) : null
  }

  search(providerId: string, query: string, limit: number, offset = 0): Track[] {
    if (query.length > 256 || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger(offset) || offset < 0) {
      throw new Error('Invalid search parameters')
    }
    const rows = this.db.prepare(`SELECT t.* FROM tracks t LEFT JOIN local_sources s USING (provider_id, track_id)
      WHERE t.provider_id=? AND instr(lumen_lower(t.title || ' ' || coalesce(t.artist,'') || ' ' ||
        coalesce(t.album,'') || ' ' || coalesce(json_extract(t.metadata, '$.genre'),'') ||
        ' ' || coalesce(lumen_basename(s.file_path),'')), lumen_lower(?)) > 0
      ORDER BY lumen_lower(t.title), t.track_id LIMIT ? OFFSET ?`).all(providerId, query.trim(), limit, offset)
    return rows.map(readTrack)
  }

  tracks(): LibraryTrack[] {
    return this.db.prepare(`SELECT t.*, h.last_played AS last_listen, h.listen_count FROM tracks t
      LEFT JOIN (SELECT provider_id,track_id,max(listened_at) AS last_played,sum(qualified) AS listen_count
        FROM listening_history GROUP BY provider_id,track_id) h USING(provider_id,track_id)
      ORDER BY t.added_order DESC,t.title,t.track_id`).all()
      .map(row => ({ ...readTrack(row), favorite: row.favorite === 1, addedOrder: row.added_order as number | null,
        likedAt: row.liked_at as number | null, likeOrder: row.like_order as number | null,
        lastPlayed: row.last_listen as number | null, listenCount: Number(row.listen_count ?? 0), missing: false }))
  }

  snapshot(): LibrarySnapshot {
    const playlists = new Map<number, Playlist>()
    for (const row of this.db.prepare(`SELECT id,name,description,cover_hash,source_url,source_artwork,
      import_report IS NOT NULL AS has_import_report FROM playlists ORDER BY id`).iterate()) {
      const id = Number(row.id)
      playlists.set(id, { id, name: String(row.name), description: String(row.description), tracks: [],
        artwork: row.cover_hash ? 'lumen://app/artwork/' + String(row.cover_hash) : artworkUrl(row.source_artwork), customCover: !!row.cover_hash,
        ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
        ...(row.has_import_report ? { hasImportReport: true } : {}) })
    }
    for (const row of this.db.prepare('SELECT playlist_id, provider_id, track_id FROM playlist_tracks ORDER BY playlist_id,position,id').iterate()) {
      playlists.get(Number(row.playlist_id))?.tracks.push({
        providerId: String(row.provider_id), trackId: String(row.track_id),
      })
    }
    const tracks = this.tracks()
    const byKey = new Map(tracks.map(track => [trackKey(track), track]))
    return {
      searchRevision: this.searchRevision,
      tracks,
      playlists: [...playlists.values()].map(playlist => ({ ...playlist, artwork: playlist.artwork ??
        playlist.tracks.map(track => byKey.get(trackKey(track))?.artwork).find(Boolean) ?? null })),
      history: this.db.prepare('SELECT * FROM listening_history ORDER BY listened_at DESC,id DESC').all()
        .map(row => ({ id: Number(row.id), listenedAt: Number(row.listened_at), qualified: row.qualified === 1,
          track: { providerId: String(row.provider_id), trackId: String(row.track_id) } })),
      historyEnabled: this.historyEnabled(),
      folders: this.folders().map(folder => ({ id: folder.id, name: basename(folder.path) || 'Корень диска', missing: false })),
    }
  }

  historyEnabled(): boolean {
    return this.db.prepare('SELECT history_enabled FROM library_settings WHERE id=1').get()?.history_enabled === 1
  }

  apply(action: LibraryAction, cover?: StoredArtwork): number | undefined {
    if (action.kind === 'createPlaylist') {
      return Number(this.db.prepare('INSERT INTO playlists (name) VALUES (?)').run(action.name).lastInsertRowid)
    }
    switch (action.kind) {
      case 'removeAllLocalTracks':
        return this.removeTracks(this.db.prepare("SELECT track_id FROM tracks WHERE provider_id='local'").all()
          .map(row => ({ providerId: 'local', trackId: String(row.track_id) })))
      case 'removeLocalTracks':
        return this.removeTracks(action.tracks)
      case 'removeFavorites': {
        let removed = 0
        this.transaction(() => {
          const clear = this.db.prepare(`UPDATE tracks SET favorite=0, liked_at=NULL, like_order=NULL
            WHERE provider_id=? AND track_id=? AND favorite=1`)
          for (const track of action.tracks) removed += Number(clear.run(track.providerId, track.trackId).changes)
        })
        return removed
      }
      case 'addTracksToPlaylists': {
        let added = 0
        this.transaction(() => {
          const ids = new Set(action.playlistIds)
          if (action.newPlaylistName !== undefined) {
            const id = this.apply({ kind: 'createPlaylist', name: action.newPlaylistName })!
            if (cover) this.setPlaylistCover(id, cover)
            ids.add(id)
          }
          const exists = this.db.prepare('SELECT 1 FROM playlists WHERE id=?')
          const append = this.db.prepare(`INSERT INTO playlist_tracks (playlist_id, provider_id, track_id)
            VALUES (?, ?, ?) ON CONFLICT(playlist_id, provider_id, track_id) DO NOTHING`)
          for (const id of ids) {
            if (!exists.get(id)) throw new Error('Unknown playlist')
            for (const track of action.tracks) added += Number(append.run(id, track.providerId, track.trackId).changes)
          }
        })
        return added
      }
      case 'favoritePlaylist': {
        let added = 0
        this.transaction(() => {
          if (!this.db.prepare('SELECT 1 FROM playlists WHERE id=?').get(action.id)) throw new Error('Unknown playlist')
          added = Number(this.db.prepare(`UPDATE tracks SET favorite=1, liked_at=?, like_order=${nextLikeOrder}
            WHERE favorite=0 AND (provider_id, track_id) IN (
              SELECT provider_id, track_id FROM playlist_tracks WHERE playlist_id=?
            )`).run(Date.now(), action.id).changes)
        })
        return added
      }
      case 'editPlaylist':
        if (!this.db.prepare('UPDATE playlists SET name=?,description=? WHERE id=?').run(action.name, action.description, action.id).changes) {
          throw new Error('Unknown playlist')
        }
        return action.id
      case 'deletePlaylist':
        this.transaction(() => {
          this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id=?').run(action.id)
          this.db.prepare('DELETE FROM playlists WHERE id=?').run(action.id)
        })
        return action.id
      case 'resetPlaylistCover':
        this.db.prepare('UPDATE playlists SET cover_hash=NULL WHERE id=?').run(action.id)
        return
      case 'movePlaylistTrack':
        this.movePlaylistTrack(action.id, action.track, action.target)
        return
      case 'forgetFolder':
        this.db.prepare('DELETE FROM import_folders WHERE id=?').run(action.id)
        return
      case 'removeFolderTracks': {
        const folders = this.folders()
        const root = folders.find(folder => folder.id === action.id)
        if (!root) return
        const preserved = folders.filter(folder => folder.id !== root.id)
        const tracks = this.localSources()
          .filter(source => within(root.path, source.path) && !preserved.some(folder => within(folder.path, source.path)))
          .map(source => ({ providerId: 'local', trackId: source.trackId }))
        this.transaction(() => {
          this.removeTracks(tracks)
          this.db.prepare('DELETE FROM import_folders WHERE id=?').run(root.id)
        })
        return
      }
      case 'historyEnabled':
        this.db.prepare('UPDATE library_settings SET history_enabled=? WHERE id=1').run(Number(action.value))
        return
      case 'clearHistory':
        this.db.exec('DELETE FROM listening_history')
        return
      case 'removeHistory':
        this.db.prepare('DELETE FROM listening_history WHERE id=?').run(action.id)
        return
    }
    const { providerId, trackId } = action.track
    if (action.kind === 'removeLocal' || action.kind === 'removeSoundCloud') {
      this.removeTracks([action.track])
      return
    }
    if (action.kind === 'played') {
      this.db.prepare(`INSERT INTO listening_history(provider_id,track_id,listened_at)
        SELECT provider_id,track_id,? FROM tracks WHERE provider_id=? AND track_id=?
          AND (SELECT history_enabled FROM library_settings WHERE id=1)=1`).run(Date.now(), providerId, trackId)
      return
    }
    if (action.kind === 'favorite') {
      const favorite = Number(action.value)
      this.db.prepare(`UPDATE tracks SET favorite=?, liked_at=?, like_order=CASE WHEN ? THEN ${nextLikeOrder} ELSE NULL END
        WHERE provider_id=? AND track_id=? AND favorite<>?`)
        .run(favorite, action.value ? Date.now() : null, favorite, providerId, trackId, favorite)
    } else if (action.value) {
      this.db.prepare('INSERT OR IGNORE INTO playlist_tracks (playlist_id, provider_id, track_id) VALUES (?, ?, ?)')
        .run(action.id, providerId, trackId)
    } else {
      this.db.prepare('DELETE FROM playlist_tracks WHERE playlist_id=? AND provider_id=? AND track_id=?')
        .run(action.id, providerId, trackId)
    }
    return undefined
  }

  artwork(hash: string): StoredArtwork | null {
    const row = this.db.prepare('SELECT mime, bytes FROM artwork WHERE hash=?').get(hash)
    return row?.bytes instanceof Uint8Array ? { hash, mime: String(row.mime), bytes: row.bytes } : null
  }
}
