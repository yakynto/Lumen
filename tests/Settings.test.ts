import { describe, expect, it } from 'vitest'
import { defaults, settingsWith, shortcutOf } from '../src/types/settings'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { parsePlaylists } from '../src/library/playlistTransfer'
import { PlaybackEngine } from '../src/playback/PlaybackEngine'
import { restoreSession } from '../src/playback/session'
import { trackKey, type Track } from '../src/types/track'
import { join } from 'node:path'
import { playbackRates } from '../src/types/playbackSpeed'

const local: Track = { providerId: 'local', trackId: 'old-key', title: 'Track', artist: null,
  album: null, durationMs: 1000, artwork: null, metadata: {} }
const remote: Track = { ...local, providerId: 'soundcloud', trackId: '81', title: 'SoundCloud track',
  artwork: 'https://i1.sndcdn.com/art.jpg?token=private',
  metadata: { permalink: 'https://soundcloud.com/artist/song?track=123', token: 'secret' } }
const fingerprint = 'a'.repeat(64)

describe('app preferences', () => {
  it('defaults to normal speed with pitch preservation and validates all nine rates', () => {
    expect(defaults).toMatchObject({ playbackRate: 1, preservePitch: true })
    for (const playbackRate of playbackRates) {
      expect(settingsWith(defaults, { playbackRate, preservePitch: false })).toMatchObject({ playbackRate, preservePitch: false })
    }
    for (const playbackRate of [0, 0.9, 3, '1.25', NaN]) expect(() => settingsWith(defaults, { playbackRate })).toThrow()
    expect(() => settingsWith(defaults, { preservePitch: 'false' })).toThrow()
  })

  it('validates an allowlist of settings and shortcut bindings', () => {
    expect(defaults.lyrics.panelStyle).toBe('glass')
    expect(settingsWith(defaults, { lyrics: { panelStyle: 'clean' } }).lyrics).toEqual({ ...defaults.lyrics, panelStyle: 'clean' })
    expect(() => settingsWith(defaults, { lyrics: { panelStyle: 'invalid' } })).toThrow()
    expect(defaults.localView).toBe('list')
    expect(settingsWith(defaults, { localView: 'grid' })).toMatchObject({ localView: 'grid', favoritesView: 'list' })
    expect(defaults.autoplay).toBe(false)
    expect(settingsWith(defaults, { autoplay: true }).autoplay).toBe(false)
    expect(settingsWith(defaults, { language: 'en' }).favoritesView).toBe('list')
    const patch = { language: 'en', accent: '#AA33EF', scale: 110, close: 'tray',
      favoritesView: 'grid', favoritesSort: 'oldest', disabledProviders: ['local', 'local'] }
    expect(settingsWith(defaults, patch)).toMatchObject({ ...patch, accent: '#aa33ef', disabledProviders: ['local'] })
    for (const invalid of [{ token: 'secret' }, { scale: 50 }, { background: 'url(file:///secret)' }, { autoplay: 1 },
      { shortcuts: { search: 'Alt+F4' } }, { shortcuts: { search: 'Space' } }, { disabledProviders: ['../local'] },
      { localView: 'unknown' }, { favoritesView: 'unknown' }, { favoritesSort: 'unknown' }]) {
      expect(() => settingsWith(defaults, invalid)).toThrow()
    }
    expect(shortcutOf({ code: 'KeyK', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })).toBe('Ctrl+KeyK')
  })

  it('restores the last track and queue independently', () => {
    const raw = JSON.stringify({
      version: 1, tracks: [trackKey(local), trackKey(remote)], index: 1, position: 375, volume: .6,
    })
    const engine = new PlaybackEngine()
    restoreSession(engine, raw, [local, remote], { restoreTrack: true, restoreQueue: false })
    expect(engine.state()).toMatchObject({ queue: [{ track: remote }], position: 375, phase: 'Paused' })
    restoreSession(engine, raw, [local, remote], { restoreTrack: false, restoreQueue: true })
    expect(engine.state()).toMatchObject({ queue: [{ track: local }, { track: remote }], active: null, position: 0, volume: .6 })
  })

  it('keeps the previous fullscreen style for old profiles and validates Ambient Glow settings', () => {
    expect(settingsWith(defaults, { fullscreenScale: 80 })).toMatchObject({
      fullscreenStyle: 'blurred-artwork', fullscreenBackgroundSource: 'artwork', fullscreenScale: 80,
      fullscreenGlowIntensity: 55, fullscreenGlowSize: 100, fullscreenGlowBlur: 100,
    })
    expect(settingsWith(defaults, { fullscreenBackgroundSource: 'theme' }).fullscreenBackgroundSource).toBe('theme')
    expect(() => settingsWith(defaults, { fullscreenBackgroundSource: 'invalid' })).toThrow()
    for (const [intensity, size, blur] of [[0, 50, 50], [100, 200, 200]]) {
      const patch = { fullscreenStyle: 'ambient-glow', fullscreenGlowIntensity: intensity,
        fullscreenGlowSize: size, fullscreenGlowBlur: blur }
      expect(settingsWith(defaults, patch)).toMatchObject(patch)
    }
    for (const patch of [{ fullscreenStyle: 'unknown' }, { fullscreenGlowIntensity: 101 }, { fullscreenGlowIntensity: -1 },
      { fullscreenGlowSize: 49 }, { fullscreenGlowSize: 201 }, { fullscreenGlowBlur: 49 }, { fullscreenGlowBlur: 200.5 }]) {
      expect(() => settingsWith(defaults, patch)).toThrow()
    }
  })
})

