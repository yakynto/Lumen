import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProviderManager } from '../src/core/ProviderManager'
import { migrate, migrations, openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { LocalProvider } from '../src/providers/LocalProvider'
import { SoundCloudProvider } from '../src/providers/SoundCloudProvider'
import { assetPath, assertRequest, entryURL } from '../src/main/security'
import { parseDropPaths, parseLibraryAction } from '../src/main/libraryRequests'
import { trackKey, type Track } from '../src/types/track'

const song: Track = { providerId: 'local', trackId: '42', title: 'Орбита', artist: null, album: null,
  durationMs: 1400, artwork: null, metadata: { codec: 'PCM' } }

describe('library and migrations', () => {
  let db: DatabaseSync
  let library: TrackLibrary
  beforeEach(() => { db = openDatabase(':memory:'); library = new TrackLibrary(db) })
  afterEach(() => db.close())

  it('isolates provider IDs and refreshes a repeated import', () => {
    library.save(song, 'audio.wav')
    library.save({ ...song, providerId: 'soundcloud' })
    library.save({ ...song, album: 'Свет' }, 'audio.wav')
    expect(library.count()).toBe(2)
    expect(library.search('local', 'орбита', 10)).toEqual([{ ...song, album: 'Свет' }])
    expect(trackKey({ providerId: 'a:b', trackId: 'c' })).not.toBe(trackKey({ providerId: 'a', trackId: 'b:c' }))
  })

  it('rolls back a partially saved local source', () => {
    library.save(song, 'audio.wav')
    expect(() => library.save({ ...song, trackId: 'other' }, 'audio.wav')).toThrow()
    expect(library.count()).toBe(1)
  })

  it('keeps existing records on reopen and rejects future versions', () => {
    library.save(song)
    migrate(db)
    expect(library.count()).toBe(1)
    db.exec('PRAGMA user_version=17')
    expect(() => migrate(db)).toThrow(/новая|новую|новая версия/u)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(17)
    expect(library.count()).toBe(1)
  })

  it('rolls back failed migration DDL and version together', () => {
    expect(() => migrate(db, [...migrations, 'CREATE TABLE pending(id INTEGER); INVALID SQL'])).toThrow()
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='pending'").get()).toBeUndefined()
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(migrations.length)
  })

  it('migrates an existing library and persists favorites and playlist membership', () => {
    const old = new DatabaseSync(':memory:')
    try {
      migrate(old, migrations.slice(0, 1))
      old.prepare("INSERT INTO tracks (provider_id, track_id, title, metadata) VALUES ('local', '42', 'Орбита', '{}')").run()
      migrate(old)
      const migrated = new TrackLibrary(old)
      expect(migrated.snapshot().tracks[0]).toMatchObject({ title: song.title, favorite: false, addedOrder: null })
      const id = migrated.apply({ kind: 'createPlaylist', name: 'Коллекция' })!
      migrated.apply({ kind: 'favorite', track: song, value: true })
      migrated.apply({ kind: 'playlistTrack', id, track: song, value: true })
      migrated.apply({ kind: 'playlistTrack', id, track: song, value: true })
      migrated.save(song)
      expect(migrated.snapshot()).toMatchObject({ tracks: [{ favorite: true, addedOrder: 1 }],
        playlists: [{ id, name: 'Коллекция', tracks: [{ providerId: 'local', trackId: '42' }] }] })
      migrated.apply({ kind: 'playlistTrack', id, track: song, value: false })
      expect(migrated.snapshot().playlists[0]?.tracks).toEqual([])
    } finally { old.close() }
  })

  it('reads a real PCM file, deduplicates it and persists data across connections', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumen-test-'))
    const dbPath = join(dir, 'data.sqlite')
    try {
      const path = fileURLToPath(new URL('./fixtures/Tone.wav', import.meta.url))
      const first = openDatabase(dbPath)
      try {
        const local = new LocalProvider(new TrackLibrary(first))
        await local.importSelectedFile(path)
        await local.importSelectedFile(path)
      } finally { first.close() }
      const second = openDatabase(dbPath)
      try {
        const local = new LocalProvider(new TrackLibrary(second))
        expect(await local.search.search('tone', 5)).toMatchObject([{ title: 'Tone', durationMs: 100,
          metadata: { channels: 1, sampleRate: 8000 } }])
      } finally { second.close() }
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})

describe('providers', () => {
  const sc = new SoundCloudProvider()
  it('checks capability consistency, uniqueness and lookup', () => {
    const manager = new ProviderManager()
    manager.register(sc)
    expect(manager.get(sc.id)).toBe(sc)
    expect(manager.list()[0]?.capabilities.playback).toBe(true)
    expect(() => manager.register(sc)).toThrow()
    expect(() => manager.get('unknown')).toThrow()
    expect(() => manager.register({ ...sc, id: 'test', capabilities: { ...sc.capabilities, auth: true } })).toThrow()
  })

  it('builds an official embed and rejects foreign origins', () => {
    const link = 'https://soundcloud.com/artist/track'
    const embed = new URL(sc.embedUrl(link))
    expect(embed.origin + embed.pathname).toBe('https://w.soundcloud.com/player/')
    expect(embed.searchParams.get('url')).toBe(link)
    expect(() => sc.embedUrl('https://other.example/artist/track')).toThrow()
    expect(() => sc.embedUrl('https://soundcloud.com@other.example/artist/track')).toThrow()
  })

  it('normalizes the public SC.Widget metadata callback', async () => {
    const track = await sc.readMetadata({ getCurrentSound: cb => cb({
      id: 42, title: 'Tone', duration: 123, user: { username: 'Artist' }, artwork_url: null,
      permalink_url: 'https://soundcloud.com/artist/tone',
    }) })
    expect(track).toMatchObject({ providerId: 'soundcloud', trackId: '42', durationMs: 123, artist: 'Artist' })
    await expect(sc.readMetadata({ getCurrentSound: cb => cb(null) })).rejects.toThrow()
  })
})

describe('desktop boundary', () => {
  it('serves only application assets', () => {
    expect(assetPath(entryURL)).toBe('index.html')
    expect(assetPath('lumen://app/assets/main-X.js')).toBe('assets/main-X.js')
    for (const url of ['file:///C:/test.js', 'lumen://other/index.html',
      'lumen://app/assets/%2e%2e%2fprivate.js', 'lumen://app/secret.sqlite']) expect(assetPath(url)).toBeNull()
  })
  it('requires the trusted top frame and the exact IPC argument count', () => {
    expect(() => assertRequest(true, entryURL, [])).not.toThrow()
    expect(() => assertRequest(false, entryURL, [])).toThrow()
    expect(() => assertRequest(true, 'https://soundcloud.com', [])).toThrow()
    expect(() => assertRequest(true, entryURL, ['C:/private'])).toThrow()
  })

  it('rejects malformed mutations and non-absolute or device drop paths', () => {
    expect(parseLibraryAction({ kind: 'createPlaylist', name: '  В дороге ' })).toEqual({ kind: 'createPlaylist', name: 'В дороге' })
    expect(() => parseLibraryAction({ kind: 'favorite', track: { providerId: '..', trackId: '1' }, value: true })).toThrow()
    expect(() => parseLibraryAction({ kind: 'playlistTrack', id: 1.2, track: song, value: true })).toThrow()
    expect(() => parseDropPaths(['../Tone.wav'])).toThrow()
    expect(() => parseDropPaths(['//?/pipe/test'])).toThrow()
  })
})
