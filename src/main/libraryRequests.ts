import { isAbsolute } from 'node:path'
import { playlistCoverMaxBytes, type LibraryAction } from '../types/library'
import type { TrackKey } from '../types/track'

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid request')
  return value as Record<string, unknown>
}

export function parseTrackKey(value: unknown): TrackKey {
  const { providerId, trackId } = record(value)
  if (typeof providerId !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(providerId)
    || typeof trackId !== 'string' || trackId.length < 1 || trackId.length > 1024) throw new Error('Invalid track key')
  return { providerId, trackId }
}

export function positiveId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Error('Invalid record ID')
  return value
}

export function parseLibraryAction(raw: unknown): LibraryAction {
  const { kind, name, id, value, track, description, target } = record(raw)
  if (kind === 'createPlaylist' && typeof name === 'string' && name.length <= 80 && name.trim()) {
    return { kind, name: name.trim() }
  }
  if (kind === 'editPlaylist' && typeof name === 'string' && name.trim() && name.length <= 80 &&
      typeof description === 'string' && description.length <= 1000) {
    return { kind, id: positiveId(id), name: name.trim(), description: description.trim() }
  }
  if (kind === 'deletePlaylist' || kind === 'favoritePlaylist' || kind === 'resetPlaylistCover' || kind === 'removeHistory' ||
      kind === 'forgetFolder' || kind === 'removeFolderTracks') {
    return { kind, id: positiveId(id) }
  }
  if (kind === 'movePlaylistTrack') return { kind, id: positiveId(id), track: parseTrackKey(track), target: parseTrackKey(target) }
  if (kind === 'historyEnabled' && typeof value === 'boolean') return { kind, value }
  if (kind === 'clearHistory') return { kind }
  if (kind === 'favorite' && typeof value === 'boolean') return { kind, track: parseTrackKey(track), value }
  if (kind === 'removeFavorites') {
    const { tracks } = record(raw)
    if (!Array.isArray(tracks) || !tracks.length) throw new Error('Invalid track selection')
    return { kind, tracks: Array.from(tracks, parseTrackKey) }
  }
  if (kind === 'removeLocal') return { kind, track: localTrackKey(track) }
  if (kind === 'removeAllLocalTracks') return { kind }
  if (kind === 'removeLocalTracks') {
    const { tracks } = record(raw)
    if (!Array.isArray(tracks) || !tracks.length) throw new Error('Invalid local track selection')
    return { kind, tracks: Array.from(tracks, localTrackKey) }
  }
  if (kind === 'removeSoundCloud') {
    const key = parseTrackKey(track)
    if (key.providerId !== 'soundcloud' || !/^\d{1,24}$/.test(key.trackId)) throw new Error('Invalid SoundCloud track')
    return { kind, track: key }
  }
  if (kind === 'played') return { kind, track: parseTrackKey(track) }
  if (kind === 'playlistTrack' && typeof value === 'boolean') return { kind, id: positiveId(id), track: parseTrackKey(track), value }
  if (kind === 'addTracksToPlaylists') {
    const { playlistIds, tracks, newPlaylistName, newPlaylistCover } = record(raw)
    if (!Array.isArray(playlistIds) || !Array.isArray(tracks) || !tracks.length) throw new Error('Invalid playlist selection')
    if (newPlaylistName !== undefined && (typeof newPlaylistName !== 'string' ||
        newPlaylistName.length > 80 || !newPlaylistName.trim())) throw new Error('Invalid playlist name')
    if (!playlistIds.length && newPlaylistName === undefined) throw new Error('Missing destination playlist')
    if (newPlaylistCover !== undefined && (newPlaylistName === undefined || !(newPlaylistCover instanceof ArrayBuffer) ||
        newPlaylistCover.byteLength < 12 || newPlaylistCover.byteLength > playlistCoverMaxBytes)) throw new Error('Invalid playlist cover')
    return { kind, playlistIds: [...new Set(Array.from(playlistIds, positiveId))], tracks: Array.from(tracks, parseTrackKey),
      ...(newPlaylistName === undefined ? {} : { newPlaylistName: newPlaylistName.trim() }),
      ...(newPlaylistCover === undefined ? {} : { newPlaylistCover }) }
  }
  throw new Error('Invalid library action')
}

export function localTrackKey(raw: unknown): TrackKey {
  const key = parseTrackKey(raw)
  if (key.providerId !== 'local' || !/^[a-f0-9]{64}$/.test(key.trackId)) throw new Error('Invalid local track')
  return key
}

export function parseDropPaths(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 2000) throw new Error('Invalid drop')
  return raw.map(path => {
    if (typeof path !== 'string' || path.length > 32767 || !isAbsolute(path) || path.includes('\0')
      || /^[\\/]{2}[?.][\\/]/.test(path)) throw new Error('Invalid dropped path')
    return path
  })
}
