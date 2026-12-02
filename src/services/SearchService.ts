import type { ProviderManager } from '../core/ProviderManager'
import type { SearchPage, SearchResult, SearchTarget } from '../types/search'
import { trackKey } from '../types/track'

export class SearchService {
  private readonly cache = new Map<string, { page: SearchPage; expires: number }>()
  private revision = -1

  constructor(private readonly providers: ProviderManager, private readonly catalogRevision = () => 0) {}

  async search(query: string, targets: SearchTarget[] | null, signal: AbortSignal): Promise<SearchResult> {
    const term = query.trim()
    const revision = this.catalogRevision()
    if (revision !== this.revision) {
      this.revision = revision
      this.cache.clear()
    }
    const feeds = targets ?? this.providers.list().filter(info => info.capabilities.search)
      .map(info => ({ providerId: info.id, cursor: null }))
    const pages = await Promise.all(feeds.map(async target => {
      const { providerId, cursor } = target
      try {
        const provider = this.providers.get(providerId).search
        if (!provider) throw new Error('Search provider unavailable')
        const key = JSON.stringify([providerId, term, cursor])
        const cached = this.cache.get(key)
        if (cached && cached.expires > Date.now()) return { target, page: cached.page }
        const page = await provider.searchPage(term, 30, cursor, signal)
        if (!signal.aborted && !page.degraded && provider.cacheMs && this.catalogRevision() === revision) {
          this.cache.delete(key)
          this.cache.set(key, { page, expires: Date.now() + provider.cacheMs })
          if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!)
        }
        return { target, page }
      } catch { return { target } }
    }))
    signal.throwIfAborted()
    const result: SearchResult = { tracks: [], next: [], failed: [] }
    const seen = new Set<string>()
    for (const { target, page } of pages) {
      if (!page) { result.failed.push(target.providerId); continue }
      if (page.degraded) {
        result.failed.push(target.providerId)
        const degraded = result.degraded ??= []
        degraded.push(target.providerId)
      }
      if (page.next !== null && page.next !== target.cursor) result.next.push({ providerId: target.providerId, cursor: page.next })
      for (const track of page.tracks) {
        const key = trackKey(track)
        if (track.providerId !== target.providerId || seen.has(key)) continue
        seen.add(key)
        result.tracks.push(track)
      }
    }
    return result
  }
}
