import type { Track, TrackKey } from './track'

export const metadataSources = { musicbrainz: 'MusicBrainz', itunes: 'iTunes Search', lrclib: 'LRCLIB', wikidata: 'Wikidata' }
export type MetadataSource = keyof typeof metadataSources
export const metadataDefaults = {
  automatic: true, titles: true, artists: true, lyrics: true, wave: true, statistics: true,
  musicbrainz: true, itunes: true, lrclib: true, wikidata: true,
}
export type MetadataPreferences = typeof metadataDefaults

export function metadataWith(base: MetadataPreferences, value: unknown): MetadataPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid metadata preferences')
  const result = { ...base }
  for (const [key, enabled] of Object.entries(value)) {
    if (!Object.hasOwn(metadataDefaults, key) || typeof enabled !== 'boolean') throw new Error('Invalid metadata option')
    result[key as keyof MetadataPreferences] = enabled
  }
  return result
}

export type Confidence = 'high' | 'medium' | 'low'
export interface RecordingInfo {
  artist: string
  title: string
  original: string
  guests?: string[]
  aliases?: string[]
  titles?: string[]
  album?: string
  year?: string
  genre?: string
  writer?: string
  producer?: string
  remixer?: string
  isrc?: string
  durationMs?: number
  link?: string
  originalLink?: string
  originalArtist?: string
  ids: Partial<Record<MetadataSource, string>>
}
export interface MetadataCandidate extends RecordingInfo {
  confidence: Confidence
  score: number
  evidence: string[]
}
export interface MetadataDetails {
  raw: Track
  candidates: MetadataCandidate[]
  checked: number | null
  failed: MetadataSource[]
  manual: RecordingInfo | 'raw' | null
  current: RecordingInfo | null
  pending: boolean
}
export type MetadataEdit = 'restore' | 'auto' | { choice: string } | { artist: string; title: string; original: string; originalArtist?: string }
export interface MetadataLabel extends TrackKey {
  artist: string | null
  title: string | null
  lyricsKey: string
}
export interface MetadataProgress { total: number; done: number; running: boolean }
