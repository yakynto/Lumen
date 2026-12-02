import type { Track } from './track'

export interface SearchPage {
  tracks: readonly Track[]
  next: string | null
  degraded?: boolean
}

export interface SearchTarget { providerId: string; cursor: string | null }

export interface SearchRequest {
  id: number
  query: string
  targets: SearchTarget[] | null
}

export interface SearchResult {
  tracks: Track[]
  next: SearchTarget[]
  failed: string[]
  degraded?: string[]
}
