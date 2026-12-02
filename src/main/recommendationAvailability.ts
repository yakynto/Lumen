import type { Track } from '../types/track'
import { trackKey } from '../types/track'
import type { RecommendationCache } from '../recommendations/RecommendationCache'
import { day, type ChartRequest } from '../recommendations/RegionalTrendingService'
import { publicLink } from '../providers/soundcloud/links'

export function soundCloudAvailability(cache: RecommendationCache, fetch: ChartRequest) {
  let backoff = 0
  const inFlight = new Map<string, Promise<boolean>>()
  return function available(track: Track, signal?: AbortSignal): Promise<boolean> {
    if (track.metadata.recommendationPlayable === false || (track.durationMs !== null && track.durationMs <= 0)) return Promise.resolve(false)
    let permalink: string
    try { permalink = publicLink(track.metadata.permalink, false) } catch { return Promise.resolve(false) }
    const id = trackKey(track)
    const failure = cache.read<boolean>('check:playback:' + id)
    const now = Date.now()
    if (!signal && failure && now - failure.at < 30 * 60_000) return Promise.resolve(false)
    const key = 'check:embed:' + id
    const cached = cache.read<{ permalink: string; playable: boolean }>(key)
    const previous = cached?.value.permalink === permalink ? cached : undefined
    if (!signal || signal.aborted || backoff > now || (previous && now - previous.at < day)) {
      return Promise.resolve(previous?.value.playable ?? false)
    }
    const active = inFlight.get(key)
    if (active) return active
    const url = new URL('https://soundcloud.com/oembed')
    url.searchParams.set('format', 'json')
    url.searchParams.set('url', permalink)
    const task = fetch(url.href, { credentials: 'omit', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]) }).then(response => {
      void response.body?.cancel().catch(() => {})
      if (signal.aborted) return previous?.value.playable ?? false
      if (response.status === 429 || response.status === 503) {
        const header = response.headers.get('retry-after')
        const expires = header && /^\d+$/.test(header) ? Date.now() + Number(header) * 1000 : Date.parse(header ?? '')
        backoff = Math.max(backoff, Date.now() + 60_000, Number.isFinite(expires) ? expires : 0)
      }
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        cache.write(key, { permalink, playable: true })
        return true
      }
      if (response.status === 404 || response.status === 410) {
        cache.write(key, { permalink, playable: false })
        return false
      }
      return previous?.value.playable ?? false
    }).catch(() => previous?.value.playable ?? false).finally(() => { inFlight.delete(key) })
    inFlight.set(key, task)
    return task
  }
}
