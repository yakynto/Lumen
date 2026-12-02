import type { SearchProvider } from '../core/providers'
import type { TrackLibrary } from '../library/TrackLibrary'

export function librarySearch(library: TrackLibrary, providerId: string): SearchProvider {
  return {
    cacheMs: 30_000,
    async searchPage(query, limit, cursor, signal) {
      signal.throwIfAborted()
      const offset = cursor === null ? 0 : Number(cursor)
      const tracks = library.search(providerId, query, limit + 1, offset)
      return { tracks: tracks.slice(0, limit), next: tracks.length > limit ? String(offset + limit) : null }
    },
  }
}
