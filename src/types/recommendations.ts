import type { Track } from './track'

export const chartLinks = { tuneping: 'https://tuneping.com', listenbrainz: 'https://listenbrainz.org/statistics/?range=week' } as const

export interface ChartSource {
  provider: 'tuneping' | 'listenbrainz'
  countries: string[]
  through: string | null
}

export interface RecommendationResult {
  tracks: Track[]
  mode: 'popular' | 'mixed' | 'personal'
  source: ChartSource | null
  stale: boolean
  limited: boolean
}

export type RecommendationRequest = 'cached' | 'normal' | 'refresh'
