import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { migrate, migrations, openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { parseLibraryAction, positiveId } from '../src/main/libraryRequests'
import { ListeningHistory } from '../src/playback/listeningHistory'
import type { Track } from '../src/types/track'

const local: Track = { providerId: 'local', trackId: '42', title: 'Локальный',
  album: null, artist: null, durationMs: 3000, artwork: 'lumen://app/artwork/local', metadata: {} }
const cloud: Track = { ...local, providerId: 'soundcloud', title: 'Онлайн', artwork: null }
const nextProvider: Track = { ...local, providerId: 'other', title: 'Другой сервис', artwork: null }
const key = ({ providerId, trackId }: Track) => ({ providerId, trackId })

describe('SQLite collections', () => {
  it('removes selected or all local tracks and preserves online tracks and playlists', () => {
    using db = openDatabase(':memory:')
    const library = new TrackLibrary(db)
    const first = { ...local, trackId: 'a'.repeat(64) }
    const second = { ...local, trackId: 'b'.repeat(64) }
    for (const track of [first, second, cloud]) library.save(track)
    const id = library.apply({ kind: 'createPlaylist', name: 'Mixed' })!
    for (const track of [first, second, cloud]) library.apply({ kind: 'playlistTrack', id, track, value: true })
    expect(() => parseLibraryAction({ kind: 'removeLocalTracks', tracks: [first, cloud] })).toThrow()
    const remove = parseLibraryAction({ kind: 'removeLocalTracks', tracks: [first, first] })
    expect(library.apply(remove)).toBe(1)
    expect(library.snapshot().playlists[0]?.tracks).toEqual([key(second), key(cloud)])
    const all = parseLibraryAction({ kind: 'removeAllLocalTracks' })
    expect(library.apply(all)).toBe(1)
    expect(library.apply(all)).toBe(0)
    expect(library.snapshot().tracks.map(key)).toEqual([key(cloud)])
    expect(library.snapshot().playlists[0]?.tracks).toEqual([key(cloud)])
  })

  it('keeps old likes undated and records only new likes, including same-millisecond changes', () => {
    const db = new DatabaseSync(':memory:')
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    try {
      migrate(db, migrations.slice(0, -1))
      const library = new TrackLibrary(db)
      const other = { ...local, trackId: 'batch' }
      for (const track of [local, cloud, other, nextProvider]) library.save(track)
      db.prepare('UPDATE tracks SET favorite=1 WHERE provider_id=? AND track_id=?').run(local.providerId, local.trackId)
      migrate(db)
      const saved = (track: Track) => library.tracks().find(item => item.providerId === track.providerId && item.trackId === track.trackId)
      expect(saved(local)).toMatchObject({ favorite: true, likedAt: null, likeOrder: null })
      library.apply({ kind: 'favorite', track: local, value: true })
      expect(saved(local)?.likedAt).toBeNull()
      library.apply({ kind: 'favorite', track: nextProvider, value: true })
      const playlistId = library.apply({ kind: 'createPlaylist', name: 'Batch' })!
      for (const track of [local, cloud, other]) library.apply({ kind: 'playlistTrack', id: playlistId, track, value: true })
      expect(library.apply({ kind: 'favoritePlaylist', id: playlistId })).toBe(2)
      expect(saved(cloud)).toMatchObject({ favorite: true, likedAt: 1000, likeOrder: 2 })
      expect(saved(other)).toMatchObject({ favorite: true, likedAt: 1000, likeOrder: 2 })
      expect(saved(nextProvider)).toMatchObject({ favorite: true, likedAt: 1000, likeOrder: 1 })
      expect(saved(local)?.likedAt).toBeNull()
      now.mockReturnValue(2000)
      expect(library.apply({ kind: 'favoritePlaylist', id: playlistId })).toBe(0)
      expect(saved(cloud)?.likedAt).toBe(1000)
      library.apply({ kind: 'favorite', track: cloud, value: false })
      expect(saved(cloud)).toMatchObject({ favorite: false, likedAt: null, likeOrder: null })
      library.apply({ kind: 'favorite', track: cloud, value: true })
      expect(saved(cloud)).toMatchObject({ favorite: true, likedAt: 2000, likeOrder: 3 })
    } finally { now.mockRestore(); db.close() }
  })

  it('favorites playlist members by provider and track ID, with rollback and idempotent retries', () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      library.save(local)
      library.save(nextProvider)
      library.apply({ kind: 'favorite', track: nextProvider, value: true })
      const playlistId = library.saveCollection([cloud],
        { url: 'https://soundcloud.com/example/sets/mix', name: 'Imported playlist' })!.playlistId
      library.apply({ kind: 'playlistTrack', id: playlistId, track: local, value: true })
      library.apply({ kind: 'playlistTrack', id: playlistId, track: cloud, value: true })
      const likesId = library.saveProfileLikes([cloud], { url: 'https://soundcloud.com/example', name: 'Imported likes', artwork: null }, null)!
      const action = parseLibraryAction({ kind: 'favoritePlaylist', id: playlistId })
      db.exec(`CREATE TEMP TRIGGER fail_favorite BEFORE UPDATE OF favorite ON tracks
        WHEN NEW.provider_id='soundcloud' BEGIN SELECT RAISE(ABORT, 'write failed'); END`)
      expect(() => library.apply(action)).toThrow('write failed')
      expect(library.snapshot().tracks.filter(track => track.favorite).map(key)).toEqual([key(nextProvider)])
      db.exec('DROP TRIGGER fail_favorite')
      expect(library.apply({ kind: 'favoritePlaylist', id: likesId })).toBe(1)
      expect(library.apply(action)).toBe(1)
      expect(library.apply(action)).toBe(0)
      expect(library.snapshot().tracks.filter(track => track.favorite).map(key)).toEqual(expect.arrayContaining([local, cloud, nextProvider].map(key)))
      expect(library.snapshot().playlists.find(playlist => playlist.id === playlistId)?.tracks).toEqual([cloud, local].map(key))
      expect(() => parseLibraryAction({ kind: 'favoritePlaylist', id: -1 })).toThrow()
      expect(() => library.apply({ kind: 'favoritePlaylist', id: 999 })).toThrow('Unknown playlist')
    } finally { db.close() }
  })

  it('persists mixed membership, edits, order, artwork and likes across connections', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumen-collections-'))
    const path = join(dir, 'collections.sqlite')
    let id = 0
    try {
      const db = openDatabase(path)
      try {
        const library = new TrackLibrary(db)
        for (const track of [local, cloud, nextProvider]) library.save(track)
        id = library.apply({ kind: 'createPlaylist', name: 'Подборка' })!
        for (const track of [local, cloud, nextProvider, cloud]) {
          library.apply({ kind: 'playlistTrack', id, track, value: true })
        }
        expect(library.snapshot().playlists[0]?.artwork).toBe(local.artwork)
        library.apply({ kind: 'editPlaylist', id, name: 'В дороге', description: 'Музыка для поездки' })
        library.apply({ kind: 'movePlaylistTrack', id, track: nextProvider, target: local })
        library.apply({ kind: 'favorite', track: cloud, value: true })
        library.setPlaylistCover(id, { hash: 'cover', bytes: Uint8Array.of(1, 2), mime: 'image/png' })
        expect(() => library.setPlaylistCover(999, { hash: 'orphan', bytes: Uint8Array.of(1), mime: 'image/png' })).toThrow()
        expect(library.artwork('orphan')).toBeNull()
      } finally { db.close() }
      const reopened = openDatabase(path)
      try {
        const library = new TrackLibrary(reopened)
        expect(library.snapshot().playlists).toEqual([{
          id, name: 'В дороге', description: 'Музыка для поездки', artwork: 'lumen://app/artwork/cover', customCover: true,
          tracks: [nextProvider, local, cloud].map(key),
        }])
        expect(library.snapshot().tracks.filter(track => track.favorite).map(key)).toEqual([key(cloud)])
        library.apply({ kind: 'favorite', track: cloud, value: false })
        expect(library.snapshot().tracks.every(track => !track.favorite)).toBe(true)
        library.apply({ kind: 'resetPlaylistCover', id })
        expect(library.snapshot().playlists[0]?.artwork).toBe(local.artwork)
        library.apply({ kind: 'playlistTrack', id, track: local, value: false })
        expect(library.snapshot().playlists[0]?.tracks).toEqual([key(nextProvider), key(cloud)])
        library.apply({ kind: 'deletePlaylist', id })
        expect(library.snapshot().playlists).toEqual([])
        expect(library.count()).toBe(3)
        expect(reopened.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      } finally { reopened.close() }
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('keeps old playlist order and dates, counts confirmed plays and tracks history preference', () => {
    const db = new DatabaseSync(':memory:')
    try {
      migrate(db, migrations.slice(0, 4))
      db.exec(`INSERT INTO tracks(provider_id,track_id,title,metadata,last_played)
        VALUES ('local','42','Локальный','{}',123),('soundcloud','42','Онлайн','{}',NULL);
        INSERT INTO playlists(id,name) VALUES (1,'Старый плейлист');
        INSERT INTO playlist_tracks(playlist_id,provider_id,track_id) VALUES (1,'soundcloud','42'),(1,'local','42');`)
      migrate(db)
      const library = new TrackLibrary(db)
      expect(library.snapshot().playlists[0]?.tracks).toEqual([key(cloud), key(local)])
      expect(library.snapshot().history[0]).toMatchObject({ track: key(local), listenedAt: 123, qualified: false })
      library.apply({ kind: 'played', track: local })
      library.apply({ kind: 'played', track: local })
      library.apply({ kind: 'historyEnabled', value: false })
      library.apply({ kind: 'played', track: cloud })
      const history = library.snapshot().history
      expect(history).toHaveLength(3)
      expect(history[0]?.qualified).toBe(true)
      expect(library.snapshot().tracks.find(track => track.providerId === 'local')?.listenCount).toBe(2)
      library.apply({ kind: 'removeHistory', id: history[0]!.id })
      expect(library.snapshot().tracks.find(track => track.providerId === 'local')?.listenCount).toBe(1)
      library.apply({ kind: 'clearHistory' })
      expect(library.snapshot().history).toEqual([])
      expect(library.snapshot().historyEnabled).toBe(false)
      expect(library.snapshot().tracks.every(track => track.lastPlayed === null)).toBe(true)
    } finally { db.close() }
  })

  it('remembers folders by ID and rejects invalid collection requests', () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      library.rememberFolder(join('Music', 'Albums'))
      library.rememberFolder(join('Music', 'Albums'))
      const folders = library.snapshot().folders
      expect(folders).toEqual([{ id: expect.any(Number), name: 'Albums', missing: false }])
      library.apply({ kind: 'forgetFolder', id: folders[0]!.id })
      expect(library.folders()).toEqual([])
      expect(() => parseLibraryAction({ kind: 'editPlaylist', id: 1, name: 'Name', description: 'x'.repeat(1001) })).toThrow()
      expect(() => parseLibraryAction({ kind: 'movePlaylistTrack', id: 1, track: local, target: '/audio' })).toThrow()
      expect(() => positiveId('1')).toThrow()
    } finally { db.close() }
  })
})

it('counts only advancing playback once per session and ignores seeks and disabled history', () => {
  const history = new ListeningHistory()
  const sample = { active: 1, phase: 'Playing' as const, position: 0, duration: 3000 }
  history.reset(0)
  const short = { ...sample, position: 350 }
  expect(history.observe(sample, short, 350, true)).toBe(false)
  const seek = { ...sample, position: 2400 }
  expect(history.observe(short, seek, 400, true)).toBe(false)
  const start = { ...sample, phase: 'Loading' as const }
  expect(history.observe(seek, start, 600, true)).toBe(false)
  expect(history.observe(start, sample, 700, true)).toBe(false)
  expect(history.observe(sample, { ...sample, position: 750 }, 1450, true)).toBe(false)
  expect(history.observe({ ...sample, position: 750 }, { ...sample, position: 1500 }, 2200, true)).toBe(true)
  expect(history.observe({ ...sample, position: 1500 }, { ...sample, position: 2250 }, 2950, true)).toBe(false)
  expect(history.observe(sample, { ...sample, position: 1800 }, 5000, false)).toBe(false)
})
