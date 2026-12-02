import type { TrackLibrary } from '../library/TrackLibrary'
import { artworkUrl, profileLink } from '../providers/soundcloud/links'
import { fromPlaylistSound } from '../providers/soundcloud/metadata'
import type { LikesImportProgress, LikesImportRequest, LikesImportResult } from '../types/soundcloudImport'
import type { Track } from '../types/track'

const api = 'https://api.soundcloud.com'
const pageLimit = 200
const responseLimit = 8 * 1024 * 1024
type Request = (url: string, init: RequestInit) => Promise<Response>

class ImportError extends Error {
  constructor(readonly status: Exclude<LikesImportResult['status'], 'imported' | 'existing' | 'updated'>) { super(status) }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ImportError('invalid-response')
  return value as Record<string, unknown>
}

function userId(value: unknown): string | undefined {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return undefined
  return /^(?:soundcloud:users:)?(\d{1,24})$/.exec(String(value))?.[1]
}

function continuation(raw: string, endpoint: URL, id: string): URL {
  const next = new URL(raw, api)
  const path = /^\/users\/([^/]+)\/likes\/tracks$/.exec(decodeURIComponent(next.pathname))
  if (next.origin !== api || next.username || next.password || !path || userId(path[1]) !== id) {
    throw new ImportError('invalid-response')
  }
  const page = new URL(endpoint)
  for (const key of ['cursor', 'offset', 'page_size']) {
    const value = next.searchParams.get(key)
    if (value) page.searchParams.set(key, value)
  }
  return page
}

class LikesApi {
  constructor(private readonly request: Request, private readonly token: string, private readonly signal: AbortSignal) {}

  async get(url: URL, allowRedirect = false): Promise<unknown> {
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(15_000)])
    try {
      const response = await this.request(url.href, { signal, redirect: 'manual', credentials: 'omit',
        headers: { Accept: 'application/json', Authorization: 'OAuth ' + this.token } })
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        if (allowRedirect && response.status === 302) {
          const target = new URL(response.headers.get('location') ?? '', api)
          const path = /^\/users\/([^/]+)$/.exec(decodeURIComponent(target.pathname))
          if (target.origin !== api || target.username || target.password || !path || !userId(path[1])) {
            throw new ImportError('unavailable')
          }
          return this.get(new URL(target.pathname, api))
        }
        if (response.status === 401) throw new ImportError('api-auth')
        if ([403, 404, 410].includes(response.status)) throw new ImportError('unavailable')
        if (response.status === 429) throw new ImportError('rate-limited')
        if (response.status >= 500) throw new ImportError('network')
        throw new ImportError('invalid-response')
      }
      const reader = response.body?.getReader()
      if (!reader) throw new ImportError('invalid-response')
      const decoder = new TextDecoder()
      let size = 0, json = ''
      try {
        while (true) {
          const chunk = await reader.read()
          if (chunk.done) break
          size += chunk.value.byteLength
          if (size > responseLimit) throw new ImportError('invalid-response')
          json += decoder.decode(chunk.value, { stream: true })
        }
      } finally { void reader.cancel().catch(() => {}); reader.releaseLock() }
      return JSON.parse(json + decoder.decode()) as unknown
    } catch (error) {
      if (this.signal.aborted) throw new ImportError('cancelled')
      if (signal.aborted) throw new ImportError('timeout')
      if (error instanceof ImportError) throw error
      throw new ImportError(error instanceof SyntaxError || error instanceof URIError ? 'invalid-response' : 'network')
    }
  }
}

export class SoundCloudLikesImport {
  constructor(private readonly library: TrackLibrary, private readonly request: Request,
    private readonly enabled: () => boolean, private readonly accessToken: () => string | undefined) {}

