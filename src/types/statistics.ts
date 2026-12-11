import type { TrackKey } from './track'

export const statisticsPeriods = ['week', 'month', 'quarter', 'year', 'all'] as const
export type StatisticsPeriod = typeof statisticsPeriods[number]
export type ListeningEnd = 'switched' | 'ended' | 'interrupted'
export interface ListeningCheckpoint {
  id: string
  seq: number
  track: TrackKey
  duration: number | null
  spans: { end: number; ms: number; mediaMs?: number }[]
  end: ListeningEnd | null
  wave?: { skip: boolean }
}

export interface Activity {
  ms: number
  plays: number
}

export interface DayActivity extends Activity {
  day: string
}

export interface DayTrack extends TrackKey {
  day: string
  title: string
  artwork: string | null
  plays: number
}

export interface StatisticsMetrics extends Activity {
  tracks: number
  artists: number
  days: number
  dailyMs: number
  streak: number
  longest: number
}

export interface TrackRanking extends TrackKey, Activity {
  title: string
  artist: string | null
  artwork: string | null
  skips: number
}

export interface NamedRanking extends Activity {
  name: string
}

export interface StatisticsReport {
  range: { from: string; through: string }
  metrics: StatisticsMetrics
  previous: StatisticsMetrics | null
  days: DayActivity[]
  dayTracks: DayTrack[]
  hours: Activity[]
  tracks: TrackRanking[]
  artists: NamedRanking[]
  genres: NamedRanking[]
  skipped: TrackRanking[]
  sources: NamedRanking[]
  outcomes: { completed: number; known: number; skips: number }
  legacy: number
}