describe('playlist backups and local storage', () => {
  it('relinks local files by fingerprint and imports public SoundCloud tracks without tokens or paths', () => {
    const first = openDatabase(':memory:')
    const second = openDatabase(':memory:')
    try {
      const from = new TrackLibrary(first)
      const to = new TrackLibrary(second)
      from.save(local, 'original-path.wav', undefined, { fingerprint, identity: '123', mime: 'audio/wav' })
      from.save(remote)
      const id = from.apply({ kind: 'createPlaylist', name: 'Trip' })!
      from.apply({ kind: 'editPlaylist', id, name: 'Trip', description: 'Saved description' })
      from.apply({ kind: 'playlistTrack', id, track: remote, value: true })
      from.apply({ kind: 'playlistTrack', id, track: local, value: true })
      const payload = JSON.stringify({ version: 1, kind: 'lumen-playlists', playlists: from.exportPlaylists() })
      expect(payload).not.toMatch(/secret|private|token|original-path/)
      const imported = parsePlaylists(JSON.parse(payload))
      to.save({ ...local, trackId: 'new-key' }, 'new-local-file.wav', undefined, { fingerprint, identity: '123', mime: 'audio/wav' })
      expect(to.importPlaylists(imported)).toBe(0)
      expect(to.snapshot().playlists[0]).toMatchObject({
        name: 'Trip', description: 'Saved description',
        tracks: [{ providerId: 'soundcloud', trackId: '81' }, { providerId: 'local', trackId: 'new-key' }],
      })
      expect(to.find('soundcloud', '81')?.metadata.permalink).toBe('https://soundcloud.com/artist/song')
      expect(() => parsePlaylists({ version: 1, kind: 'lumen-playlists', playlists: [{ name: 'X', description: '', tracks: [], cover: '../../file' }] })).toThrow()
    } finally { first.close(); second.close() }
  })

  it('removes only unused images and preserves tracks from another tracked folder', () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      const file = join('Audio', 'first.wav')
      library.save(local, file, { bytes: Uint8Array.of(1), mime: 'image/png', hash: 'old' })
      library.save({ ...local, trackId: 'retained', artwork: 'lumen://app/artwork/keep' },
        join('Audio', 'Nested', 'second.wav'), { bytes: Uint8Array.of(3), mime: 'image/png', hash: 'keep' })
      library.rememberFolder('Audio')
      library.rememberFolder(join('Audio', 'Nested'))
      const id = library.folders()[0]!.id
      library.apply({ kind: 'removeFolderTracks', id })
      expect(library.localSources().map(source => source.trackId)).toEqual(['retained'])
      expect(library.clearUnusedArtwork()).toBe(1)
      expect(library.artwork('keep')).not.toBeNull()
    } finally { db.close() }
  })
})
