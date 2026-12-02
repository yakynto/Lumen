import { createHash } from 'node:crypto'
import { artworkUrl, publicLink } from '../providers/soundcloud/links'
import { parseTrackKey } from '../main/libraryRequests'
import type { Track, TrackKey } from '../types/track'
import type { StoredArtwork } from './TrackLibrary'

export interface PortableTrack extends TrackKey {
  fingerprint?: string
  online?: { title: string; artist: string | null; duration: number | null; artwork: string | null; url: string }
}
export interface PortablePlaylist {
  name: string
  description: string
  tracks: PortableTrack[]
  cover?: string
}

export function portableArtwork(value: unknown): string | null {
  const validated = artworkUrl(value)
  if (!validated) return null
  const url = new URL(validated)
  url.search = ''
  url.hash = ''
  return url.href
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid backup')
  return value as Record<string, unknown>
}

export function parseCover(encoded: string): StoredArtwork {
  if (encoded.length > 4_000_000 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) throw new Error('Invalid cover')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length < 33 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      [bytes.readUInt32BE(16), bytes.readUInt32BE(20)].some(side => side < 1 || side > 768)) throw new Error('Invalid cover')
  return { hash: createHash('sha256').update(bytes).digest('hex'), bytes, mime: 'image/png' }
}

export function portableOnline(item: PortableTrack): Track | undefined {
  if (!item.online) return
  const { title, artist, duration, artwork, url } = item.online
  return { providerId: 'soundcloud', trackId: item.trackId, title, artist, album: null,
    durationMs: duration, artwork, metadata: { permalink: url } }
}

export function parsePlaylists(raw: unknown): PortablePlaylist[] {
  const { version, kind, playlists } = object(raw)
  if (version !== 1 || kind !== 'lumen-playlists' || !Array.isArray(playlists) || playlists.length > 2000) throw new Error('Invalid backup')
  let total = 0
  return playlists.map(entry => {
    const { name, description, tracks, cover } = object(entry)
    if (typeof name !== 'string' || !name.trim() || name.length > 80 ||
        typeof description !== 'string' || description.length > 1000 || !Array.isArray(tracks)) throw new Error('Invalid playlist')
    total += tracks.length
    if (total > 50_000) throw new Error('Backup too large')
    const parsed = tracks.map(item => {
      const row = object(item)
      const key = parseTrackKey(row)
      const result: PortableTrack = { ...key }
      if (key.providerId === 'local' && typeof row.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(row.fingerprint)) {
        result.fingerprint = row.fingerprint
      }
      if (key.providerId === 'soundcloud' && /^\d{1,24}$/.test(key.trackId) && row.online !== undefined) {
        const { title, artist, duration, artwork, url } = object(row.online)
        if (typeof title !== 'string' || !title.trim() || title.length > 1000 ||
            !(artist === null || typeof artist === 'string' && artist.length <= 512) ||
            !(duration === null || typeof duration === 'number' && Number.isSafeInteger(duration) && duration >= 0)) {
          throw new Error('Invalid online track')
        }
        result.online = { title, artist, duration, artwork: portableArtwork(artwork), url: publicLink(url, false) }
      }
      return result
    })
    const result: PortablePlaylist = { name: name.trim(), description, tracks: parsed }
    if (cover !== undefined) {
      if (typeof cover !== 'string') throw new Error('Invalid cover')
      parseCover(cover)
      result.cover = cover
    }
    return result
  })
}