  async run(input: LikesImportRequest, signal: AbortSignal,
    progress: (value: LikesImportProgress) => void): Promise<LikesImportResult> {
    if (!this.enabled()) return { status: 'disabled' }
    const url = profileLink(input.link)
    if (!url) return { status: 'invalid' }
    const stored = this.library.sourcePlaylist(url)
    if (input.playlistId !== null && stored?.playlistId !== input.playlistId) return { status: 'unavailable' }
    if (stored && input.playlistId === null) return { status: 'existing', ...stored }
    const token = this.accessToken()?.trim()
    if (!token) return { status: 'api-token-required' }
    if (!/^[!-~]{1,4096}$/.test(token)) return { status: 'api-auth' }

    try {
      const client = new LikesApi(this.request, token, signal)
      const resolve = new URL('/resolve', api)
      resolve.searchParams.set('url', url)
      const user = object(await client.get(resolve, true))
      const id = userId(user.urn ?? user.id)
      const canonical = profileLink(user.permalink_url)
      if (user.kind !== 'user' || !id || !canonical) return { status: 'unavailable' }
      const duplicate = this.library.sourcePlaylist(canonical)
      if (duplicate && input.playlistId === null) return { status: 'existing', ...duplicate }
      if (duplicate && duplicate.playlistId !== input.playlistId) return { status: 'unavailable' }
      const username = typeof user.username === 'string' && user.username.trim() ? user.username.trim() :
        new URL(canonical).pathname.slice(1)
      const profile = { url: canonical, name: ('Лайки — ' + username).slice(0, 80), artwork: artworkUrl(user.avatar_url) }

      const endpoint = new URL('/users/soundcloud:users:' + id + '/likes/tracks', api)
      endpoint.searchParams.set('linked_partitioning', 'true')
      endpoint.searchParams.set('limit', String(pageLimit))
      endpoint.searchParams.set('access', 'playable')
      const visited = new Set<string>()
      const tracks = new Map<string, Track>()
      let processed = 0
      let page: URL | null = endpoint
      while (page) {
        if (signal.aborted) return { status: 'cancelled' }
        if (visited.has(page.href)) return { status: 'invalid-response' }
        visited.add(page.href)
        const data = object(await client.get(page))
        if (!Array.isArray(data.collection) || data.collection.length > pageLimit) return { status: 'invalid-response' }
        for (const raw of data.collection) {
          if (!raw || typeof raw !== 'object') continue
          const sound = raw as Record<string, unknown>
          const urnId = typeof sound.urn === 'string' ? /^soundcloud:tracks:(\d{1,24})$/.exec(sound.urn)?.[1] : undefined
          const track = fromPlaylistSound({ ...sound, id: urnId ?? sound.id })
          if (track && !tracks.has(track.trackId)) tracks.set(track.trackId, track)
        }
        processed += data.collection.length
        progress({ processed, total: null })
        if (!this.enabled()) return { status: 'disabled' }
        if (data.next_href == null || data.next_href === '') page = null
        else if (typeof data.next_href === 'string') page = continuation(data.next_href, endpoint, id)
        else return { status: 'invalid-response' }
      }
      if (signal.aborted) return { status: 'cancelled' }
      if (!tracks.size && processed) return { status: 'no-tracks' }
      if (!processed && input.playlistId === null) return { status: 'empty' }
      const refresh = input.playlistId === null ? null : { id: input.playlistId, url }
      const playlistId = this.library.saveProfileLikes([...tracks.values()], profile, refresh)
      if (playlistId === null) {
        const existing = this.library.sourcePlaylist(canonical)
        return !refresh && existing ? { status: 'existing', ...existing } : { status: 'save-failed' }
      }
      return { status: refresh ? 'updated' : 'imported', playlistId, count: tracks.size, skipped: processed - tracks.size }
    } catch (error) {
      if (signal.aborted) return { status: 'cancelled' }
      return { status: error instanceof ImportError ? error.status : error instanceof TypeError || error instanceof URIError
        ? 'invalid-response' : 'save-failed' }
    }
  }
}
