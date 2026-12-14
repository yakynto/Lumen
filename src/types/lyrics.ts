export interface LyricsWord { text: string; timeMs: number; endMs: number }

export interface LyricsLine {
  timeMs: number
  text: string
  words?: LyricsWord[]
  endMs?: number
  syllables?: boolean
  translation?: string
  romanization?: string
  voice?: string
  background?: string
  duet?: LyricsLine[]
}

export type LyricsMatch =
  | { status: 'synced'; lines: LyricsLine[]; fileOffsetMs: number }
  | { status: 'plain'; text: string }
  | { status: 'instrumental' | 'not-found' }

export type LyricsResult = {
  match: LyricsMatch | { status: 'network-error' }
  source: string | null
  offsetMs: number
  recognition?: { language: string }
  variant?: LyricsVariant
  variants?: LyricsVariant[]
  pinned?: boolean
  cancelled?: true
}

export const lyricsFormats = ['txt', 'lrc', 'elrc', 'ttml', 'srt', 'vtt'] as const
export type LyricsFormat = typeof lyricsFormats[number]
export type LyricsTiming = 'plain' | 'line' | 'word' | 'syllable' | 'instrumental'
export interface LyricsVariant {
  id: string
  provider: string
  source: string
  url?: string
  credit?: string
  title: string
  artist: string
  durationSeconds: number | null
  timing: LyricsTiming
  score: number
  translation: boolean
  preview?: string
  editable?: boolean
  original?: boolean
}

export interface LyricsManualQuery { title: string; artist: string }
export interface LyricsLookupOptions { query?: LyricsManualQuery; prefetch?: boolean }
export interface LyricsSourceStatus { id: string; availability: 'unknown' | 'available' | 'unavailable' | 'limited' }
export const lyricsSources = [
  { id: 'embedded', name: 'Метаданные / Tags', formats: 'TXT · LRC · SYLT' },
  { id: 'sidecar', name: 'Файлы рядом / Sidecar files', formats: 'TXT · LRC · TTML · SRT · WebVTT' },
  { id: 'lrclib', name: 'LRCLIB', formats: 'TXT · LRC · Enhanced LRC · Lyricsfile' },
  { id: 'openhymnal', name: 'The Open Hymnal', formats: 'TXT' },
  { id: 'wikisource', name: 'Викитека / Wikisource', formats: 'TXT' },
] as const
export type LyricsSourceId = typeof lyricsSources[number]['id']
export const lyricsDefaultOrder: LyricsSourceId[] = lyricsSources.map(source => source.id)

export type LyricsImportResult = { status: 'imported'; lyrics: LyricsResult } | { status: 'cancelled' | 'invalid' }

export const lyricsOffsetLimitMs = 30_000

export interface LyricsPreferences {
  panelStyle: 'glass' | 'clean'
  autoSearch: boolean
  autoScroll: boolean
  wordSync: boolean
  fontSize: number
  weight: number
  lineHeight: number
  dim: number
  multiSource: boolean
  preferSynced: boolean
  preferWord: boolean
  autoSelect: boolean
  prefetch: boolean
  useRecognition: boolean
  sourceOrder: LyricsSourceId[]
  disabledSources: LyricsSourceId[]
}
export const lyricsDefaults: LyricsPreferences = {
  panelStyle: 'glass', autoSearch: true, autoScroll: true, wordSync: true, fontSize: 28, weight: 650, lineHeight: 1.35, dim: 52,
  multiSource: true, preferSynced: true, preferWord: true, autoSelect: true, prefetch: false, useRecognition: true,
  sourceOrder: lyricsDefaultOrder, disabledSources: [],
}
export const lyricsRanges = { fontSize: [16, 64], weight: [400, 900], lineHeight: [1, 2.4], dim: [0, 80] } as const

export function lyricsPreferencesWith(base: LyricsPreferences, patch: unknown): LyricsPreferences {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid lyrics preferences')
  const next = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if ((key === 'autoSearch' || key === 'autoScroll' || key === 'wordSync' || key === 'multiSource' ||
        key === 'preferSynced' || key === 'preferWord' || key === 'autoSelect' || key === 'prefetch' ||
        key === 'useRecognition') && typeof value === 'boolean') next[key] = value
    else if (key === 'panelStyle' && (value === 'glass' || value === 'clean')) next.panelStyle = value
    else if ((key === 'sourceOrder' || key === 'disabledSources') && Array.isArray(value) &&
      value.length <= lyricsDefaultOrder.length && new Set(value).size === value.length &&
      value.every(id => lyricsDefaultOrder.includes(id))) {
      next[key] = key === 'sourceOrder' ? [...value, ...lyricsDefaultOrder.filter(id => !value.includes(id))] : [...value]
    }
    else if (Object.hasOwn(lyricsRanges, key) && typeof value === 'number' && Number.isFinite(value)) {
      const field = key as keyof typeof lyricsRanges
      const [min, max] = lyricsRanges[field]
      if (value < min || value > max) throw new Error('Invalid lyrics preference range')
      next[field] = value
    } else throw new Error('Invalid lyrics preference')
  }
  return next
}
