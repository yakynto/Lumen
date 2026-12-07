import type { LibraryTrack } from './library'
import type { TrackKey } from './track'

export const waveQueueSize = 8
export const waveRefillThreshold = 5
export const waveRecentLimit = 32

export const waveMoods = ['any', 'calm', 'sad', 'dark', 'energetic', 'happy', 'aggressive', 'atmospheric'] as const
export const waveFamiliarity = ['all', 'favorites', 'similar', 'new'] as const
export const waveLanguages = ['any', 'ru', 'en', 'other'] as const
export const waveSources = ['all', 'soundcloud', 'local'] as const
export const waveCategories = ['familiar', 'similar', 'experimental'] as const
export const waveGenres = ['ambient', 'classical', 'electronic', 'folk', 'hip hop', 'jazz', 'metal', 'phonk', 'pop', 'rock',
  'soul', 'techno', 'house', 'drum and bass', 'indie rock', 'indie pop', 'synthwave', 'rnb', 'blues', 'reggae'] as const

export interface WaveSettings {
  mood: typeof waveMoods[number]
  familiarity: typeof waveFamiliarity[number]
  language: typeof waveLanguages[number]
  source: typeof waveSources[number]
  genres: string[]
  diversity: number
  balance: Record<typeof waveCategories[number], number>
  timeOfDay: boolean
}

export const defaultWaveSettings: WaveSettings = {
  mood: 'any', familiarity: 'all', language: 'any', source: 'all', genres: [], diversity: 50,
  balance: { familiar: 55, similar: 30, experimental: 15 }, timeOfDay: true,
}

export type WaveSeed = { kind: 'track' | 'artist'; track: TrackKey } | { kind: 'playlist'; id: number }
export interface WavePreferences {
  settings: WaveSettings
  genreOptions: string[]
  profile: { genres: string[]; artists: string[] }
}

export interface WavePlay {
  track: TrackKey
  at: number
  sequence?: number
}

export interface WaveRequest {
  session: number
  current: TrackKey | null
  upcoming: TrackKey[]
  recent: WavePlay[]
  failed: TrackKey[]
  replan?: boolean
  rotate?: boolean
}

export interface WaveBatch {
  tracks: LibraryTrack[]
  retryMs: number
  replace?: boolean
}
