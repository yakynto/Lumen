import type { Track } from '../../types/track'
import { playlistSkipReasons, type PlaylistSkip } from '../../types/soundcloudImport'
import { artworkUrl, publicLink } from './links'

export interface WidgetSound {
  id: number | string
  title: string
  user: { username: string }
  duration: number
  artwork_url: string | null
  permalink_url: string
  genre?: string
  tag_list?: string
  bpm?: number
  description?: string
  publisher_metadata?: { artist?: string; isrc?: string; album_title?: string; writer_composer?: string }
}

export interface WidgetPlaylistSound extends Omit<WidgetSound, 'duration' | 'user'> {
  duration: number | null
  user: { username: string } | null
}

export const playlistTrackLimit = 1000

function trackId(value: unknown): string | null {
  return (typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value))) &&
    /^\d{1,24}$/.test(String(value)) ? String(value) : null
}

function displayText(value: unknown, limit: number): string | null {
  return typeof value === 'string' && value.length <= limit ? value.trim() || null : null
}

function trackUrl(value: unknown): string | null {
  try { return publicLink(value, false) } catch { return null }
}

export function playlistSkip(raw: unknown): PlaylistSkip {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
  const id = trackId(value?.id)
  const title = displayText(value?.title, 1000)
  const url = trackUrl(value?.permalink_url)
  const artist = displayText((value?.publisher_metadata as { artist?: unknown } | null)?.artist, 512) ??
    displayText((value?.user as { username?: unknown } | null)?.username, 512)
  let reason: PlaylistSkip['reason']
  if (!value) reason = 'missing-entry'
  else if (typeof value.kind === 'string' && value.kind.trim() && value.kind !== 'track') reason = 'other-kind'
  else if (value.sharing !== undefined && value.sharing !== 'public') reason = 'non-public'
  else if (value.embeddable_by === 'none' || value.embeddable_by === 'me') reason = 'embedding-restricted'
  else if (value.policy === 'BLOCK' || value.access === 'blocked') reason = 'playback-blocked'
  else if (value.policy === 'SNIP' || value.access === 'preview') reason = 'preview-only'
  else if (value.streamable === false) reason = 'not-streamable'
  else reason = id && title && value.permalink_url != null && !url ? 'invalid-link' : 'incomplete'
  return { trackId: id, title, artist, artwork: artworkUrl(value?.artwork_url), url, reason }
}

export function readPlaylistSkip(raw: unknown): PlaylistSkip {
  const value = raw as Partial<PlaylistSkip> | null
  const reason = value?.reason
  if (!reason || !playlistSkipReasons.includes(reason) || reason === 'duplicate') throw new Error('Invalid skipped track')
  return { trackId: trackId(value.trackId), title: displayText(value.title, 1000), artist: displayText(value.artist, 512),
    artwork: artworkUrl(value.artwork), url: trackUrl(value.url), reason }
}

export function playlistSound(raw: unknown): WidgetPlaylistSound | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const id = value.id
  if ((typeof id !== 'string' && (typeof id !== 'number' || !Number.isSafeInteger(id))) || !/^\d{1,24}$/.test(String(id)) ||
      typeof value.title !== 'string' || !value.title.trim() || value.title.length > 1000 ||
      (value.kind !== undefined && value.kind !== 'track') || (value.sharing !== undefined && value.sharing !== 'public') ||
      value.embeddable_by === 'none' || value.embeddable_by === 'me' || soundCloudMusicMetadata(value).recommendationPlayable === false) return null
  try {
    const username = (value.user as { username?: unknown } | null)?.username
    const duration = value.duration
    return { id: String(id), title: value.title.trim(), user: typeof username === 'string' && username.trim() && username.length <= 512
      ? { username: username.trim() } : null, duration: typeof duration === 'number' && Number.isFinite(duration) && duration > 0 &&
      duration <= Number.MAX_SAFE_INTEGER ? Math.round(duration) : null, artwork_url: artworkUrl(value.artwork_url),
    permalink_url: publicLink(value.permalink_url, false), ...soundCloudMusicFields(value) }
  } catch { return null }
}

export function fromPlaylistSound(value: unknown): Track | null {
  const sound = playlistSound(value)
  return sound && { providerId: 'soundcloud', trackId: String(sound.id), title: sound.title,
    artist: sound.publisher_metadata?.artist ?? sound.user?.username ?? null, album: null, durationMs: sound.duration,
    artwork: sound.artwork_url, metadata: { permalink: sound.permalink_url,
      ...(sound.publisher_metadata?.artist && sound.user?.username ? { uploader: sound.user.username } : {}),
      ...soundCloudMusicMetadata(value as Record<string, unknown>) } }
}

