import type { SearchProvider } from '../../core/providers'
import type { SearchPage } from '../../types/search'
import type { Track } from '../../types/track'
import { artworkUrl, publicLink } from './links'
import { soundCloudMusicMetadata } from './metadata'

const endpoint = 'https://api-v2.soundcloud.com/search/tracks'
const clientIdPattern = /(?:client_id|clientId)["']?\s*[:=]\s*["']([A-Za-z0-9]{20,64})["']/
const scriptPattern = /<script\b[^>]*\bsrc=["'](https:\/\/a-v2\.sndcdn\.com\/assets\/[\w.-]+\.js)["']/gi
const catalogLimit = 3000
const cursorPattern = /^[1-9]\d{0,3}$/

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function trackFromSearch(value: unknown): Track | undefined {
  const raw = record(value)
  if (raw.kind !== 'track' || raw.sharing !== 'public' || raw.embeddable_by !== 'all' || raw.policy === 'BLOCK') return
  if (typeof raw.id !== 'string' && !(typeof raw.id === 'number' && Number.isSafeInteger(raw.id))) return
  const trackId = String(raw.id)
  const title = raw.title
  if (!/^\d{1,24}$/.test(trackId) || typeof title !== 'string' || !title.trim() || title.length > 1000) return
  const artist = record(raw.user).username
  const length = raw.duration
  let permalink: string
  try { permalink = publicLink(raw.permalink_url, false) }
  catch { return }
  return {
    providerId: 'soundcloud', trackId, title, album: null,
    artist: typeof artist === 'string' && artist.trim() && artist.length <= 512 ? artist : null,
    durationMs: typeof length === 'number' && Number.isSafeInteger(length) && length >= 0 ? length : null,
    artwork: artworkUrl(raw.artwork_url), metadata: { permalink, ...soundCloudMusicMetadata(raw) },
  }
}

function nextOffset(raw: unknown, offset: number): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  try {
    const url = new URL(raw)
    const next = url.searchParams.get('offset')
    return url.origin + url.pathname === endpoint && !!next && cursorPattern.test(next)
      && Number(next) > offset && Number(next) < catalogLimit ? next : null
  } catch { return null }
}

export class SoundCloudWebSearch implements SearchProvider {
  readonly cacheMs = 30_000
  private identity: { id: string; expires: number } | undefined
  private retryAfter = 0

  constructor(private readonly request: (url: string | URL, options: RequestInit) => Promise<Response>,
    private readonly saved: SearchProvider) {}

  private async read(url: string | URL, signal: AbortSignal, limit: number): Promise<string> {
    const response = await this.request(url, { signal, credentials: 'omit', redirect: 'error' })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      if ([401, 403, 429].includes(response.status)) {
        const header = response.headers.get('retry-after')
        const seconds = Number(header)
        const deadline = header && Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(header ?? '')
        this.retryAfter = Math.max(Date.now() + 60_000, Number.isFinite(deadline) ? deadline : 0)
        this.identity = undefined
      }
      throw new Error('SoundCloud search HTTP ' + response.status)
    }
    if (!response.body) throw new Error('Empty SoundCloud response')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let size = 0
    let text = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) return text + decoder.decode()
        size += value.byteLength
        if (size > limit) throw new Error('SoundCloud response too large')
        text += decoder.decode(value, { stream: true })
      }
    } finally {
      try { await reader.cancel() } catch { /* An aborted stream is already closed. */ }
      reader.releaseLock()
    }
  }

  private async browserId(signal: AbortSignal): Promise<string> {
    if (this.identity && this.identity.expires > Date.now()) return this.identity.id
    // Use only scripts the public SoundCloud page declares for its browser client.
    const html = await this.read('https://soundcloud.com/', signal, 2_000_000)
    const scripts = [...new Set(Array.from(html.matchAll(scriptPattern), match => match[1]!))]
    for (const script of scripts.slice(-12).reverse()) {
      const source = await this.read(script, signal, 5_000_000)
      const id = clientIdPattern.exec(source)?.[1]
      if (id) {
        this.identity = { id, expires: Date.now() + 60 * 60_000 }
        return id
      }
    }
    throw new Error('SoundCloud web client unavailable')
  }

  async searchPage(query: string, limit: number, cursor: string | null, signal: AbortSignal): Promise<SearchPage> {
    if (cursor?.startsWith('saved:')) return this.savedPage(query, limit, cursor.slice(6), signal)
    if (cursor !== null && (!cursorPattern.test(cursor) || Number(cursor) >= catalogLimit)) {
      throw new Error('Invalid SoundCloud page')
    }
    const offset = Number(cursor)
    try {
      if (this.retryAfter > Date.now()) throw new Error('SoundCloud search temporarily unavailable')
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(8500)])
      const id = await this.browserId(timeout)
      const url = new URL(endpoint)
      url.searchParams.set('client_id', id)
      url.searchParams.set('q', query)
      url.searchParams.set('limit', String(limit))
      url.searchParams.set('offset', String(offset))
      const payload = record(JSON.parse(await this.read(url, timeout, 4_000_000)))
      if (!Array.isArray(payload.collection) || payload.collection.length > limit) throw new Error('Invalid SoundCloud page')
      const tracks = payload.collection.flatMap(item => {
        const track = trackFromSearch(item)
        return track ? [track] : []
      })
      return { tracks, next: nextOffset(payload.next_href, offset) }
    } catch {
      signal.throwIfAborted()
      if (offset) throw new Error('SoundCloud catalogue page unavailable')
      return this.savedPage(query, limit, null, signal)
    }
  }

  private async savedPage(query: string, limit: number, cursor: string | null, signal: AbortSignal): Promise<SearchPage> {
    const page = await this.saved.searchPage(query, limit, cursor, signal)
    return { tracks: page.tracks, next: page.next === null ? null : 'saved:' + page.next, degraded: true }
  }
}
