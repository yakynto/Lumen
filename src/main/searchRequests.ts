import type { SearchRequest, SearchTarget } from '../types/search'

function searchId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid search ID')
  return value
}

function searchTerm(value: unknown): string {
  if (typeof value !== 'string' || value.length > 256 || !value.trim()) throw new Error('Invalid search query')
  return value.trim()
}


function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid search request')
  return value as Record<string, unknown>
}

export function parseSearch(value: unknown): SearchRequest {
  const { id: rawId, query: rawQuery, targets } = object(value)
  const id = searchId(rawId)
  const query = searchTerm(rawQuery)
  if (targets === null) return { id, query, targets }
  if (!Array.isArray(targets) || !targets.length || targets.length > 32) throw new Error('Invalid search targets')
  const seen = new Set<string>()
  const feeds = targets.map((target: unknown): SearchTarget => {
    const { providerId, cursor } = object(target)
    if (typeof providerId !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(providerId) || seen.has(providerId) ||
        !(cursor === null || typeof cursor === 'string' && cursor.length <= 512)) throw new Error('Invalid search target')
    seen.add(providerId)
    return { providerId, cursor }
  })
  return { id, query, targets: feeds }
}