export function soundCloudMusicFields(raw: Record<string, unknown>): Partial<WidgetSound> {
  const result: Partial<WidgetSound> = {}
  if (typeof raw.genre === 'string' && raw.genre.trim() && raw.genre.length <= 160) result.genre = raw.genre.trim()
  if (typeof raw.tag_list === 'string' && raw.tag_list.trim()) result.tag_list = raw.tag_list.trim().slice(0, 2048)
  const bpm = typeof raw.bpm === 'number' || typeof raw.bpm === 'string' ? Number(raw.bpm) : NaN
  if (bpm >= 40 && bpm <= 250) result.bpm = bpm
  if (typeof raw.description === 'string' && raw.description.trim()) result.description = raw.description.trim().slice(0, 2048)
  const publisher = raw.publisher_metadata as Record<string, unknown> | null
  for (const key of ['artist', 'isrc', 'album_title', 'writer_composer'] as const) {
    const text = displayText(publisher?.[key], key === 'isrc' ? 20 : 512)
    if (text) (result.publisher_metadata ??= {})[key] = text
  }
  return result
}

export function soundCloudMusicMetadata(raw: Record<string, unknown>): Track['metadata'] {
  const { genre, tag_list, bpm, description, publisher_metadata } = soundCloudMusicFields(raw)
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
  const playCount = count(raw.playback_count)
  const likeCount = count(raw.likes_count) ?? count(raw.favoritings_count)
  const publisher = raw.publisher_metadata as { language?: unknown } | null
  const language = [raw.language, publisher?.language].find(value =>
    typeof value === 'string' && value.trim() && value.length <= 64)
  return { ...(genre ? { genre } : {}), ...(tag_list ? { tags: tag_list } : {}), ...(bpm ? { bpm } : {}),
    ...(publisher_metadata?.artist ? { artistCredit: publisher_metadata.artist } : {}),
    ...(description ? { description } : {}),
    ...(publisher_metadata?.isrc ? { isrc: publisher_metadata.isrc } : {}),
    ...(publisher_metadata?.album_title ? { albumTitle: publisher_metadata.album_title } : {}),
    ...(publisher_metadata?.writer_composer ? { writer: publisher_metadata.writer_composer } : {}),
    ...(typeof language === 'string' ? { language: language.trim() } : {}),
    ...(playCount !== null ? { playCount } : {}), ...(likeCount !== null ? { likeCount } : {}),
    ...((raw.policy === 'SNIP' || raw.policy === 'BLOCK' || raw.access === 'blocked' || raw.access === 'preview' ||
      raw.streamable === false) ? { recommendationPlayable: false } : {}) }
}

// This boundary is also used by main before any remote metadata reaches SQLite.
export function fromWidget(value: unknown): Track {
  const sound = value as Partial<WidgetSound> | null
  if (!sound || !['number', 'string'].includes(typeof sound.id) || !/^\d{1,24}$/.test(String(sound.id)) ||
      typeof sound.title !== 'string' || !sound.title.trim() || sound.title.length > 1000 ||
      typeof sound.user?.username !== 'string' || sound.user.username.length > 512 ||
      typeof sound.duration !== 'number' || !Number.isFinite(sound.duration) || sound.duration < 0 ||
      sound.duration > Number.MAX_SAFE_INTEGER) throw new Error('Некорректные метаданные SoundCloud.')
  return { providerId: 'soundcloud', trackId: String(sound.id), title: sound.title, artist: sound.user.username,
    album: null, durationMs: Math.round(sound.duration), artwork: artworkUrl(sound.artwork_url),
    metadata: { permalink: publicLink(sound.permalink_url, false), ...soundCloudMusicMetadata(sound as Record<string, unknown>) } }
}

// Forward only the display and music fields accepted by fromWidget.
export function displaySound(raw: unknown): WidgetSound | null {
  try {
    const track = fromWidget(raw)
    return { id: track.trackId, title: track.title, user: { username: track.artist! }, duration: track.durationMs!,
      artwork_url: track.artwork, permalink_url: String(track.metadata.permalink), ...soundCloudMusicFields(raw as Record<string, unknown>) }
  } catch { return null }
}
