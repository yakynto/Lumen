import type { LibraryTrack } from '../types/library'
import type { SearchResult, SearchTarget } from '../types/search'
import { trackKey, type Track } from '../types/track'
import { normalized } from '../recommendations/recordings'
import { topAffinity, type WaveProfile } from './WaveProfile'

export interface WaveSources {
  refine?(track: LibraryTrack): LibraryTrack
  library(): { tracks: LibraryTrack[]; historyEnabled: boolean }
  playable(providerId: string): boolean
  catalogs(): string[]
  recommendations(): readonly Track[]
  search(query: string, targets: SearchTarget[], signal: AbortSignal): Promise<SearchResult>
  available(track: Track, signal: AbortSignal): Promise<boolean>
  retain(tracks: readonly Track[]): void
}

const coldStart = ['indie electronic', 'jazz', 'alternative rock', 'ambient', 'soul', 'instrumental hip hop']

function discoveryQueries(profile: WaveProfile) {
  const top = (map: WaveProfile['artists'], limit: number) => topAffinity(map, limit).map(([, item]) => item.name)
  const artists = top(profile.artists, 6), genres = top(profile.genres, 6), tags = top(profile.tags, 5)
  const queries = [...Array(Math.max(artists.length, genres.length, tags.length)).keys()].flatMap(i =>
    [artists[i], genres[i], genres[0] && tags[i] ? genres[0] + ' ' + tags[i] : tags[i]])
  const seen = new Set<string>()
  return [...queries, ...coldStart].flatMap(value => {
    const term = value?.trim().slice(0, 200)
    if (!term) return []
    const key = normalized(term)
    if (!key || seen.has(key)) return []
    seen.add(key)
    return [term]
  })
}

export class WaveCandidates {
  private readonly discovered = new Map<string, Track>()
  private readonly pages = new Map<string, { cursor: string | null; retryAt: number }>()
  private readonly backoff = new Map<string, number>()
  private index = 0
  private nextSearch = 0
  private flight: Promise<void> | undefined
  revision = 0

  constructor(private readonly sources: WaveSources, private readonly signal: AbortSignal) {}

  collect(saved: readonly LibraryTrack[], profile: WaveProfile) {
    const tracks = new Map<string, LibraryTrack>()
    for (const track of [...this.sources.recommendations(), ...this.discovered.values()]) {
      tracks.set(trackKey(track), { ...track, favorite: false, likedAt: null, likeOrder: null, lastPlayed: null,
        addedOrder: null, missing: false, metadata: { ...track.metadata, catalogOnly: true } })
    }
    for (const track of saved) {
      const id = trackKey(track)
      const found = tracks.get(id)
      if (found || !track.metadata.catalogOnly || track.favorite || profile.interactions.has(id)) {
        tracks.set(id, found ? { ...track, metadata: { ...track.metadata, ...found.metadata, catalogOnly: track.metadata.catalogOnly ?? false } } : track)
      }
    }
    return tracks
  }

  expand(profile: WaveProfile, now: number, preferred: readonly string[] = [], source = 'all') {
    if (this.flight || now < this.nextSearch) return
    const catalogs = this.sources.catalogs().filter(id => source === 'all' || id === source)
    if (!catalogs.length) return
    const queries = [...new Set([...preferred, ...discoveryQueries(profile)].map(term => term.trim().slice(0, 200)).filter(Boolean))]
    for (let i = 0; i < queries.length; i++) {
      const query = queries[this.index++ % queries.length]!
      const targets = catalogs.flatMap(providerId => {
        if (now < (this.backoff.get(providerId) ?? 0)) return []
        const page = this.pages.get(JSON.stringify([providerId, query]))
        return !page || now >= page.retryAt ? [{ providerId, cursor: page?.cursor ?? null }] : []
      })
      if (!targets.length) continue
      this.nextSearch = now + 3000
      this.flight = this.fetch(query, targets).finally(() => { this.flight = undefined })
      return
    }
    this.nextSearch = now + 15_000
  }

  get searching() { return !!this.flight }

  redirect() { this.index = 0; this.nextSearch = 0 }

  private async fetch(query: string, targets: SearchTarget[]) {
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(10_000)])
    const result = await this.sources.search(query, targets, signal).catch(() => null)
    if (this.signal.aborted) return
    const now = Date.now()
    for (const target of targets) {
      const next = result?.next.find(item => item.providerId === target.providerId)
      const failed = !result || result.failed.includes(target.providerId)
      if (failed) this.backoff.set(target.providerId, now + 30_000)
      this.pages.set(JSON.stringify([target.providerId, query]), {
        cursor: failed ? target.cursor : next?.cursor ?? null,
        retryAt: now + (failed ? 60_000 : next ? 0 : 20 * 60_000),
      })
    }
    if (result?.tracks.length) {
      for (const track of result.tracks) {
        const key = trackKey(track)
        this.discovered.delete(key)
        this.discovered.set(key, track)
      }
      while (this.discovered.size > 600) this.discovered.delete(this.discovered.keys().next().value!)
      this.revision++
    }
  }
}
