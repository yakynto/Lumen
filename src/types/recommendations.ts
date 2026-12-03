import type { Track } from './track'

export const chartLinks = { tuneping: 'https://tuneping.com', listenbrainz: 'https://listenbrainz.org/statistics/?range=week',
  appleMusic: 'https://music.apple.com/kz/new/top-charts/daily-global-top-charts' } as const

export interface ChartSource {
  provider: keyof typeof chartLinks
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
